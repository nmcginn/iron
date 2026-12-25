// Sign-in with Google through Cognito's hosted UI (authorization code + PKCE). The only
// browser code that knows Cognito's endpoints. The rules (URLs, token lifetime, who must sign
// in) are in core/pkce.js and core/tokens.js; this file does the redirecting, the fetching
// and the storing.
//
// Tokens are not user data: dropping them only means signing in again. The in-progress
// workout and the pending queue are never touched here, so signing out or an expired session
// can't lose a set.

import defaultConfig from "../../config.js";
import {
  authorizeUrl,
  base64url,
  codeChallengeFromVerifier,
  logoutUrl,
  parseCallback,
  refreshRequestBody,
  tokenRequestBody,
  tokenUrl,
} from "../core/pkce.js";
import { isTokens, tokenState, tokensFromReply } from "../core/tokens.js";

export const AUTH_KEYS = {
  tokens: "tetsu.auth.v1",
  flow: "tetsu.auth-flow.v1", // the verifier and state between leaving for Google and coming back
};

/**
 * @typedef {import("../core/tokens.js").Tokens} Tokens
 * @typedef {{ok: true} | {ok: false, message: string}} SignInResult
 * @typedef {"ok" | "rejected" | "unavailable"} RefreshResult
 *   rejected: Cognito says the refresh token is no good (the person must sign in again).
 *   unavailable: couldn't ask (offline, or Cognito had a problem), so the tokens are kept.
 */

const MESSAGES = {
  unavailable:
    "Couldn't reach sign-in. Check your connection and try again. Your workout is safe on this phone.",
  offline:
    "You're offline. Connect to the internet to sign in. Your workouts are safe on this phone.",
  mismatch:
    "That sign-in didn't match the one this browser started, so it was ignored. Tap Sign in with Google to try again.",
  refused: "Sign-in was refused. Tap Sign in with Google to try again.",
};

/**
 * @param {{
 *   config?: {auth: {mode: string, user?: string, domain?: string, clientId?: string, redirectUri?: string}},
 *   storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null,
 *   fetch?: typeof fetch,
 *   now?: () => number,
 *   randomBytes?: (n: number) => Uint8Array,
 *   sha256?: (data: Uint8Array) => Promise<Uint8Array>,
 *   search?: () => string,
 *   goTo?: (url: string) => void,
 *   cleanUrl?: () => void,
 *   online?: () => boolean,
 * }} [deps] the browser's by default; replaced by stubs in unit tests
 */
export function createAuth({
  config = defaultConfig,
  storage = safeLocalStorage(),
  fetch: fetchFn = (...a) => globalThis.fetch(...a),
  now = () => Date.now(),
  randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n)),
  sha256 = async (data) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", /** @type {BufferSource} */ (data))),
  search = () => location.search,
  goTo = (url) => location.assign(url),
  cleanUrl = () => history.replaceState(null, "", location.pathname + location.hash),
  online = () => globalThis.navigator?.onLine !== false,
} = {}) {
  const mode = config.auth.mode;
  const oauth = {
    domain: config.auth.domain ?? "",
    clientId: config.auth.clientId ?? "",
    redirectUri: config.auth.redirectUri ?? "",
  };
  /** Kept in memory too, so a browser that refuses to store them still works for this visit. */
  let memory = /** @type {Tokens | null} */ (null);
  let inflight = /** @type {Promise<RefreshResult> | null} */ (null);

  /** @returns {Tokens | null} */
  function loadTokens() {
    try {
      const raw = storage?.getItem(AUTH_KEYS.tokens) ?? null;
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        if (isTokens(parsed)) return parsed;
      }
    } catch {
      // Unreadable tokens are the same as none: the person signs in again.
    }
    return memory;
  }

  /** @param {Tokens} tokens */
  function saveTokens(tokens) {
    memory = tokens;
    try {
      storage?.setItem(AUTH_KEYS.tokens, JSON.stringify(tokens));
    } catch {
      // Memory still has them for this visit; the next load asks the person to sign in.
    }
  }

  function clearTokens() {
    memory = null;
    try {
      storage?.removeItem(AUTH_KEYS.tokens);
    } catch {
      // Nothing more to do.
    }
  }

  /** @param {string} body @returns {Promise<{status: number, json: unknown} | null>} null: no answer */
  async function postToken(body) {
    try {
      const res = await fetchFn(tokenUrl(oauth), {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });
      /** @type {unknown} */
      let json = null;
      try {
        json = await res.json();
      } catch {
        // A non-JSON reply is judged by its status.
      }
      return { status: res.status, json };
    } catch {
      return null;
    }
  }

  /** @returns {Promise<RefreshResult>} one request at a time, however many callers ask */
  function refresh() {
    inflight ??= (async () => {
      try {
        const current = loadTokens();
        if (!current) return "rejected";
        const res = await postToken(refreshRequestBody(oauth, current.refresh_token));
        if (!res || res.status >= 500) return "unavailable";
        const next = res.status === 200 ? tokensFromReply(res.json, now(), current) : null;
        if (!next) {
          // A 4xx here means the refresh token was revoked or expired: only signing in helps.
          clearTokens();
          return "rejected";
        }
        saveTokens(next);
        return "ok";
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  return {
    mode,

    /** @returns {boolean} are there tokens (even ones that need refreshing)? */
    isSignedIn: () => loadTokens() !== null,

    /**
     * For telling whether something kept in memory is still this person's: another tab may have
     * signed someone else in.
     * @returns {string | null} changes with every sign-in, but not when a token is refreshed
     */
    session: () =>
      mode === "cognito" ? (loadTokens()?.refresh_token ?? null) : (config.auth.user ?? null),

    /**
     * Whose things on this phone are whose (io/store.js `switchTo`). Never used for access: the
     * server checks the token itself.
     * @returns {string | null} the same at every sign-in, or null if nobody is or it can't be read
     */
    person: () => subjectOf(loadTokens()?.access_token ?? ""),

    /** @returns {boolean} can this person use the app? Dev mode has no tokens but is always in. */
    hasAccess: () => mode !== "cognito" || loadTokens() !== null,

    /**
     * A token good for an API call, refreshed first if it is about to expire.
     * @returns {Promise<{token: string} | {token: null, why: "signed_out" | "unavailable"}>}
     */
    async getAccessToken() {
      const tokens = loadTokens();
      const state = tokenState(tokens, now());
      if (!tokens || state === "none") return { token: null, why: "signed_out" };
      if (state === "fresh") return { token: tokens.access_token };
      const result = await refresh();
      if (result === "ok") return { token: /** @type {Tokens} */ (loadTokens()).access_token };
      if (result === "rejected") return { token: null, why: "signed_out" };
      // Couldn't ask: a token that has not expired yet still works.
      return state === "expiring"
        ? { token: tokens.access_token }
        : { token: null, why: "unavailable" };
    },

    /** For a 401: one refresh, whatever the clock says. */
    refresh,

    /** The server refused a token we just refreshed: drop it so the person signs in again. */
    invalidate: clearTokens,

    /**
     * Run once on load. Finishes a sign-in if Cognito just sent the person back, and takes
     * the code out of the address bar either way (a code works once).
     * @returns {Promise<SignInResult | null>} null: this load is not a sign-in callback
     */
    async handleCallback() {
      if (mode !== "cognito") return null;
      const callback = parseCallback(search());
      if (!callback) return null;
      cleanUrl();
      const flow = readFlow(storage);
      removeFlow(storage);
      if (callback.kind === "error") return { ok: false, message: callback.message };
      if (!flow || flow.state !== callback.state) return { ok: false, message: MESSAGES.mismatch };

      const res = await postToken(
        tokenRequestBody(oauth, { code: callback.code, verifier: flow.verifier }),
      );
      if (!res || res.status >= 500) return { ok: false, message: MESSAGES.unavailable };
      const tokens = res.status === 200 ? tokensFromReply(res.json, now()) : null;
      if (!tokens) return { ok: false, message: MESSAGES.refused };
      saveTokens(tokens);
      return { ok: true };
    },

    /**
     * Sends the person to Google, by way of Cognito.
     * @returns {Promise<SignInResult>}
     */
    async signIn() {
      // Leaving now would swap the app for the browser's error page.
      if (!online()) return { ok: false, message: MESSAGES.offline };
      const verifier = base64url(randomBytes(32));
      const state = base64url(randomBytes(16));
      const challenge = await codeChallengeFromVerifier(verifier, sha256);
      try {
        storage?.setItem(AUTH_KEYS.flow, JSON.stringify({ state, verifier }));
      } catch {
        // Without it the callback is rejected as a mismatch, and the person is told so.
      }
      goTo(authorizeUrl(oauth, { state, challenge }));
      return { ok: true };
    },

    /** Forgets the tokens (and only the tokens), then ends the Cognito session. */
    signOut() {
      clearTokens();
      removeFlow(storage);
      goTo(logoutUrl(oauth));
    },
  };
}

/** @param {string} jwt @returns {string | null} Cognito's id for the person the token is for */
function subjectOf(jwt) {
  try {
    const payload = (jwt.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    const { sub } = JSON.parse(atob(payload));
    return typeof sub === "string" && sub !== "" ? sub : null;
  } catch {
    return null;
  }
}

/** @returns {Storage | null} */
function safeLocalStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** @param {Pick<Storage, "getItem"> | null} storage @returns {{state: string, verifier: string} | null} */
function readFlow(storage) {
  try {
    const flow = JSON.parse(storage?.getItem(AUTH_KEYS.flow) ?? "null");
    if (typeof flow?.state === "string" && typeof flow?.verifier === "string") return flow;
  } catch {
    // Treated as no flow in progress.
  }
  return null;
}

/** @param {Pick<Storage, "removeItem"> | null} storage */
function removeFlow(storage) {
  try {
    storage?.removeItem(AUTH_KEYS.flow);
  } catch {
    // Nothing more to do.
  }
}

export const auth = createAuth();
