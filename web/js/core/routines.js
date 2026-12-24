// The rules for routines (PLAN § Routines): a name and an ordered list of exercises. The server
// checks the same things in tetsu-core; checking here first means the form can say what is
// missing at once, and a routine made with no signal is one the server will accept later.

import { checkName } from "./custom-exercises.js";
import { syncedList } from "./synced-list.js";
import { MAX_EXERCISES, moveExercise, removeExercise } from "./workout.js";

/**
 * @typedef {{id: string, name: string, exercise_ids: string[]}} Routine as PLAN § API has it
 * @typedef {{routines: Routine[], unsaved_routine_ids: string[]}} Routines what
 *   `tetsu.routines.v1` holds: every routine this phone knows, and which of them the server
 *   doesn't have yet as they are here
 * @typedef {import("./workout.js").ActiveWorkout} ActiveWorkout
 */

/** @type {Routines} */
export const NO_ROUTINES = { routines: [], unsaved_routine_ids: [] };

/** How `Routines` is kept in step with the server: core/synced-list.js has the rules. */
export const routineList = syncedList({
  /** @param {Routines} s @returns {import("./synced-list.js").SyncedList<Routine>} */
  read: (s) => ({ items: s.routines, unsavedIds: s.unsaved_routine_ids }),
  write: (s, items, unsavedIds) => ({ ...s, routines: items, unsaved_routine_ids: unsavedIds }),
});

/**
 * Turns what is on the form into a routine, or says what is missing.
 * @param {Routine} draft
 * @returns {{ok: true, routine: Routine} | {ok: false, message: string}}
 */
export function buildRoutine({ id, name, exercise_ids }) {
  const checked = checkName(name, "routine");
  if (!checked.ok) return checked;
  if (exercise_ids.length === 0) {
    return { ok: false, message: "Add at least one exercise to the routine." };
  }
  return { ok: true, routine: { id, name: checked.name, exercise_ids } };
}

/**
 * The exercises of a workout, as a routine that hasn't been saved.
 * @param {{exercises: readonly {exercise_id: string}[]}} workout
 * @param {{id: string, name: string}} args
 * @returns {Routine}
 */
export function routineFrom(workout, { id, name }) {
  const ids = new Set(workout.exercises.map((e) => e.exercise_id));
  return { id, name, exercise_ids: [...ids].slice(0, MAX_EXERCISES) };
}

/**
 * A routine in the shape of a workout with no sets, so that whatever adds, moves or repeats the
 * exercises of a workout does the same for a routine.
 * @param {Routine} routine
 * @returns {ActiveWorkout}
 */
export function asWorkout(routine) {
  return {
    id: routine.id,
    started_at: "",
    notes: "",
    exercises: routine.exercise_ids.map((exercise_id) => ({ exercise_id, sets: [] })),
  };
}

/** @param {Routine} routine @param {number} index @param {number} delta @returns {Routine} */
export function moveInRoutine(routine, index, delta) {
  return routineFrom(moveExercise(asWorkout(routine), index, delta), routine);
}

/** @param {Routine} routine @param {number} index @returns {Routine} */
export function removeFromRoutine(routine, index) {
  return routineFrom(removeExercise(asWorkout(routine), index), routine);
}

/** @param {Routine} a @param {Routine} b */
const byName = (a, b) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) ||
  (a.id < b.id ? -1 : 1);

/**
 * By name, so a list from the server never reshuffles the buttons on Home.
 * @param {readonly Routine[]} routines
 * @returns {Routine[]}
 */
export const inOrder = (routines) => [...routines].sort(byName);

/** @param {unknown} value @returns {value is Routine} safe to show and start? */
function isRoutine(value) {
  const r = /** @type {Record<string, unknown> | null} */ (value);
  return (
    !!r &&
    typeof r === "object" &&
    typeof r.id === "string" &&
    typeof r.name === "string" &&
    Array.isArray(r.exercise_ids) &&
    r.exercise_ids.every((id) => typeof id === "string")
  );
}

/**
 * @param {unknown} items the `items` of the server's reply
 * @returns {Routine[]} the readable ones, each with its fields in our order, which the synced list
 *   relies on
 */
export function routinesFrom(items) {
  if (!Array.isArray(items)) return [];
  return items.filter(isRoutine).map(({ id, name, exercise_ids }) => ({ id, name, exercise_ids }));
}

/** @param {unknown} value @returns {value is Routines} */
export function isRoutines(value) {
  const s = /** @type {Record<string, unknown> | null} */ (value);
  return (
    !!s &&
    typeof s === "object" &&
    Array.isArray(s.routines) &&
    s.routines.every(isRoutine) &&
    Array.isArray(s.unsaved_routine_ids) &&
    s.unsaved_routine_ids.every((id) => typeof id === "string")
  );
}
