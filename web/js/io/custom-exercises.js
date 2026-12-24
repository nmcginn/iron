// The exercises people made, on this phone and on the server (PLAN § Custom exercises).

import { customExercisesFrom, exerciseList, NO_SETTINGS } from "../core/custom-exercises.js";
import { createSyncedList } from "./synced-list.js";

/**
 * @param {{
 *   store: Pick<ReturnType<typeof import("./store.js").createStore>, "loadSettings" | "saveSettings">,
 *   api: Pick<ReturnType<typeof import("./api.js").createApi>,
 *     "listCustomExercises" | "putCustomExercise" | "deleteCustomExercise">,
 *   setTimer?: (fn: () => void, ms: number) => unknown,
 *   clearTimer?: (id: unknown) => void,
 * }} deps
 */
export function createCustomExercises({ store, api, ...timers }) {
  return createSyncedList({
    rules: exerciseList,
    load: () => store.loadSettings() ?? NO_SETTINGS,
    save: store.saveSettings,
    api: {
      list: api.listCustomExercises,
      put: api.putCustomExercise,
      delete: api.deleteCustomExercise,
    },
    itemsFrom: customExercisesFrom,
    ...timers,
  });
}
