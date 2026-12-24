// The rules and words of sharing a workout by link (PLAN § Sharing). Two readers: the owner, who
// turns the link on and off, and a visitor, who may have never heard of Tetsu. So nothing said to
// a visitor may mention "your workout" or what is safe on this phone.

/** @typedef {{kind: string, status: number | null, message: string}} ApiError */

export const DEAD_LINK =
  "This link doesn't work. The workout may have been deleted, or its owner stopped sharing it.";
export const SHARED_UNAVAILABLE = "Couldn't load this workout right now. Try again in a minute.";
const VISITOR_OFFLINE = "You're offline. Connect to the internet and try again.";

/**
 * Could this be a workout id at all? A link cut short in a chat is a dead link, and there is no
 * need to ask the server to find that out.
 * @param {string} id
 * @returns {boolean}
 */
export function isWorkoutId(id) {
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
}

/**
 * What a visitor is told when a shared workout doesn't load.
 * @param {ApiError} error
 * @returns {{message: string, canRetry: boolean}}
 */
export function sharedErrorView(error) {
  if (error.status === 404) return { message: DEAD_LINK, canRetry: false };
  if (error.kind === "offline") return { message: VISITOR_OFFLINE, canRetry: true };
  return { message: SHARED_UNAVAILABLE, canRetry: true };
}

/**
 * What the owner is told when turning a link on or off fails. With no answer from the server
 * nobody knows whether it happened, so a failed "stop" says the link may still work.
 * @param {"share" | "unshare"} action
 * @param {ApiError} error
 * @returns {string}
 */
export function shareErrorText(action, error) {
  if (error.kind === "invalid") return error.message; // the server's own words: 404 or 409
  const failed =
    action === "share" ? "Couldn't share." : "Couldn't stop sharing, so the link may still work.";
  switch (error.kind) {
    case "offline":
      return `${failed} You're offline. Try again when you have a signal.`;
    case "auth":
      return `${failed} You're signed out. Sign in, then try again.`;
    default:
      return `${failed} The server had a problem. Try again in a moment.`;
  }
}
