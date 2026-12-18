// Retry schedule for the pending-save queue (PLAN § local-first): 2, 4, 8, 16, 32, then 60 s.

const STEPS_MS = [2000, 4000, 8000, 16000, 32000];
const CAP_MS = 60000;

/**
 * @param {number} attempt How many retries have already failed: 0 before the first retry.
 * @returns {number} Milliseconds to wait before the next retry.
 */
export function nextDelayMs(attempt) {
  const n = Number.isNaN(attempt) ? 0 : Math.max(0, Math.floor(attempt));
  return n < STEPS_MS.length ? (STEPS_MS[n] ?? CAP_MS) : CAP_MS;
}
