// The person's routines, on this phone and on the server (PLAN § Routines).

import { NO_ROUTINES, routineList, routinesFrom } from "../core/routines.js";
import { createSyncedList } from "./synced-list.js";

/**
 * @param {{
 *   store: Pick<ReturnType<typeof import("./store.js").createStore>, "loadRoutines" | "saveRoutines">,
 *   api: Pick<ReturnType<typeof import("./api.js").createApi>,
 *     "listRoutines" | "putRoutine" | "deleteRoutine">,
 *   setTimer?: (fn: () => void, ms: number) => unknown,
 *   clearTimer?: (id: unknown) => void,
 * }} deps
 */
export function createRoutines({ store, api, ...timers }) {
  return createSyncedList({
    rules: routineList,
    load: () => store.loadRoutines() ?? NO_ROUTINES,
    save: store.saveRoutines,
    api: { list: api.listRoutines, put: api.putRoutine, delete: api.deleteRoutine },
    itemsFrom: routinesFrom,
    ...timers,
  });
}
