import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  authorizeUrl,
  base64url,
  codeChallengeFromVerifier,
  logoutUrl,
  parseCallback,
  refreshRequestBody,
  tokenRequestBody,
  tokenUrl,
} from "../../web/js/core/pkce.js";

const CFG = {
  domain: "tetsu-1a2b.auth.us-east-1.amazoncognito.com",
  clientId: "client123",
  redirectUri: "https://tetsu.example.com/",
};

/** @param {Uint8Array} data */
const sha256 = (data) => new Uint8Array(createHash("sha256").update(data).digest());

// RFC 7636 Appendix B: the one published S256 test vector.
const RFC_OCTETS = Uint8Array.from([
  116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105,
  214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121,
]);
const RFC_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const RFC_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

test("base64url_encodes_the_rfc_7636_octets_without_padding", () => {
  assert.equal(base64url(RFC_OCTETS), RFC_VERIFIER);
});

test("base64url_handles_every_remainder_length_and_the_url_safe_alphabet", () => {
  assert.equal(base64url(new Uint8Array([])), "");
  assert.equal(base64url(new Uint8Array([0xfb])), "-w");
  assert.equal(base64url(new Uint8Array([0xfb, 0xff])), "-_8");
  assert.equal(base64url(new Uint8Array([0xfb, 0xff, 0xbf])), "-_-_");
  assert.ok(!/[+/=]/.test(base64url(Uint8Array.from({ length: 256 }, (_, i) => i))));
});

test("code_challenge_matches_the_rfc_7636_test_vector", async () => {
  assert.equal(await codeChallengeFromVerifier(RFC_VERIFIER, sha256), RFC_CHALLENGE);
});

test("code_challenge_accepts_an_async_hash_like_crypto_subtle", async () => {
  assert.equal(
    await codeChallengeFromVerifier(RFC_VERIFIER, async (d) => sha256(d)),
    RFC_CHALLENGE,
  );
});

test("authorize_url_has_exactly_the_params_cognito_needs_in_a_fixed_order", () => {
  assert.equal(
    authorizeUrl(CFG, { state: "st-1", challenge: RFC_CHALLENGE }),
    `https://tetsu-1a2b.auth.us-east-1.amazoncognito.com/oauth2/authorize?response_type=code&client_id=client123&redirect_uri=https%3A%2F%2Ftetsu.example.com%2F&scope=openid%20email%20profile&identity_provider=Google&state=st-1&code_challenge=${RFC_CHALLENGE}&code_challenge_method=S256`,
  );
});

test("token_request_body_sends_the_verifier_and_the_same_redirect_uri", () => {
  assert.equal(
    tokenRequestBody(CFG, { code: "abc 123", verifier: RFC_VERIFIER }),
    `grant_type=authorization_code&client_id=client123&code=abc%20123&redirect_uri=https%3A%2F%2Ftetsu.example.com%2F&code_verifier=${RFC_VERIFIER}`,
  );
  assert.equal(tokenUrl(CFG), "https://tetsu-1a2b.auth.us-east-1.amazoncognito.com/oauth2/token");
});

test("refresh_request_body_names_the_refresh_grant", () => {
  assert.equal(
    refreshRequestBody(CFG, "r+t/1="),
    "grant_type=refresh_token&client_id=client123&refresh_token=r%2Bt%2F1%3D",
  );
});

test("logout_url_returns_to_the_app", () => {
  assert.equal(
    logoutUrl(CFG),
    "https://tetsu-1a2b.auth.us-east-1.amazoncognito.com/logout?client_id=client123&logout_uri=https%3A%2F%2Ftetsu.example.com%2F",
  );
});

test("parse_callback_reads_code_and_state", () => {
  assert.deepEqual(parseCallback("?code=abc&state=xyz"), {
    kind: "code",
    code: "abc",
    state: "xyz",
  });
});

test("parse_callback_is_null_for_an_ordinary_page_load", () => {
  assert.equal(parseCallback(""), null);
  assert.equal(parseCallback("?utm_source=x"), null);
  assert.equal(parseCallback("?state=only"), null);
});

test("parse_callback_passes_cognitos_invite_only_message_on_as_it_arrived", () => {
  const cb = parseCallback(
    "?error=invalid_request&error_description=PreSignUp+failed+with+error+This+Tetsu+is+invite-only.+Ask+the+owner+to+add+your+email..&state=s",
  );
  assert.equal(cb?.kind, "error");
  assert.match(
    /** @type {{message: string}} */ (cb).message,
    /PreSignUp failed with error This Tetsu is invite-only\. Ask the owner to add your email\.\./,
  );
});

test("parse_callback_falls_back_to_the_error_code_and_survives_a_stray_percent", () => {
  assert.deepEqual(parseCallback("?error=access_denied"), {
    kind: "error",
    message: "Couldn't sign you in. access_denied",
  });
  assert.equal(parseCallback("?error=x&error_description=100%+sure")?.kind, "error");
});

test("parse_callback_prefers_an_error_over_a_code", () => {
  assert.equal(parseCallback("?code=abc&state=s&error=access_denied")?.kind, "error");
});
