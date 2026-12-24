import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PREFS, prefsFrom, REST_CHOICES_S } from "../../web/js/core/prefs.js";

test("someone who never opened Settings rests for 1:30", () => {
  assert.deepEqual(prefsFrom(undefined), { rest_s: 90 });
  assert.deepEqual(DEFAULT_PREFS, { rest_s: 90 });
});

test("every choice on the screen is kept, off included", () => {
  for (const s of REST_CHOICES_S) assert.deepEqual(prefsFrom({ rest_s: s }), { rest_s: s });
  assert.equal(REST_CHOICES_S.includes(0), true);
  assert.equal(REST_CHOICES_S.includes(DEFAULT_PREFS.rest_s), true);
});

test("an unreadable preference takes its default", () => {
  for (const bad of [null, 7, "x", [], {}, { rest_s: "60" }, { rest_s: -60 }, { rest_s: 61 }]) {
    assert.deepEqual(prefsFrom(bad), DEFAULT_PREFS, JSON.stringify(bad));
  }
});

test("a field from another release doesn't cost the ones we know", () => {
  assert.deepEqual(prefsFrom({ rest_s: 180, colour: 7 }), { rest_s: 180 });
});
