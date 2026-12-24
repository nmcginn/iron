// The rest between sets (PLAN § Rest timer). Only the start and the length are kept, and the time
// left is worked out from the clock, so a locked phone or a reload can't make it wrong.

/**
 * @typedef {{workout_id: string, started_at_ms: number, rest_s: number}} Rest the stored shape
 * @typedef {{state: "running" | "over", seconds: number}} RestView `seconds` is how long is left
 *   while running, and how long ago it ended once over
 */

/** After this long the person has moved on, and "Rest over" is just clutter. */
const FORGET_AFTER_S = 10 * 60;

/** A buzz later than this would be about nothing: the phone was locked when the rest ended. */
const BUZZ_WITHIN_S = 2;

/** @param {unknown} value @returns {value is Rest} */
export function isRest(value) {
  const rest = /** @type {Record<string, any> | null} */ (value);
  return (
    !!rest &&
    typeof rest.workout_id === "string" &&
    Number.isFinite(rest.started_at_ms) &&
    Number.isFinite(rest.rest_s) &&
    rest.rest_s > 0
  );
}

/**
 * @param {{workoutId: string, now: number, restS: number}} from
 * @returns {Rest | null} null when the timer is turned off
 */
export function startRest({ workoutId, now, restS }) {
  return restS > 0 ? { workout_id: workoutId, started_at_ms: now, rest_s: restS } : null;
}

/**
 * @param {Rest} rest
 * @param {number} addS
 * @param {number} now
 * @returns {Rest} `addS` longer, or `addS` from now if the rest is already over
 */
export function extendRest(rest, addS, now) {
  if (msLeft(rest, now) > 0) return { ...rest, rest_s: rest.rest_s + addS };
  return { ...rest, started_at_ms: now, rest_s: addS };
}

/**
 * @param {Rest | null} rest
 * @param {{workoutId: string, now: number}} at
 * @returns {RestView | null} null when there is nothing to show
 */
export function restView(rest, { workoutId, now }) {
  if (rest?.workout_id !== workoutId) return null;
  const left = msLeft(rest, now);
  if (left > 0) return { state: "running", seconds: Math.ceil(left / 1000) };
  const seconds = Math.floor(Math.abs(left) / 1000);
  return seconds < FORGET_AFTER_S ? { state: "over", seconds } : null;
}

/**
 * Whether to buzz. Coming back to a rest that ended while nobody was looking (a reload, a locked
 * phone) isn't the moment it ended.
 * @param {RestView | null} before what was showing
 * @param {RestView | null} after what shows now
 * @returns {boolean}
 */
export function justEnded(before, after) {
  return before?.state === "running" && after?.state === "over" && after.seconds < BUZZ_WITHIN_S;
}

/** @param {Rest} rest @param {number} now @returns {number} */
function msLeft(rest, now) {
  const fullMs = rest.rest_s * 1000;
  // A phone's clock can be set back, and then the start is in the future.
  return Math.min(fullMs, rest.started_at_ms + fullMs - now);
}
