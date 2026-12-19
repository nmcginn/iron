import assert from "node:assert/strict";
import { test } from "node:test";
import { funEquivalent } from "../../web/js/core/fun.js";

test("under 15 lb there is nothing to compare to", () => {
  assert.equal(funEquivalent(0), null);
  assert.equal(funEquivalent(14.9), null);
  assert.equal(funEquivalent(Number.NaN), null);
  assert.equal(funEquivalent(Number.POSITIVE_INFINITY), null);
});

test("exactly 15 lb is one bowling ball", () => {
  assert.deepEqual(funEquivalent(15), {
    count: 1,
    singular: "bowling ball",
    plural: "bowling balls",
    text: "about 1 bowling ball",
  });
});

test("the largest object whose count lands in 1 to 20 wins, even over a bigger count", () => {
  // floor(3000/2900) = 1, and the car is the heaviest object that fits at least once.
  assert.equal(funEquivalent(3000)?.text, "about 1 compact car");
  // 2,970 lb = exactly 3 pianos, but a giraffe (1) and a compact car (1) fit as well.
  // The car is heavier, so it wins: "largest object" beats "biggest count".
  assert.equal(funEquivalent(2970)?.text, "about 1 compact car");
  assert.equal(funEquivalent(2800)?.text, "about 1 giraffe");
  assert.equal(funEquivalent(2000)?.text, "about 2 polar bears");
});

test("a count is never above 20 and never below 1", () => {
  for (let volume = 15; volume <= 500_000; volume = Math.ceil(volume * 1.07)) {
    const fun = funEquivalent(volume);
    assert.ok(fun, `${volume}`);
    assert.ok(fun.count >= 1 && fun.count <= 20, `${volume} gave ${fun.count}`);
  }
});

test("the count rounds down, so it never claims more than was lifted", () => {
  assert.equal(funEquivalent(29.9)?.text, "about 1 bowling ball");
  assert.equal(funEquivalent(30)?.text, "about 2 bowling balls");
});

test("a huge volume falls back to the heaviest object with its real count", () => {
  assert.equal(funEquivalent(1_000_000)?.text, "about 40 school buses");
});

test("plural and singular follow the count", () => {
  assert.equal(funEquivalent(25_000)?.text, "about 1 school bus");
  assert.equal(funEquivalent(50_000)?.text, "about 2 school buses");
});
