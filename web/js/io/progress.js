// A year of workouts for the Progress screens, one small point for each. Asking for them costs the
// server a year of reading, so the reply is kept for a while (PLAN § Storage, Progress).

import { progressSince } from "../core/progress.js";

/** @typedef {import("../core/progress.js").ProgressPoint} ProgressPoint */

const KEEP_MS = 10 * 60 * 1000;
/** The server reads without waiting for its newest writes, so just after one a reply may miss it. */
const SETTLE_MS = 5000;

/**
 * @param {{
 *   api: Pick<ReturnType<typeof import("./api.js").createApi>, "getProgress">,
 *   auth: {session: () => string | null},
 *   now?: () => number,
 * }} deps
 */
export function createProgress({ api, auth, now = () => Date.now() }) {
  let kept = /** @type {{points: ProgressPoint[], session: string | null, atMs: number} | null} */ (
    null
  );
  let inflight =
    /** @type {Promise<{ok: true, value: ProgressPoint[]} | {ok: false, error: import("./api.js").ApiError}> | null} */ (
      null
    );
  let changes = 0;
  let changedAtMs = Number.NEGATIVE_INFINITY;

  /** @returns {NonNullable<typeof inflight>} */
  async function ask() {
    for (;;) {
      const before = { changes, session: auth.session(), atMs: now() };
      const res = await api.getProgress(progressSince(before.atMs));
      if (!res.ok) return res;
      // A workout was saved or deleted meanwhile, or this is the reply for someone else.
      if (before.changes !== changes || before.session !== auth.session()) continue;
      const points = /** @type {ProgressPoint[]} */ (res.value.items);
      if (before.atMs - changedAtMs >= SETTLE_MS) kept = { ...before, points };
      return { ok: true, value: points };
    }
  }

  return {
    /** The kept points if they are still good, or else the server's. */
    async load() {
      const ageMs = kept ? now() - kept.atMs : 0;
      if (kept && kept.session === auth.session() && ageMs >= 0 && ageMs < KEEP_MS) {
        return { ok: /** @type {const} */ (true), value: kept.points };
      }
      inflight ??= ask().finally(() => {
        inflight = null;
      });
      return inflight;
    },

    /** Call when a workout has been saved, or may have been deleted. */
    drop() {
      kept = null;
      changes++;
      changedAtMs = now();
    },
  };
}
