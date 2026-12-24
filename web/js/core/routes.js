// Which screen a hash path means (PLAN § Screens).

/**
 * @typedef {"home" | "login" | "workout" | "picker" | "summary" | "history" | "history-detail"
 *   | "exercise" | "edit" | "edit-picker" | "edit-exercise" | "settings" | "progress" | "share"
 *   | "progress-exercise" | "routine" | "routine-picker" | "routine-exercise"} ScreenName
 * @typedef {{screen: ScreenName, id: string, exerciseId?: string}} Route `id` is a workout's or a
 *   routine's, or "" on screens without one. `exerciseId` is on `progress-exercise`, and
 *   on the exercise forms: which custom exercise to change, or NEW_EXERCISE
 */

export const NEW_EXERCISE = "new";

/** The groups are a Route's ids. @type {[RegExp, ScreenName][]} */
const ROUTES = [
  [/^\/login$/, "login"],
  [/^\/workout$/, "workout"],
  [/^\/workout\/add$/, "picker"],
  [/^\/workout\/add\/(?<exerciseId>[^/]+)$/, "exercise"],
  [/^\/summary\/(?<id>[^/]+)$/, "summary"],
  [/^\/history$/, "history"],
  [/^\/history\/(?<id>[^/]+)$/, "history-detail"],
  [/^\/history\/(?<id>[^/]+)\/edit$/, "edit"],
  [/^\/history\/(?<id>[^/]+)\/edit\/add$/, "edit-picker"],
  [/^\/history\/(?<id>[^/]+)\/edit\/add\/(?<exerciseId>[^/]+)$/, "edit-exercise"],
  [/^\/settings$/, "settings"],
  [/^\/progress$/, "progress"],
  [/^\/progress\/(?<exerciseId>[^/]+)$/, "progress-exercise"],
  [/^\/routine\/(?<id>[^/]+)$/, "routine"],
  [/^\/routine\/(?<id>[^/]+)\/add$/, "routine-picker"],
  [/^\/routine\/(?<id>[^/]+)\/add\/(?<exerciseId>[^/]+)$/, "routine-exercise"],
  // Anything after /share, so a link that got mangled on its way still says it is a dead link
  // rather than landing a stranger on Home and its sign-in.
  [/^\/share(?:\/(?<id>.*))?$/, "share"],
];

/**
 * @param {string} path the hash without its "#"
 * @returns {Route} Home for anything unknown, so a mistyped or old link still lands somewhere useful
 */
export function parseRoute(path) {
  for (const [pattern, screen] of ROUTES) {
    const match = pattern.exec(path);
    if (!match) continue;
    const raw = match.groups?.id ?? "";
    const exerciseId = match.groups?.exerciseId;
    try {
      const id = decodeURIComponent(raw);
      if (exerciseId === undefined) return { screen, id };
      return { screen, id, exerciseId: decodeURIComponent(exerciseId) };
    } catch {
      if (screen === "share") return { screen, id: raw };
      break; // malformed %-encoding
    }
  }
  return { screen: "home", id: "" };
}

/** @param {Route} route @returns {boolean} is a past workout being edited here? */
export const isEditScreen = ({ screen }) =>
  screen === "edit" || screen === "edit-picker" || screen === "edit-exercise";

/** @param {Route} route @returns {boolean} is a routine being made or changed here? */
export const isRoutineScreen = ({ screen }) =>
  screen === "routine" || screen === "routine-picker" || screen === "routine-exercise";

/** @param {string} id @returns {string} */
export const historyPath = (id) => `/history/${encodeURIComponent(id)}`;
/** @param {string} id @returns {string} */
export const editPath = (id) => `${historyPath(id)}/edit`;
/** @param {string} id @returns {string} */
export const routinePath = (id) => `/routine/${encodeURIComponent(id)}`;
/** @param {string} id an exercise's @returns {string} its progress */
export const exercisePath = (id) => `/progress/${encodeURIComponent(id)}`;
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
