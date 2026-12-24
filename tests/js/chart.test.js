import assert from "node:assert/strict";
import { test } from "node:test";
import { axisSteps, barRects, linePoints, place } from "../../web/js/core/chart.js";

test("axis steps are round numbers that cover the values", () => {
  assert.deepEqual(axisSteps(0, 12_340), [0, 5000, 10_000, 15_000]);
  assert.deepEqual(axisSteps(0, 20_000), [0, 5000, 10_000, 15_000, 20_000]);
  assert.deepEqual(axisSteps(0, 7), [0, 2, 4, 6, 8]);
  assert.deepEqual(axisSteps(183, 204.7), [180, 190, 200, 210]);
  assert.deepEqual(axisSteps(0, 1), [0, 0.5, 1]);
  assert.deepEqual(axisSteps(0.1, 0.5), [0.1, 0.2, 0.3, 0.4, 0.5]);
});

test("axis steps always reach both ends, evenly, and are never many", () => {
  for (const low of [0, 0.3, 45, 999.9]) {
    for (let span = 0.1; span < 1_000_000; span *= 1.37) {
      const high = low + span;
      const steps = axisSteps(low, high);
      const [first = Number.NaN, second = Number.NaN] = steps;
      const last = steps.at(-1) ?? Number.NaN;
      const why = `${low} to ${high}: ${steps}`;
      assert.ok(first <= low + 1e-6 && last >= high - 1e-6, why);
      assert.ok(low - first < second - first && last - high < second - first, why);
      assert.ok(steps.length >= 3 && steps.length <= 6, why);
    }
  }
});

test("with one value, or none above 0, the axis starts at 0", () => {
  assert.deepEqual(axisSteps(0, 0), [0]);
  assert.deepEqual(axisSteps(100, 100), [0, 50, 100]);
});

test("steps are never smaller than the smallest asked for", () => {
  assert.deepEqual(axisSteps(12, 13, 1), [12, 13]);
  assert.deepEqual(axisSteps(12, 14, 1), [12, 13, 14]);
  assert.deepEqual(axisSteps(100, 100.1, 1), [100, 101]);
  assert.deepEqual(axisSteps(1, 1, 1), [0, 1]);
  assert.deepEqual(axisSteps(183, 204.7, 1), [180, 190, 200, 210]);
});

test("a value is placed by its share of the range, and a lone value in the middle", () => {
  assert.equal(place(15, [10, 20], 300), 150);
  assert.equal(place(10, [10, 20], 300), 0);
  assert.equal(place(20, [10, 20], 300), 300);
  assert.equal(place(5, [5, 5], 300), 150);
});

test("bars stand on the baseline, as high as their value, with a gap between them", () => {
  const rects = barRects([50, 0, 100], { width: 90, height: 100, max: 100 });
  assert.deepEqual(rects, [
    { x: 3, y: 50, width: 24, height: 50 },
    { x: 33, y: 100, width: 24, height: 0 },
    { x: 63, y: 0, width: 24, height: 100 },
  ]);
  const narrow = barRects([1, 1], { width: 20, height: 10, max: 1 });
  assert.deepEqual(narrow[0], { x: 1, y: 0, width: 8, height: 10 });
});

test("a tiny value still shows, and all zeros draw nothing", () => {
  const [tiny] = barRects([1, 100_000], { width: 90, height: 150, max: 100_000 });
  assert.equal(tiny?.height, 2);
  const zeros = barRects([0, 0], { width: 90, height: 150, max: 0 });
  assert.deepEqual(
    zeros.map((r) => [r.y, r.height]),
    [
      [150, 0],
      [150, 0],
    ],
  );
});

test("line points go where their own x says, not evenly apart, with high values at the top", () => {
  const area = { width: 100, height: 50, across: /** @type {const} */ ([0, 10]) };
  const points = [
    { x: 0, y: 100 },
    { x: 1, y: 150 },
    { x: 10, y: 200 },
  ];
  assert.deepEqual(linePoints(points, { ...area, up: [100, 200] }), [
    { x: 0, y: 50 },
    { x: 10, y: 25 },
    { x: 100, y: 0 },
  ]);
  const one = [{ x: 7, y: 100 }];
  assert.deepEqual(linePoints(one, { ...area, across: [7, 7], up: [0, 200] }), [{ x: 50, y: 25 }]);
});
