// The only place the app talks to the server. Results are values, never exceptions
// (ARCHITECTURE § Errors). Which statuses mean what is core/pending.js's call, not this file's.

import defaultConfig from "../../config.js";
import { saveOutcome } from "../core/pending.js";
import { auth as defaultAuth } from "./auth.js";

/**
 * @typedef {{kind: "offline" | "auth" | "invalid" | "server", message: string, status: number | null}} ApiError
 *   what to tell the person: no response / 401 / refused for good / try again later
 * @typedef {{ok: true, value: any, status: number} | {ok: false, error: ApiError}} ApiResult
 * @typedef {{apiBase: string, auth: {mode: string, user?: string}}} Config
 * @typedef {Pick<ReturnType<typeof import("./auth.js").createAuth>, "getAccessToken" | "refresh" | "invalidate">} Auth
 */

const MESSAGES = {
  offline: "You're offline. Your workout is safe on this phone and will sync automatically.",
  auth: "You're signed out. Sign in again and your workout will sync; it's safe on this phone.",
  server: "The server had a problem. Your workout is safe on this phone and we'll retry.",
  invalid: "The server couldn't accept this workout.",
  unavailable:
    "Couldn't reach sign-in to refresh your session. Your workout is safe on this phone and we'll retry.",
};

/**
 * @param {{fetch?: typeof fetch, config?: Config, auth?: Auth}} [deps] replaced by stubs in unit tests
 */
export function createApi({
  fetch: fetchFn = (...a) => globalThis.fetch(...a),
  config = defaultConfig,
  auth = defaultAuth,
} = {}) {
  /**
   * @returns {Promise<{headers: Record<string, string>} | {error: ApiError}>} no `headers` means
   *   the call must not be made: there is nobody to make it as
   */
  async function authHeaders() {
    if (config.auth.mode === "dev") {
      return { headers: config.auth.user ? { Authorization: `Bearer ${config.auth.user}` } : {} };
    }
    const got = await auth.getAccessToken();
    if (got.token !== null) return { headers: { Authorization: `Bearer ${got.token}` } };
    // 401 is what tells sync to stop retrying and ask for sign-in; "unavailable" is just a retry.
    return got.why === "signed_out"
      ? { error: { kind: "auth", message: MESSAGES.auth, status: 401 } }
      : { error: { kind: "offline", message: MESSAGES.unavailable, status: null } };
  }

  /**
   * @param {string} path e.g. "/stats"; the base path comes from config
   * @param {{method?: string, body?: unknown}} [opts]
   * @returns {Promise<ApiResult>}
   */
  async function apiFetch(path, opts = {}) {
    /** @type {Response | null} */
    let res = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const who = await authHeaders();
      if (!("headers" in who)) return { ok: false, error: who.error };
      try {
        res = await fetchFn(config.apiBase + path, {
          method: opts.method ?? "GET",
          headers: {
            ...who.headers,
            ...(opts.body === undefined ? {} : { "Content-Type": "application/json" }),
          },
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        });
      } catch {
        return { ok: false, error: { kind: "offline", message: MESSAGES.offline, status: null } };
      }
      // A 401 may only mean the token expired early: refresh once and ask again (M11).
      if (res.status !== 401 || config.auth.mode === "dev") break;
      if (attempt === 1) {
        // Refreshed and still refused: this session is no use, so ask the person to sign in.
        auth.invalidate();
        break;
      }
      const refreshed = await auth.refresh();
      if (refreshed === "unavailable") {
        // Can't tell whether the session is good, so don't sign anyone out: retry later.
        return {
          ok: false,
          error: { kind: "offline", message: MESSAGES.unavailable, status: null },
        };
      }
      if (refreshed === "rejected") break; // auth has already dropped the tokens
    }
    if (!res)
      return { ok: false, error: { kind: "offline", message: MESSAGES.offline, status: null } };
    return readReply(res);
  }

  /** @param {Response} res @returns {Promise<ApiResult>} */
  async function readReply(res) {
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
    // The queues retry a 409, but someone waiting for a delete or a share needs the server's words.
    const refused = outcome === "failed" || res.status === 409;
    const kind = outcome === "sign_in" ? "auth" : refused ? "invalid" : "server";
    const detail = typeof body?.error === "string" ? body.error : "";
    const message = kind === "invalid" && detail ? detail : MESSAGES[kind];
    return { ok: false, error: { kind, message, status: res.status } };
  }

  return {
    apiFetch,
    getStats: () => apiFetch("/stats"),
    /** @param {string} since RFC 3339 */
    getProgress: (since) => apiFetch(`/progress?since=${encodeURIComponent(since)}`),
    /** @param {{id: string}} workout */
    putWorkout: (workout) =>
      apiFetch(`/workouts/${encodeURIComponent(workout.id)}`, { method: "PUT", body: workout }),
    /** @param {string} id */
    getWorkout: (id) => apiFetch(`/workouts/${encodeURIComponent(id)}`),
    /** @param {string} id */
    deleteWorkout: (id) => apiFetch(`/workouts/${encodeURIComponent(id)}`, { method: "DELETE" }),
    /** @param {string} id */
    shareWorkout: (id) => apiFetch(`/workouts/${encodeURIComponent(id)}/share`, { method: "PUT" }),
    /** @param {string} id */
    unshareWorkout: (id) =>
      apiFetch(`/workouts/${encodeURIComponent(id)}/share`, { method: "DELETE" }),
    listCustomExercises: () => apiFetch("/exercises/custom"),
    /** @param {{id: string}} exercise */
    putCustomExercise: (exercise) =>
      apiFetch(`/exercises/custom/${encodeURIComponent(exercise.id)}`, {
        method: "PUT",
        body: exercise,
      }),
    /** @param {string} id */
    deleteCustomExercise: (id) =>
      apiFetch(`/exercises/custom/${encodeURIComponent(id)}`, { method: "DELETE" }),
    listRoutines: () => apiFetch("/routines"),
    /** @param {{id: string}} routine */
    putRoutine: (routine) =>
      apiFetch(`/routines/${encodeURIComponent(routine.id)}`, { method: "PUT", body: routine }),
    /** @param {string} id */
    deleteRoutine: (id) => apiFetch(`/routines/${encodeURIComponent(id)}`, { method: "DELETE" }),
    exportAll: () => apiFetch("/export"),
    /**
     * A workout someone shared. It never touches the sign-in, not even to refresh or drop it: the
     * page is public, so an expired session must not be able to break it.
     * @param {string} id
     * @returns {Promise<ApiResult>}
     */
    async getShared(id) {
      try {
        return await readReply(
          await fetchFn(`${config.apiBase}/shared/${encodeURIComponent(id)}`, { method: "GET" }),
        );
      } catch {
        return { ok: false, error: { kind: "offline", message: MESSAGES.offline, status: null } };
      }
    },
    /**
     * Newest first.
     * @param {{limit: number, cursor?: string | null}} page `cursor` is the last reply's `next_cursor`
     */
    listWorkouts: ({ limit, cursor }) =>
      apiFetch(`/workouts?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`),
  };
}

export const api = createApi();
