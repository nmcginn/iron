import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PREFS, prefsFrom, REST_CHOICES_S } from "../../web/js/core/prefs.js";

test("someone who never opened Settings rests for 1:30 and sees pounds", () => {
  assert.deepEqual(prefsFrom(undefined), { rest_s: 90, unit: "lb" });
  assert.deepEqual(DEFAULT_PREFS, { rest_s: 90, unit: "lb" });
});

test("every choice on the screen is kept, off included", () => {
  for (const s of REST_CHOICES_S) assert.equal(prefsFrom({ rest_s: s }).rest_s, s);
  assert.equal(REST_CHOICES_S.includes(0), true);
  assert.equal(REST_CHOICES_S.includes(DEFAULT_PREFS.rest_s), true);
});

test("an unreadable preference takes its default", () => {
  for (const bad of [null, 7, "x", [], {}, { rest_s: "60" }, { rest_s: -60 }, { rest_s: 61 }]) {
    assert.deepEqual(prefsFrom(bad), DEFAULT_PREFS, JSON.stringify(bad));
  }
});

test("an unknown unit is pounds, and costs nobody their rest length", () => {
  assert.equal(prefsFrom({ unit: "kg" }).unit, "kg");
  for (const unit of ["KG", "stone", "", 1, null, undefined, {}]) {
    assert.deepEqual(prefsFrom({ rest_s: 60, unit }), { rest_s: 60, unit: "lb" });
  }
  assert.deepEqual(prefsFrom({ rest_s: 61, unit: "kg" }), { rest_s: 90, unit: "kg" });
});

test("a field from another release doesn't cost the ones we know", () => {
  assert.deepEqual(prefsFrom({ rest_s: 180, colour: 7 }), { rest_s: 180, unit: "lb" });
});
