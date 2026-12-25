// What to do after a save attempt (PLAN § local-first). The decision is a rule, so it lives
// here and not in io/sync.js; sync only carries it out.

/**
 * @typedef {"saved" | "retry" | "failed" | "sign_in"} SaveOutcome
 *   saved: the server returned 2xx, so the workout may leave the queue.
 *   retry: try again later (offline, a 5xx, a 408/429, or a 409: another save got in the way).
 *   failed: the server will never accept this as it is; keep it queued and show the error.
 *   sign_in: the session expired; keep the queue and ask for sign-in.
 */

/**
 * @param {number | null} status HTTP status, or null when no response arrived at all
 *   (offline, DNS, a dropped connection)
 * @returns {SaveOutcome}
 */
export function saveOutcome(status) {
  if (status === null || !Number.isInteger(status)) return "retry";
  if (status >= 200 && status < 300) return "saved";
  if (status === 401) return "sign_in";
  if (status === 408 || status === 409 || status === 429) return "retry";
  if (status >= 400 && status < 500) return "failed";
  return "retry";
}
