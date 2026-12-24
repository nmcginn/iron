// When to keep Tetsu on a device, and when to tell someone a new version is ready. Pure: the
// browser half is io/updates.js.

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

/**
 * Should this page load save the app for offline use? Not for a signed-out visitor to a shared
 * link: they came to read one page, not to install an app. Signing in reloads the page, and that
 * load saves it.
 * @param {{hasAccess: boolean, path: string}} s
 * @returns {boolean}
 */
export function maySaveOffline({ hasAccess, path }) {
  return hasAccess || parseRoute(path).screen !== "share";
}
