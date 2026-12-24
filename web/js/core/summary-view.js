// Turns the server's Summary (PLAN § API) into the words and numbers the summary screen
// shows. The server decides what is a record; this file only decides how to say it.

import { exerciseName } from "./custom-exercises.js";
import { funEquivalent } from "./fun.js";
import { formatDuration, formatVolume, formatWeight } from "./format.js";

/**
 * @typedef {{exercise_id: string, kind: "heaviest" | "e1rm" | "volume" | "reps",
 *   value: number, previous: number}} RecordHit
 * @typedef {{workout_id: string, duration_s: number, set_count: number, rep_count: number,
 *   volume_lb: number, previous_best_volume_lb: number | null, is_volume_record: boolean,
 *   records: RecordHit[], firsts: string[],
 *   per_exercise: {exercise_id: string, volume_lb: number,
 *     top_set: {weight_lb: number, reps: number}}[]}} Summary
 * @typedef {{
 *   headline: string,
 *   isRecord: boolean,
 *   volumeLb: number,
 *   comparison: string,
 *   totals: {duration: string, sets: string, reps: string},
 *   records: {label: string, detail: string}[],
 *   firsts: string[],
 *   perExercise: {name: string, volume: string, topSet: string}[],
 *   exerciseIds: string[],
 *   fun: string | null,
 * }} SummaryView  every field is plain JSON, so it can be cached as it is
 * @typedef {import("./format.js").Unit} Unit
 * @typedef {"owner" | "visitor"} Voice who is reading: the person who did the workout, or
 *   someone they shared it with
 */

/** @param {number} n @param {string} one @param {string} many @returns {string} "1 set", "14 sets" */
export function count(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

/** @param {number} reps @returns {string} */
export function repsText(reps) {
  return count(reps, "rep", "reps");
}

/**
 * @param {{weight_lb: number, reps: number}} set
 * @param {Unit} unit
 * @returns {string} "30 lb × 10", "12 reps"
 */
export function setText(set, unit) {
  if (!(set.weight_lb > 0)) return repsText(set.reps);
  return `${formatWeight(set.weight_lb, unit)} × ${set.reps}`;
}

/** @param {RecordHit} hit @param {Unit} unit @returns {string} */
export function recordDetail(hit, unit) {
  const weight = (/** @type {number} */ lb) => formatWeight(lb, unit);
  const volume = (/** @type {number} */ lb) => formatVolume(lb, unit);
  switch (hit.kind) {
    case "heaviest":
      return `Heaviest ${weight(hit.value)} (prev ${weight(hit.previous)})`;
    case "e1rm":
      return `Est. 1RM ${weight(hit.value)} (prev ${weight(hit.previous)})`;
    case "volume":
      return `Volume ${volume(hit.value)} (prev ${volume(hit.previous)})`;
    case "reps":
      return `Most reps ${hit.value} (prev ${hit.previous})`;
    default:
      return `${hit.kind} ${hit.value} (prev ${hit.previous})`;
  }
}

/**
 * @param {Summary} summary
 * @param {number | null} previousBest
 * @param {{unit: Unit, voice: Voice}} options
 * @returns {string}
 */
function comparisonText(summary, previousBest, { unit, voice }) {
  const visitor = voice === "visitor";
  if (previousBest === null) {
    const nothing = "Nothing to compare against yet.";
    return visitor ? nothing : `${nothing} This is your first benchmark.`;
  }
  if (summary.is_volume_record) return `Previous best ${formatVolume(previousBest, unit)}`;
  const best = `${visitor ? "their" : "your"} best (${formatVolume(previousBest, unit)})`;
  if (summary.volume_lb === previousBest) return `Matched ${best}`;
  // Floor, not round: 99.6% must never read as "100% of your best" when it isn't a tie.
  const percent = Math.floor((summary.volume_lb / previousBest) * 100);
  return `${percent}% of ${best}`;
}

/**
 * @param {Summary} summary
 * @param {Map<string, {name: string}>} catalogById
 * @param {{unit: Unit, voice?: Voice}} options
 * @returns {SummaryView}
 */
export function summaryViewModel(summary, catalogById, { unit, voice = "owner" }) {
  /** @param {string} id */
  const nameOf = (id) => exerciseName(id, catalogById);
  const previousBest = summary.previous_best_volume_lb;
  // A visitor didn't save anything.
  const done = voice === "visitor" ? "Workout complete" : "Workout saved";
  const headline = summary.is_volume_record ? "New volume record!" : done;
  return {
    headline,
    isRecord: summary.is_volume_record,
    volumeLb: summary.volume_lb,
    comparison: comparisonText(summary, previousBest, { unit, voice }),
    totals: {
      duration: formatDuration(summary.duration_s),
      sets: count(summary.set_count, "set", "sets"),
      reps: repsText(summary.rep_count),
    },
    records: summary.records.map((hit) => ({
      label: nameOf(hit.exercise_id),
      detail: recordDetail(hit, unit),
    })),
    firsts: summary.firsts.map(nameOf),
    perExercise: summary.per_exercise.map((entry) => ({
      name: nameOf(entry.exercise_id),
      volume: formatVolume(entry.volume_lb, unit),
      topSet: setText(entry.top_set, unit),
    })),
    exerciseIds: summary.per_exercise.map((entry) => entry.exercise_id),
    fun: funEquivalent(summary.volume_lb)?.text ?? null,
  };
}

/**
 * The number shown during the count-up. Eases out, so the last digits settle slowly, and
 * lands exactly on `volumeLb` at `durationMs` and after.
 *
 * @param {number} volumeLb
 * @param {number} elapsedMs
 * @param {number} durationMs
 * @returns {number}
 */
export function countUpValue(volumeLb, elapsedMs, durationMs) {
  if (!(durationMs > 0) || elapsedMs >= durationMs) return volumeLb;
  if (!(elapsedMs > 0)) return 0;
  const t = elapsedMs / durationMs;
  return Math.round(volumeLb * (1 - (1 - t) ** 3));
}

/**
 * @param {unknown} value
 * @returns {value is SummaryView} does a cached value still look like what we wrote?
 */
export function isSummaryView(value) {
  const v = /** @type {Record<string, any> | null} */ (value);
  return (
    !!v &&
    typeof v === "object" &&
    typeof v.headline === "string" &&
    typeof v.comparison === "string" &&
    typeof v.volumeLb === "number" &&
    !!v.totals &&
    Array.isArray(v.records) &&
    Array.isArray(v.firsts) &&
    Array.isArray(v.perExercise) &&
    Array.isArray(v.exerciseIds)
  );
}
