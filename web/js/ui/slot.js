// The workout screen and the picker work on one of two things: the workout in progress, or a past
// workout being edited. They live under separate storage keys, so fixing an old workout can never
// touch the sets being logged now. A slot is everything the two screens need to know about which.
// The picker and the exercise form also work on a third, a routine, which they see as a workout
// with no sets.

import { editPath, historyPath, routinePath } from "../core/routes.js";
import { asWorkout, routineFrom } from "../core/routines.js";
import { finish, finishEdit } from "../core/workout.js";

/**
 * @typedef {import("../core/workout.js").ActiveWorkout} ActiveWorkout
 * @typedef {import("../core/workout.js").EditDraft} EditDraft
 * @typedef {import("../core/workout.js").Workout} Workout
 * @typedef {import("../io/store.js").WriteResult} WriteResult
 * @typedef {{
 *   load: () => ActiveWorkout | null,
 *   save: (w: ActiveWorkout) => WriteResult,
 *   path: string,
 *   pickerPath: string,
 *   exitPath: string,
 *   words: {inIt: string, full: string},
 * }} PickerSlot what the picker and the exercise form need. `exitPath` is where to go when there
 *   is nothing in the slot, or it was discarded. `words`: what the picker says about an exercise
 *   that is already in it, and about adding one too many.
 * @typedef {PickerSlot & {
 *   editing: boolean,
 *   clear: () => WriteResult,
 *   hasChanges: () => boolean,
 *   finish: (w: ActiveWorkout) => ReturnType<typeof finish>,
 *   queue: (workout: Workout) => WriteResult,
 *   donePath: (id: string) => string,
 * }} Slot `queue` moves the finished workout to the pending queue
 * @typedef {{routine: import("../core/routines.js").Routine, from: string, changed: boolean}} RoutineDraft
 *   a routine open in its form. `from` is the screen Back goes to, and `changed` says whether
 *   there is anything to lose.
 */

const WORKOUT_WORDS = {
  inIt: "In workout",
  full: "A workout can have up to 30 exercises. Finish this one, then start another.",
};

/** @param {import("../main.js").Ctx} ctx @returns {Slot} */
export function activeSlot({ store, now }) {
  return {
    editing: false,
    load: store.loadActive,
    save: store.saveActive,
    clear: store.clearActive,
    hasChanges: () => true,
    finish: (w) => finish(w, now()),
    queue: store.finishToPending,
    path: "/workout",
    pickerPath: "/workout/add",
    exitPath: "/",
    words: WORKOUT_WORDS,
    donePath: (id) => `/summary/${id}`,
  };
}

/** @param {import("../main.js").Ctx} ctx @param {string} id @returns {Slot} */
export function editingSlot({ store }, id) {
  const load = () => {
    const draft = store.loadEditing();
    return draft?.id === id ? draft : null;
  };
  return {
    editing: true,
    load,
    // Core's workout actions copy the whole object, so a draft's extra fields come through them.
    save: (w) => store.saveEditing({ .../** @type {EditDraft} */ (w), changed: true }),
    clear: store.clearEditing,
    hasChanges: () => load()?.changed ?? false,
    finish: (w) => finishEdit(/** @type {EditDraft} */ (w)),
    queue: store.editToPending,
    path: editPath(id),
    pickerPath: `${editPath(id)}/add`,
    exitPath: historyPath(id),
    words: WORKOUT_WORDS,
    donePath: historyPath,
  };
}

/**
 * @param {import("../main.js").Ctx} ctx
 * @param {string} id
 * @returns {RoutineDraft | null} what the routine's form shows: the unsaved draft if there is
 *   one, or else the routine as it was saved
 */
export function openRoutine({ routineDraft, routines }, id) {
  if (routineDraft?.routine.id === id) return routineDraft;
  const routine = routines.all().find((r) => r.id === id);
  return routine ? { routine, from: "/", changed: false } : null;
}

/** @param {import("../main.js").Ctx} ctx @param {string} id @returns {PickerSlot} */
export function routineSlot(ctx, id) {
  return {
    load() {
      const open = openRoutine(ctx, id);
      return open && asWorkout(open.routine);
    },
    save(w) {
      const open = openRoutine(ctx, id);
      if (open) {
        // Only the exercises: the sets the picker filled in are for a workout.
        ctx.routineDraft = { ...open, routine: routineFrom(w, open.routine), changed: true };
      }
      return { ok: true };
    },
    path: routinePath(id),
    pickerPath: `${routinePath(id)}/add`,
    exitPath: "/",
    words: {
      inIt: "In routine",
      full: "A routine can have up to 30 exercises. Remove one before adding another.",
    },
  };
}
