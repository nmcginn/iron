import assert from "node:assert/strict";
import { test } from "node:test";
import { saveOutcome } from "../../web/js/core/pending.js";

test("any 2xx means the workout may leave the pending queue", () => {
  for (const status of [200, 201, 204]) assert.equal(saveOutcome(status), "saved");
});

test("no response at all (offline) is retried, never failed", () => {
  assert.equal(saveOutcome(null), "retry");
});

test("server errors are retried", () => {
  for (const status of [500, 502, 503, 504]) assert.equal(saveOutcome(status), "retry");
});

test("408 and 429 are retried even though they are 4xx", () => {
  assert.equal(saveOutcome(408), "retry");
  assert.equal(saveOutcome(429), "retry");
});

test("409 is retried: another save got in the way, and the same request works a moment later", () => {
  assert.equal(saveOutcome(409), "retry");
});

test("401 asks for sign-in and keeps the queue", () => {
  assert.equal(saveOutcome(401), "sign_in");
});

test("any other 4xx is an unrecoverable failure that stays queued", () => {
  for (const status of [400, 403, 404, 413, 422]) {
    assert.equal(saveOutcome(status), "failed", String(status));
  }
});

test("odd statuses are retried rather than dropped", () => {
  assert.equal(saveOutcome(302), "retry");
  assert.equal(saveOutcome(Number.NaN), "retry");
});
