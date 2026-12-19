// OAuth authorization code + PKCE (RFC 7636) for Cognito's hosted UI: the pure parts.
// Randomness, hashing, the network and the address bar are passed in or done by io/auth.js,
// so every URL and body here is testable with exact strings.

const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * @typedef {{domain: string, clientId: string, redirectUri: string}} OAuthConfig
 *   domain is the Cognito domain host, e.g. `tetsu-1a2b.auth.us-east-1.amazoncognito.com`
 */

/** The scopes the app client allows (infra/app/auth.tf). */
export const SCOPE = "openid email profile";

/**
 * @param {Uint8Array} bytes
 * @returns {string} base64url without padding, as RFC 7636 § 3 wants
 */
export function base64url(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64URL[(n >> 18) & 63] ?? "";
    out += B64URL[(n >> 12) & 63] ?? "";
    if (i + 1 < bytes.length) out += B64URL[(n >> 6) & 63] ?? "";
    if (i + 2 < bytes.length) out += B64URL[n & 63] ?? "";
  }
  return out;
}

/**
 * @param {string} verifier the PKCE code verifier (base64url, so plain ASCII)
 * @param {(data: Uint8Array) => Uint8Array | Promise<Uint8Array>} sha256
 * @returns {Promise<string>} S256 challenge: base64url(SHA-256(ASCII(verifier)))
 */
export async function codeChallengeFromVerifier(verifier, sha256) {
  const ascii = new Uint8Array(verifier.length);
  for (let i = 0; i < verifier.length; i++) ascii[i] = verifier.charCodeAt(i) & 0x7f;
  return base64url(await sha256(ascii));
}

/**
 * @param {Record<string, string>} params
 * @returns {string} `a=1&b=2` with every key and value percent-encoded
 */
function formEncode(params) {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
}

/**
 * Where to send the browser to sign in. `identity_provider=Google` skips Cognito's own page
 * (D31), so the person goes straight to Google.
 * @param {OAuthConfig} cfg
 * @param {{state: string, challenge: string}} flow
 * @returns {string}
 */
export function authorizeUrl(cfg, { state, challenge }) {
  const query = formEncode({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    scope: SCOPE,
    identity_provider: "Google",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return `https://${cfg.domain}/oauth2/authorize?${query}`;
}

/** @param {OAuthConfig} cfg @returns {string} */
export function tokenUrl(cfg) {
  return `https://${cfg.domain}/oauth2/token`;
}

/**
 * Form body that swaps the callback's `code` for tokens.
 * @param {OAuthConfig} cfg
 * @param {{code: string, verifier: string}} flow
 * @returns {string}
 */
export function tokenRequestBody(cfg, { code, verifier }) {
  return formEncode({
    grant_type: "authorization_code",
    client_id: cfg.clientId,
    code,
    redirect_uri: cfg.redirectUri,
    code_verifier: verifier,
  });
}

/**
 * @param {OAuthConfig} cfg
 * @param {string} refreshToken
 * @returns {string}
 */
export function refreshRequestBody(cfg, refreshToken) {
  return formEncode({
    grant_type: "refresh_token",
    client_id: cfg.clientId,
    refresh_token: refreshToken,
  });
}

/**
 * Ends the Cognito session, then Cognito sends the browser back to the app.
 * @param {OAuthConfig} cfg
 * @returns {string}
 */
export function logoutUrl(cfg) {
  return `https://${cfg.domain}/logout?${formEncode({
    client_id: cfg.clientId,
    logout_uri: cfg.redirectUri,
  })}`;
}

/** @param {string} s @returns {string} */
function decode(s) {
  const spaced = s.replace(/\+/g, " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced; // a stray % in a message we only display
  }
}

/**
 * @typedef {{kind: "code", code: string, state: string} | {kind: "error", message: string}} Callback
 */

/**
 * Reads the address bar after Cognito sends the person back. Cognito reports a refusal (for
 * example the invite-only pre-sign-up rejection) as `error` + `error_description`, and that
 * description is for the person, so it is passed on as it arrived.
 * @param {string} search `location.search`, with or without the leading `?`
 * @returns {Callback | null} null when this is not an OAuth callback at all
 */
export function parseCallback(search) {
  /** @type {Map<string, string>} */
  const q = new Map();
  for (const pair of search.replace(/^\?/, "").split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const key = decode(eq < 0 ? pair : pair.slice(0, eq));
    if (!q.has(key)) q.set(key, eq < 0 ? "" : decode(pair.slice(eq + 1)));
  }
  const error = q.get("error");
  if (error) {
    const detail = q.get("error_description") || error;
    return { kind: "error", message: `Couldn't sign you in. ${detail}` };
  }
  const code = q.get("code");
  if (code) return { kind: "code", code, state: q.get("state") ?? "" };
  return null;
}
