import assert from "node:assert/strict";
import { test } from "node:test";
import { describeLoad, muscleLoad } from "../../web/js/core/muscles.js";
import { REGION_IDS } from "../../web/js/core/regions.js";
import { BODY } from "../../web/js/ui/body-data.js";

/** @typedef {import("../../web/js/core/regions.js").Region} Region */

/** @param {Region[]} primary @param {Region[]} [secondary] */
const ex = (primary, secondary = []) => ({ primary, secondary });

const BY_ID = new Map([
  ["bench", ex(["chest"], ["triceps", "front_delts"])],
  ["row", ex(["upper_back"], ["biceps", "rear_delts"])],
  ["pushdown", ex(["triceps"])],
  ["custom", ex(["quads"], ["glutes"])],
]);

test("an empty workout lights nothing", () => {
  assert.equal(muscleLoad([], BY_ID).size, 0);
});

test("primary regions and secondary regions are told apart", () => {
  const load = muscleLoad(["bench"], BY_ID);
  assert.equal(load.get("chest"), "primary");
  assert.equal(load.get("triceps"), "secondary");
  assert.equal(load.get("front_delts"), "secondary");
  assert.equal(load.has("quads"), false);
});

test("primary beats secondary whichever exercise comes first", () => {
  // Triceps is secondary for the bench and primary for the pushdown.
  assert.equal(muscleLoad(["bench", "pushdown"], BY_ID).get("triceps"), "primary");
  assert.equal(muscleLoad(["pushdown", "bench"], BY_ID).get("triceps"), "primary");
});

test("a region from two exercises is one entry, and the load is the union", () => {
  const load = muscleLoad(["bench", "row"], BY_ID);
  assert.equal(load.get("chest"), "primary");
  assert.equal(load.get("upper_back"), "primary");
  // chest, front_delts, triceps (bench) + upper_back, rear_delts, biceps (row).
  assert.equal(load.size, 6);
});

test("an id that is not in the catalog is ignored", () => {
  const load = muscleLoad(["gone", "bench"], BY_ID);
  assert.deepEqual([...load.keys()].sort(), ["chest", "front_delts", "triceps"]);
});

test("a custom exercise present in the catalog map is used like any other", () => {
  const load = muscleLoad(["custom"], BY_ID);
  assert.equal(load.get("quads"), "primary");
  assert.equal(load.get("glutes"), "secondary");
});

test("the same exercise twice changes nothing", () => {
  assert.deepEqual(muscleLoad(["bench", "bench"], BY_ID), muscleLoad(["bench"], BY_ID));
});

test("describeLoad lists regions in body order, whatever order they were added", () => {
  assert.equal(
    describeLoad(muscleLoad(["row", "bench"], BY_ID)),
    "Working: Chest, Upper back. Also: Front delts, Rear delts, Biceps, Triceps.",
  );
  assert.equal(describeLoad(new Map()), "No muscles selected yet.");
  assert.equal(describeLoad(muscleLoad(["pushdown"], BY_ID)), "Working: Triceps.");
});

test("describeLoad says Worked for a finished workout, in both halves of the sentence", () => {
  assert.equal(
    describeLoad(muscleLoad(["bench"], BY_ID), "Worked"),
    "Worked: Chest. Also: Front delts, Triceps.",
  );
  assert.equal(describeLoad(muscleLoad(["bench"], BY_ID), "Working").split(":")[0], "Working");
});

test("every region has a polygon in some view, and body-data names no unknown region", () => {
  const drawn = new Set([...Object.keys(BODY.front), ...Object.keys(BODY.back)]);
  for (const id of REGION_IDS) assert.ok(drawn.has(id), `${id} has no polygon`);
  for (const key of drawn)
    assert.ok(REGION_IDS.includes(/** @type {any} */ (key)), `${key} is not a region`);
  for (const view of [BODY.front, BODY.back]) {
    for (const polygons of Object.values(view)) assert.ok(polygons.length > 0);
  }
});

test("every polygon is a list of x y pairs inside, or just past, the 1000 x 2000 viewBox", () => {
  const all = [
    ...Object.values(BODY.front).flat(),
    ...Object.values(BODY.back).flat(),
    ...BODY.base.front,
    ...BODY.base.back,
  ];
  for (const points of all) {
    const numbers = points.split(" ").map(Number);
    assert.ok(numbers.length >= 6 && numbers.length % 2 === 0, `bad polygon: ${points}`);
    assert.ok(
      numbers.every((n) => Number.isFinite(n) && n >= 0 && n <= 2300),
      points,
    );
  }
});
