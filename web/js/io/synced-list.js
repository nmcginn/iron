// Keeps a list in step with the server: the exercises people made, and their routines. Both are
// local-first like workouts: a new item is on the phone, and usable, before the server hears of it.
//
// Everything that talks to the server takes turns. A fetch that overlapped a save could come back
// without the new item and drop it, and a save that overlapped a delete could bring it back.

import { nextDelayMs } from "../core/backoff.js";
import { saveOutcome } from "../core/pending.js";

/** @typedef {import("./api.js").ApiResult} ApiResult */
/** @typedef {import("./store.js").WriteResult} WriteResult */

/**
 * @template {{id: string}} T
 * @template S what the phone stores
 * @param {{
 *   rules: ReturnType<typeof import("../core/synced-list.js").syncedList<T, S>>,
 *   load: () => S,
 *   save: (stored: S) => WriteResult,
 *   api: {
 *     list: () => Promise<ApiResult>,
 *     put: (item: T) => Promise<ApiResult>,
 *     delete: (id: string) => Promise<ApiResult>,
 *   },
 *   itemsFrom: (items: unknown) => T[],
 *   setTimer?: (fn: () => void, ms: number) => unknown,
 *   clearTimer?: (id: unknown) => void,
 * }} deps `itemsFrom` keeps what this app can use of the `items` the server sent
 */
export function createSyncedList({
  rules,
  load,
  save: write,
  api,
  itemsFrom,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(/** @type {any} */ (id)),
}) {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  /** Ids the server refused. Asking again can't help until the app is updated, so not this visit. */
  const refused = new Set();
  /** @type {Promise<unknown>} */
  let turn = Promise.resolve();
  let timer = /** @type {unknown} */ (null);
  let attempt = 0;

  /** @param {(stored: S) => S} change @returns {WriteResult} */
  function keep(change) {
    const before = load();
    const next = change(before);
    if (next === before) return { ok: true };
    const saved = write(next);
    // Only what a screen shows. That the server now has one too changes nothing under a thumb.
    if (saved.ok && rules.items(next) !== rules.items(before)) {
      for (const fn of listeners) fn();
    }
    return saved;
  }

  /** @template T @param {() => Promise<T>} work @returns {Promise<T>} runs after whatever is running */
  function inTurn(work) {
    const result = turn.then(work);
    turn = result.catch(() => {});
    return result;
  }

  function retryLater() {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void sync();
    }, nextDelayMs(attempt++));
  }

  const nextUnsaved = () => rules.nextUnsaved(load(), refused);

  /** Sends what the server doesn't have, then takes its list. */
  function sync() {
    return inTurn(async () => {
      if (timer !== null) clearTimer(timer);
      timer = null;
      for (let next = nextUnsaved(); next; next = nextUnsaved()) {
        const res = await api.put(next);
        if (res.ok) {
          attempt = 0;
          // If the phone can't note it, stop: sending it again is harmless, looping isn't.
          const sent = next;
          if (!keep((s) => rules.markSaved(s, sent)).ok) return;
          continue;
        }
        const outcome = saveOutcome(res.error.status);
        if (outcome === "failed") {
          refused.add(next.id);
          continue;
        }
        if (outcome === "retry") retryLater();
        return; // signed out: the next sync, after signing in, sends it
      }
      const res = await api.list();
      if (res.ok) keep((s) => rules.withFetched(s, itemsFrom(res.value?.items)));
    });
  }

  return {
    sync,

    /** @returns {T[]} */
    all: () => rules.items(load()),

    /**
     * Creates or changes one. It can be used as soon as this returns.
     * @param {T} item
     * @returns {WriteResult}
     */
    save(item) {
      const saved = keep((s) => rules.add(s, item));
      if (saved.ok) {
        refused.delete(item.id);
        void sync();
      }
      return saved;
    },

    /**
     * Needs the server: a delete kept for later could be undone by another phone's edit.
     * @param {string} id
     * @returns {Promise<{ok: true} | {ok: false, error: {kind: string}}>}
     */
    remove: (id) =>
      inTurn(async () => {
        const res = await api.delete(id);
        return res.ok ? keep((s) => rules.remove(s, id)) : res;
      }),

    /** @param {() => void} fn called when the list changes @returns {() => void} unsubscribe */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
