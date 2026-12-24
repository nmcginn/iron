// The files Settings can save (PLAN § Export). Weights in them are always pounds, as stored.

import { exerciseList, exerciseName, NO_SETTINGS } from "./custom-exercises.js";
import { NO_ROUTINES, routineList } from "./routines.js";

/**
 * @typedef {import("./workout.js").Workout} Workout
 * @typedef {import("./custom-exercises.js").CustomExercise} CustomExercise
 * @typedef {import("./custom-exercises.js").Settings} Settings
 * @typedef {import("./routines.js").Routine} Routine
 * @typedef {import("./routines.js").Routines} Routines
 * @typedef {{workouts: Workout[], custom_exercises: CustomExercise[], routines: Routine[]}} ExportData
 *   as `GET /api/export` sends it
 */

const COLUMNS = [
  "workout_id",
  "started_at",
  "ended_at",
  "exercise_id",
  "exercise",
  "equipment",
  "set",
  "weight_lb",
  "reps",
  "notes",
];

/** Times are compared as times: "…:00Z" and "…:00.5Z" don't sort as text.
 * @param {Workout} a @param {Workout} b */
const oldestFirst = (a, b) =>
  Date.parse(a.started_at) - Date.parse(b.started_at) || (a.id < b.id ? -1 : 1);

/**
 * What the server has, with what this phone hasn't saved yet put over it. That includes workouts
 * the server refused: this phone has the only copy.
 * @param {ExportData} reply
 * @param {{
 *   pending: readonly {workout: Workout}[],
 *   customExercises: Settings | null,
 *   routines: Routines | null,
 * }} waiting as they are stored on this phone
 * @returns {ExportData} workouts oldest first
 */
export function mergeWaiting(reply, { pending, customExercises, routines }) {
  const workouts = new Map(reply.workouts.map((w) => [w.id, w]));
  for (const { workout } of pending) workouts.set(workout.id, workout);
  return {
    workouts: [...workouts.values()].sort(oldestFirst),
    custom_exercises: exerciseList.items(
      exerciseList.withFetched(customExercises ?? NO_SETTINGS, reply.custom_exercises),
    ),
    routines: routineList.items(routineList.withFetched(routines ?? NO_ROUTINES, reply.routines)),
  };
}

/**
 * @param {ExportData} data
 * @param {{exportedAt: string}} when RFC 3339
 * @returns {string}
 */
export function toJson(data, { exportedAt }) {
  const { workouts, custom_exercises, routines } = data;
  const file = { version: 1, exported_at: exportedAt, workouts, custom_exercises, routines };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Quoted only when it has to be, as in RFC 4180. @param {string | number} value */
function csvField(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * One row per set. Notes and names are exactly what was typed, even one that starts with "=" and
 * that a spreadsheet will take for a formula: the usual cure, a quote mark in front, would change
 * the data, and everything here was typed by the person whose file it is (D50).
 * @param {ExportData} data
 * @param {ReadonlyMap<string, {name: string, equipment: string}>} byId the catalog
 * @returns {string}
 */
export function toCsv(data, byId) {
  // An exercise made on another phone may not have reached this one's catalog yet.
  const exercises = new Map([
    ...byId,
    ...data.custom_exercises.map((e) => /** @type {const} */ ([e.id, e])),
  ]);
  const rows = data.workouts.flatMap((w) =>
    w.exercises.flatMap(({ exercise_id: id, sets }) =>
      sets.map((set, i) => [
        w.id,
        w.started_at,
        w.ended_at,
        id,
        exerciseName(id, exercises),
        exercises.get(id)?.equipment ?? "",
        i + 1,
        set.weight_lb,
        set.reps,
        w.notes,
      ]),
    ),
  );
  const lines = [COLUMNS, ...rows].map((row) => `${row.map(csvField).join(",")}\r\n`);
  // The mark at the start is how Excel knows the file is UTF-8. Without it, the curly quotes an
  // iPhone types come out as "â€™".
  return `\uFEFF${lines.join("")}`;
}

/**
 * @param {number} nowMs
 * @param {"csv" | "json"} extension
 * @param {{timeZone?: string}} [options] the phone's own unless a test says otherwise
 * @returns {string} "tetsu-2026-12-24.csv"
 */
export function exportFileName(nowMs, extension, { timeZone } = {}) {
  // Swedish dates are written year-month-day.
  const day = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone }).format(nowMs);
  return `tetsu-${day}.${extension}`;
}

/**
 * Why there is no file, and what to do about it.
 * @param {{kind: string}} error
 * @returns {string}
 */
export function exportErrorText(error) {
  const failed = "Couldn't export your data.";
  switch (error.kind) {
    case "offline":
      return `${failed} You're offline. Try again when you have a signal.`;
    case "auth":
      return `${failed} You're signed out. Sign in, then try again.`;
    default:
      return `${failed} The server had a problem. Try again in a moment.`;
  }
}
