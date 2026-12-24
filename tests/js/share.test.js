import assert from "node:assert/strict";
import { test } from "node:test";
import { isWorkoutId, sharedErrorView, shareErrorText } from "../../web/js/core/share.js";
import { uuidv7 } from "../../web/js/core/uuid7.js";

/** @param {string} kind @param {number | null} status */
const failure = (kind, status, message = "Your workout is safe on this phone.") => ({
  kind,
  status,
  message,
});

test("an id this app makes is recognised, and one that was cut short or added to is not", () => {
  const id = uuidv7(1_766_000_000_000, new Uint8Array(16).fill(7));
  assert.equal(isWorkoutId(id), true);
  assert.equal(isWorkoutId(id.toUpperCase()), true);
  for (const bad of ["", id.slice(0, -1), `${id}.`, `${id}/x`, `x${id}`, "%E0%A4%A"]) {
    assert.equal(isWorkoutId(bad), false, bad);
  }
});

test("a dead link says so and offers no retry, because trying again can't help", () => {
  assert.deepEqual(sharedErrorView(failure("invalid", 404)), {
    message:
      "This link doesn't work. The workout may have been deleted, or its owner stopped sharing it.",
    canRetry: false,
  });
});

test("a visitor who is offline, throttled or hits a server problem is told so and can try again", () => {
  assert.deepEqual(sharedErrorView(failure("offline", null)), {
    message: "You're offline. Connect to the internet and try again.",
    canRetry: true,
  });
  for (const [kind, status] of /** @type {[string, number][]} */ ([
    ["server", 429],
    ["server", 500],
    ["server", 503],
    ["auth", 401],
    ["invalid", 403],
  ])) {
    assert.deepEqual(
      sharedErrorView(failure(kind, status)),
      { message: "Couldn't load this workout right now. Try again in a minute.", canRetry: true },
      `${status}`,
    );
  }
});

test("the owner is told what failed and what to do, in words about sharing", () => {
  assert.equal(
    shareErrorText("share", failure("offline", null)),
    "Couldn't share. You're offline. Try again when you have a signal.",
  );
  assert.equal(
    shareErrorText("share", failure("auth", 401)),
    "Couldn't share. You're signed out. Sign in, then try again.",
  );
  assert.equal(
    shareErrorText("share", failure("server", 500)),
    "Couldn't share. The server had a problem. Try again in a moment.",
  );
  // The server's own words for a 404 or a 409.
  assert.equal(shareErrorText("share", failure("invalid", 409, "Taken.")), "Taken.");
});

test("a failed stop never lets the owner believe the link is off", () => {
  for (const kind of ["offline", "auth", "server"]) {
    assert.match(shareErrorText("unshare", failure(kind, null)), /the link may still work/, kind);
  }
});
