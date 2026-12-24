// Which screen a hash path means (PLAN § Screens).

/**
 * @typedef {"home" | "login" | "workout" | "picker" | "summary" | "history" | "history-detail"
 *   | "edit" | "edit-picker"} ScreenName
 * @typedef {{screen: ScreenName, id: string}} Route `id` is a workout id, or "" on screens without one
 */

/** @type {[RegExp, ScreenName][]} */
const ROUTES = [
  [/^\/login$/, "login"],
  [/^\/workout$/, "workout"],
  [/^\/workout\/add$/, "picker"],
  [/^\/summary\/([^/]+)$/, "summary"],
  [/^\/history$/, "history"],
  [/^\/history\/([^/]+)$/, "history-detail"],
  [/^\/history\/([^/]+)\/edit$/, "edit"],
  [/^\/history\/([^/]+)\/edit\/add$/, "edit-picker"],
];

/**
 * @param {string} path the hash without its "#"
 * @returns {Route} Home for anything unknown, so a mistyped or old link still lands somewhere useful
 */
export function parseRoute(path) {
  for (const [pattern, screen] of ROUTES) {
    const match = pattern.exec(path);
    if (!match) continue;
    try {
      return { screen, id: decodeURIComponent(match[1] ?? "") };
    } catch {
      break; // malformed %-encoding
    }
  }
  return { screen: "home", id: "" };
}

/** @param {string} id @returns {string} */
export const historyPath = (id) => `/history/${encodeURIComponent(id)}`;
/** @param {string} id @returns {string} */
export const editPath = (id) => `${historyPath(id)}/edit`;
