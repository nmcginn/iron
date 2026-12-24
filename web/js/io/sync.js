// Drains the pending-save queue (PLAN § Never lose a set). A workout leaves `pending` only
// after a 2xx, never for any other reason. Saves are idempotent PUTs, so draining twice is
// safe. What each failure means is core/pending.js's call; this file carries it out.

import { nextDelayMs } from "../core/backoff.js";
import { saveOutcome } from "../core/pending.js";

/**
 * @typedef {{running: boolean, retryInMs: number | null, signIn: boolean, offline: boolean}} SyncStatus
 *   retryInMs: a retry is scheduled in this long (null: none). signIn: the server said 401,
 *   so nothing retries until `drain` is called again. offline: the last attempt got no response.
 */

/**
 * @param {{
 *   store: ReturnType<typeof import("./store.js").createStore>,
 *   api: ReturnType<typeof import("./api.js").createApi>,
 *   setTimer?: (fn: () => void, ms: number) => unknown,
 *   clearTimer?: (id: unknown) => void,
 * }} deps
 */
export function createSync({
  store,
  api,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(/** @type {any} */ (id)),
}) {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  /** @type {Set<(id: string) => void>} */
  const savedListeners = new Set();
  /** @type {Map<string, any>} the server's Summary for workouts saved in this session */
  const summaries = new Map();
  /** @type {SyncStatus} */
  let status = { running: false, retryInMs: null, signIn: false, offline: false };
  let attempt = 0;
  let timer = /** @type {unknown} */ (null);
  let queued = false;

  /** @param {Partial<SyncStatus>} patch */
  function set(patch) {
    status = { ...status, ...patch };
    for (const fn of listeners) fn();
  }

  /** A failed fetch keeps the cached stats, which still pre-fill offline. */
  async function refreshStats() {
    const res = await api.getStats();
    if (res.ok) store.saveStats(res.value);
    return res.ok;
  }

  async function drain() {
    if (status.running) {
      queued = true;
      return;
    }
    if (timer !== null) clearTimer(timer);
    timer = null;
    set({ running: true, retryInMs: null, signIn: false });
    let savedAny = false;
    try {
      for (;;) {
        queued = false;
        const item = store.loadPending().find((i) => !i.failed);
        if (!item) break;
        const res = await api.putWorkout(item.workout);
        if (res.ok) {
          summaries.set(item.id, res.value?.summary ?? null);
          store.clearSummaryView(item.id);
          savedAny = true;
          attempt = 0;
          // If this write fails the item stays queued (a repeat PUT is harmless); looping would never end.
          if (!store.removePending(item.id, item.workout).ok) break;
          for (const fn of savedListeners) fn(item.id);
          continue;
        }
        const code = res.error.status;
        const outcome = saveOutcome(code);
        if (outcome === "failed") {
          store.markPending(
            item.id,
            { failed: { status: code ?? 0, message: res.error.message } },
            item.workout,
          );
          continue;
        }
        if (outcome === "sign_in") {
          set({ signIn: true });
          break;
        }
        const delay = nextDelayMs(attempt++);
        timer = setTimer(() => {
          timer = null;
          void drain();
        }, delay);
        set({ retryInMs: delay, offline: res.error.kind === "offline" });
        break;
      }
    } finally {
      set({ running: false });
    }
    if (savedAny) await refreshStats();
    if (savedAny) set({ offline: false });
    if (queued) await drain();
  }

  return {
    drain,
    refreshStats,
    /** @returns {SyncStatus} */
    status: () => status,
    /** @param {string} id @returns {any} the server's Summary if this session saved the workout */
    summaryFor: (id) => summaries.get(id) ?? null,
    /**
     * Hear the id of every workout the server accepts, so a screen showing server data can
     * ask for it again.
     * @param {(id: string) => void} fn
     * @returns {() => void} unsubscribe
     */
    onSaved(fn) {
      savedListeners.add(fn);
      return () => savedListeners.delete(fn);
    },
    /** @param {() => void} fn @returns {() => void} unsubscribe */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
