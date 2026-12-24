// Which screen a hash path means (PLAN § Screens).

/**
 * @typedef {"home" | "login" | "workout" | "picker" | "summary" | "history" | "history-detail"
 *   | "edit" | "edit-picker" | "share"} ScreenName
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
  // Anything after /share, so a link that got mangled on its way still says it is a dead link
  // rather than landing a stranger on Home and its sign-in.
  [/^\/share(?:\/(.*))?$/, "share"],
];

/**
 * @param {string} path the hash without its "#"
 * @returns {Route} Home for anything unknown, so a mistyped or old link still lands somewhere useful
 */
export function parseRoute(path) {
  for (const [pattern, screen] of ROUTES) {
    const match = pattern.exec(path);
    if (!match) continue;
    const raw = match[1] ?? "";
    try {
      return { screen, id: decodeURIComponent(raw) };
    } catch {
      if (screen === "share") return { screen, id: raw };
      break; // malformed %-encoding
    }
  }
  return { screen: "home", id: "" };
}

/** @param {string} id @returns {string} */
export const historyPath = (id) => `/history/${encodeURIComponent(id)}`;
/** @param {string} id @returns {string} */
export const editPath = (id) => `${historyPath(id)}/edit`;
/** @param {string} id @returns {string} */
export const sharePath = (id) => `/share/${encodeURIComponent(id)}`;

/**
 * The full link to send someone. It isn't `sharePath` itself, because chat apps never see what
 * follows a "#" and so couldn't preview it: the server's page at /s/ can be previewed, and sends
 * people on to `sharePath` (PLAN § Link previews).
 * @param {string} origin "https://tetsu.example.com"
 * @param {string} id
 * @returns {string}
 */
export const shareUrl = (origin, id) => `${origin}/s/${encodeURIComponent(id)}`;
