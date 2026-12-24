// When to tell someone a new version is ready. Pure: the browser half is io/updates.js.

import { parseRoute } from "./routes.js";

/**
 * Never while sets are being logged or edited: nobody should be offered a reload between sets.
 * @param {{updateReady: boolean, hasActiveWorkout: boolean, path: string}} s
 * @returns {boolean}
 */
export function mayOfferUpdate({ updateReady, hasActiveWorkout, path }) {
  if (!updateReady || hasActiveWorkout) return false;
  const { screen } = parseRoute(path);
  return screen !== "edit" && screen !== "edit-picker";
}
