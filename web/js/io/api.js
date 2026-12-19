// The only place the app talks to the server. Results are values, never exceptions
// (ARCHITECTURE § Errors). Which statuses mean what is core/pending.js's call, not this file's.

import defaultConfig from "../../config.js";
import { saveOutcome } from "../core/pending.js";

/**
 * @typedef {{kind: "offline" | "auth" | "invalid" | "server", message: string, status: number | null}} ApiError
 *   what to tell the person: no response / 401 / refused for good / try again later
 * @typedef {{ok: true, value: any, status: number} | {ok: false, error: ApiError}} ApiResult
 * @typedef {{apiBase: string, auth: {mode: string, user?: string}}} Config
 */

const MESSAGES = {
  offline: "You're offline. Your workout is safe on this phone and will sync automatically.",
  auth: "You're signed out. Sign in again and your workout will sync; it's safe on this phone.",
  server: "The server had a problem. Your workout is safe on this phone and we'll retry.",
  invalid: "The server couldn't accept this workout.",
};

/**
 * @param {{fetch?: typeof fetch, config?: Config}} [deps] replaced by stubs in unit tests
 */
export function createApi({
  fetch: fetchFn = (...a) => globalThis.fetch(...a),
  config = defaultConfig,
} = {}) {
  /** @returns {Record<string, string>} */
  function authHeaders() {
    // Dev mode only; Cognito arrives in M11.
    return config.auth.mode === "dev" && config.auth.user
      ? { Authorization: `Bearer ${config.auth.user}` }
      : {};
  }

  /**
   * @param {string} path e.g. "/stats"; the base path comes from config
   * @param {{method?: string, body?: unknown}} [opts]
   * @returns {Promise<ApiResult>}
   */
  async function apiFetch(path, opts = {}) {
    /** @type {Response} */
    let res;
    try {
      res = await fetchFn(config.apiBase + path, {
        method: opts.method ?? "GET",
        headers: {
          ...authHeaders(),
          ...(opts.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
    } catch {
      return { ok: false, error: { kind: "offline", message: MESSAGES.offline, status: null } };
    }
    /** @type {any} */
    let body = null;
    try {
      body = res.status === 204 ? null : await res.json();
    } catch {
      // A non-JSON body (a proxy's error page) is handled by status below.
    }
    const outcome = saveOutcome(res.status);
    if (outcome === "saved") {
      // A 2xx with an unreadable body can't be trusted as saved.
      if (res.status !== 204 && body === null) {
        return {
          ok: false,
          error: { kind: "server", message: MESSAGES.server, status: res.status },
        };
      }
      return { ok: true, value: body, status: res.status };
    }
    const kind = outcome === "sign_in" ? "auth" : outcome === "failed" ? "invalid" : "server";
    const detail = typeof body?.error === "string" ? body.error : "";
    const message = kind === "invalid" && detail ? detail : MESSAGES[kind];
    return { ok: false, error: { kind, message, status: res.status } };
  }

  return {
    apiFetch,
    getStats: () => apiFetch("/stats"),
    /** @param {{id: string}} workout */
    putWorkout: (workout) =>
      apiFetch(`/workouts/${encodeURIComponent(workout.id)}`, { method: "PUT", body: workout }),
    /** @param {string} id */
    getWorkout: (id) => apiFetch(`/workouts/${encodeURIComponent(id)}`),
  };
}

export const api = createApi();
