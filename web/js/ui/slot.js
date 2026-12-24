// The workout screen and the picker work on one of two things: the workout in progress, or a past
// workout being edited. They live under separate storage keys, so fixing an old workout can never
// touch the sets being logged now. A slot is everything the two screens need to know about which.

import { editPath, historyPath } from "../core/routes.js";
import { finish, finishEdit } from "../core/workout.js";

/**
 * @typedef {import("../core/workout.js").ActiveWorkout} ActiveWorkout
 * @typedef {import("../core/workout.js").EditDraft} EditDraft
 * @typedef {import("../core/workout.js").Workout} Workout
 * @typedef {import("../io/store.js").WriteResult} WriteResult
 * @typedef {{
 *   editing: boolean,
 *   load: () => ActiveWorkout | null,
 *   save: (w: ActiveWorkout) => WriteResult,
 *   clear: () => WriteResult,
 *   hasChanges: () => boolean,
 *   finish: (w: ActiveWorkout) => ReturnType<typeof finish>,
 *   queue: (workout: Workout) => WriteResult,
 *   path: string,
 *   pickerPath: string,
 *   exitPath: string,
 *   donePath: (id: string) => string,
 * }} Slot
 *   `queue` moves the finished workout to the pending queue. `exitPath` is where to go when
 *   there is nothing in the slot, or it was discarded.
 */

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
    donePath: historyPath,
  };
}
