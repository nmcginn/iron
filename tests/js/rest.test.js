import assert from "node:assert/strict";
import { test } from "node:test";
import { extendRest, isRest, justEnded, restView, startRest } from "../../web/js/core/rest.js";

const NOW = Date.UTC(2026, 11, 24, 17, 0, 0);
const rest = { workout_id: "w1", started_at_ms: NOW, rest_s: 90 };
/** @param {number} afterMs */
const viewAt = (afterMs) => restView(rest, { workoutId: "w1", now: NOW + afterMs });

test("a rest starts from now, at the length chosen", () => {
  assert.deepEqual(startRest({ workoutId: "w1", now: NOW, restS: 90 }), rest);
});

test("with the timer off there is no rest to start", () => {
  assert.equal(startRest({ workoutId: "w1", now: NOW, restS: 0 }), null);
});

test("a running rest shows whole seconds left, and never 0 before it is over", () => {
  assert.deepEqual(viewAt(0), { state: "running", seconds: 90 });
  assert.deepEqual(viewAt(1), { state: "running", seconds: 90 });
  assert.deepEqual(viewAt(1_000), { state: "running", seconds: 89 });
  assert.deepEqual(viewAt(89_999), { state: "running", seconds: 1 });
});

test("with exactly 0 s left the rest is over", () => {
  const view = viewAt(90_000);
  assert.deepEqual(view, { state: "over", seconds: 0 });
  assert.ok(!Object.is(view?.seconds, -0));
});

test("an ended rest says how long ago, and is forgotten after 10 minutes", () => {
  assert.deepEqual(viewAt(90_999), { state: "over", seconds: 0 });
  assert.deepEqual(viewAt(95_000), { state: "over", seconds: 5 });
  assert.deepEqual(viewAt(90_000 + 599_999), { state: "over", seconds: 599 });
  assert.equal(viewAt(90_000 + 600_000), null);
});

test("another workout's rest isn't shown, and neither is no rest", () => {
  assert.equal(restView(rest, { workoutId: "w2", now: NOW }), null);
  assert.equal(restView(null, { workoutId: "w1", now: NOW }), null);
});

test("a clock set back an hour shows the full length, never more", () => {
  assert.deepEqual(viewAt(-3_600_000), { state: "running", seconds: 90 });
});

test("a longer rest adds to what is left", () => {
  const longer = extendRest(rest, 30, NOW + 60_000);
  assert.deepEqual(longer, { ...rest, rest_s: 120 });
  assert.deepEqual(restView(longer, { workoutId: "w1", now: NOW + 60_000 }), {
    state: "running",
    seconds: 60,
  });
});

test("adding to a rest that is over counts from now", () => {
  for (const after of [90_000, 200_000]) {
    const again = extendRest(rest, 30, NOW + after);
    assert.deepEqual(again, { workout_id: "w1", started_at_ms: NOW + after, rest_s: 30 });
  }
});

test("only a rest seen running that ended just now is worth a buzz", () => {
  const running = viewAt(89_000);
  assert.equal(justEnded(running, viewAt(90_000)), true);
  assert.equal(justEnded(running, viewAt(91_000)), true);
  assert.equal(justEnded(running, viewAt(89_500)), false, "still running");
  assert.equal(justEnded(viewAt(90_000), viewAt(90_250)), false, "already said");
  assert.equal(justEnded(null, viewAt(90_000)), false, "just reloaded");
  assert.equal(justEnded(running, viewAt(92_000)), false, "the phone was locked");
  assert.equal(justEnded(running, null), false, "skipped");
});

test("only a whole, finite rest counts as one", () => {
  assert.equal(isRest(rest), true);
  for (const bad of [
    null,
    "90",
    [],
    {},
    { ...rest, workout_id: 7 },
    { ...rest, started_at_ms: "now" },
    { ...rest, started_at_ms: Number.POSITIVE_INFINITY },
    { ...rest, rest_s: 0 },
    { ...rest, rest_s: null },
  ]) {
    assert.equal(isRest(bad), false, JSON.stringify(bad));
  }
});
