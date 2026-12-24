import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isTokens,
  mustSignIn,
  REFRESH_WITHIN_MS,
  tokenState,
  tokensFromReply,
} from "../../web/js/core/tokens.js";

const T = { access_token: "a", refresh_token: "r", expires_at_ms: 1_000_000 };

test("token_state_is_expiring_inside_five_minutes_and_fresh_at_exactly_five", () => {
  assert.equal(tokenState(null, 0), "none");
  assert.equal(tokenState(T, T.expires_at_ms - REFRESH_WITHIN_MS - 1), "fresh");
  assert.equal(tokenState(T, T.expires_at_ms - REFRESH_WITHIN_MS), "fresh");
  assert.equal(tokenState(T, T.expires_at_ms - REFRESH_WITHIN_MS + 1), "expiring");
  assert.equal(tokenState(T, T.expires_at_ms - 1), "expiring");
  assert.equal(tokenState(T, T.expires_at_ms), "expired");
});

test("tokens_from_reply_stores_expiry_as_an_absolute_time_and_drops_the_id_token", () => {
  assert.deepEqual(
    tokensFromReply(
      { access_token: "a", id_token: "i", refresh_token: "r", expires_in: 3600 },
      1000,
    ),
    { access_token: "a", refresh_token: "r", expires_at_ms: 3_601_000 },
  );
});

test("a_refresh_reply_without_a_refresh_token_keeps_the_old_one", () => {
  assert.deepEqual(tokensFromReply({ access_token: "b", expires_in: 3600 }, 0, T), {
    access_token: "b",
    refresh_token: "r",
    expires_at_ms: 3_600_000,
  });
});

test("tokens_from_reply_rejects_replies_that_cannot_be_used", () => {
  assert.equal(tokensFromReply(null, 0), null);
  assert.equal(tokensFromReply("x", 0), null);
  assert.equal(tokensFromReply({ access_token: "a", expires_in: 3600 }, 0), null); // no refresh token ever
  assert.equal(tokensFromReply({ access_token: "", refresh_token: "r", expires_in: 1 }, 0), null);
  assert.equal(tokensFromReply({ access_token: "a", refresh_token: "r" }, 0), null);
  assert.equal(tokensFromReply({ access_token: "a", refresh_token: "r", expires_in: 0 }, 0), null);
  assert.equal(
    tokensFromReply({ access_token: "a", refresh_token: "r", expires_in: "3600" }, 0),
    null,
  );
});

test("is_tokens_rejects_corrupt_storage_shapes", () => {
  assert.ok(isTokens(T));
  for (const bad of [
    null,
    5,
    "x",
    [],
    {},
    { ...T, access_token: "" },
    { ...T, expires_at_ms: "1" },
    { ...T, expires_at_ms: Number.NaN },
  ]) {
    assert.equal(isTokens(bad), false, JSON.stringify(bad));
  }
});

test("must_sign_in_only_when_cognito_is_on_nobody_is_signed_in_and_no_workout_is_active", () => {
  const base = { mode: "cognito", signedIn: false, hasActiveWorkout: false, path: "/" };
  assert.equal(mustSignIn(base), true);
  assert.equal(mustSignIn({ ...base, path: "/summary/abc" }), true);
  assert.equal(mustSignIn({ ...base, path: "/routine/abc/add" }), true);
  assert.equal(mustSignIn({ ...base, path: "/progress/0007" }), true);
  assert.equal(mustSignIn({ ...base, path: "/login" }), false); // already there
  assert.equal(mustSignIn({ ...base, signedIn: true }), false);
  assert.equal(mustSignIn({ ...base, mode: "dev" }), false);
});

test("a shared workout never asks anyone to sign in, and neither does a mangled link to one", () => {
  const base = { mode: "cognito", signedIn: false, hasActiveWorkout: false };
  for (const path of ["/share/abc", "/share/", "/share/%E0"]) {
    assert.equal(mustSignIn({ ...base, path }), false, path);
  }
  assert.equal(mustSignIn({ ...base, path: "/shared/abc" }), true, "only that one screen");
});

test("a_workout_in_progress_is_never_bounced_to_sign_in", () => {
  for (const path of ["/", "/workout", "/workout/add"]) {
    assert.equal(
      mustSignIn({ mode: "cognito", signedIn: false, hasActiveWorkout: true, path }),
      false,
      path,
    );
  }
});
