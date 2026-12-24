// What a stored sign-in looks like and when it needs refreshing. Pure: "now" is passed in.

import { parseRoute } from "./routes.js";

/** Refresh when the access token has less than this left (M11). */
export const REFRESH_WITHIN_MS = 5 * 60 * 1000;

/**
 * @typedef {{access_token: string, refresh_token: string, expires_at_ms: number}} Tokens
 *   what `tetsu.auth.v1` holds. The id token is never needed, so it is never kept.
 * @typedef {"none" | "fresh" | "expiring" | "expired"} TokenState
 */

/** @param {unknown} value @returns {value is Tokens} */
export function isTokens(value) {
  const t = /** @type {Record<string, unknown> | null} */ (value);
  return (
    !!t &&
    typeof t === "object" &&
    typeof t.access_token === "string" &&
    t.access_token !== "" &&
    typeof t.refresh_token === "string" &&
    t.refresh_token !== "" &&
    typeof t.expires_at_ms === "number" &&
    Number.isFinite(t.expires_at_ms)
  );
}

/**
 * @param {Tokens | null} tokens
 * @param {number} nowMs
 * @returns {TokenState}
 */
export function tokenState(tokens, nowMs) {
  if (!tokens) return "none";
  const left = tokens.expires_at_ms - nowMs;
  if (left <= 0) return "expired";
  return left < REFRESH_WITHIN_MS ? "expiring" : "fresh";
}

/**
 * Turns Cognito's /oauth2/token reply into what we store. A refresh reply carries no new
 * refresh token, so the old one is kept.
 * @param {unknown} reply parsed JSON
 * @param {number} nowMs
 * @param {Tokens | null} [previous]
 * @returns {Tokens | null} null when the reply is not usable
 */
export function tokensFromReply(reply, nowMs, previous = null) {
  const r = /** @type {Record<string, unknown> | null} */ (reply);
  if (!r || typeof r !== "object") return null;
  const access = r.access_token;
  const refresh = typeof r.refresh_token === "string" ? r.refresh_token : previous?.refresh_token;
  const expiresIn = r.expires_in;
  if (typeof access !== "string" || !access || !refresh) return null;
  if (typeof expiresIn !== "number" || !(expiresIn > 0)) return null;
  return {
    access_token: access,
    refresh_token: refresh,
    expires_at_ms: nowMs + Math.round(expiresIn * 1000),
  };
}

/**
 * Should the app show the sign-in screen instead of the one asked for? Never while a workout
 * is in progress: signing in is only needed to sync (M11), and a phone with no signal in a
 * garage must not be bounced away from the set the person is logging. Never for a shared workout
 * either: whoever has the link may see it (PLAN § Sharing).
 * @param {{mode: string, signedIn: boolean, hasActiveWorkout: boolean, path: string}} s
 * @returns {boolean}
 */
export function mustSignIn({ mode, signedIn, hasActiveWorkout, path }) {
  if (mode !== "cognito" || signedIn || hasActiveWorkout) return false;
  const { screen } = parseRoute(path);
  return screen !== "login" && screen !== "share";
}
