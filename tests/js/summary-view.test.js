import assert from "node:assert/strict";
import { test } from "node:test";
import {
  countUpValue,
  isSummaryView,
  summaryViewModel as viewIn,
} from "../../web/js/core/summary-view.js";

/** Most of these tests are about the words, in pounds.
 * @param {any} s @param {Map<string, {name: string}>} byId @param {{voice?: import("../../web/js/core/summary-view.js").Voice}} [options] */
const summaryViewModel = (s, byId, options) => viewIn(s, byId, { unit: "lb", ...options });

const catalog = new Map([
  ["0007", { name: "Cable Row" }],
  ["0042", { name: "Push-Up" }],
]);

/** @param {Record<string, any>} [over] a Summary as the server sends it */
function summary(over = {}) {
  return {
    workout_id: "w1",
    duration_s: 3720,
    set_count: 14,
    rep_count: 140,
    volume_lb: 12340,
    previous_best_volume_lb: 15000,
    is_volume_record: false,
    records: [],
    firsts: [],
    per_exercise: [{ exercise_id: "0007", volume_lb: 900, top_set: { weight_lb: 30, reps: 10 } }],
    ...over,
  };
}

test("the first workout ever has no comparison and lists everything under firsts", () => {
  const view = summaryViewModel(
    summary({
      previous_best_volume_lb: null,
      firsts: ["0007", "0042"],
      volume_lb: 900,
      per_exercise: [
        { exercise_id: "0007", volume_lb: 900, top_set: { weight_lb: 30, reps: 10 } },
        { exercise_id: "0042", volume_lb: 0, top_set: { weight_lb: 0, reps: 12 } },
      ],
    }),
    catalog,
  );
  assert.equal(view.headline, "Workout saved");
  assert.equal(view.isRecord, false);
  assert.match(view.comparison, /^Nothing to compare against yet/);
  assert.deepEqual(view.firsts, ["Cable Row", "Push-Up"]);
  assert.deepEqual(view.records, []);
});

test("a volume record says so and names the previous best", () => {
  const view = summaryViewModel(
    summary({ is_volume_record: true, previous_best_volume_lb: 11200 }),
    catalog,
  );
  assert.equal(view.headline, "New volume record!");
  assert.equal(view.isRecord, true);
  assert.equal(view.comparison, "Previous best 11,200 lb");
  assert.equal(view.volumeLb, 12340);
});

test("not a record: the percentage of your best, rounded down", () => {
  // 12,340 / 15,000 = 82.27%
  assert.equal(summaryViewModel(summary(), catalog).comparison, "82% of your best (15,000 lb)");
  // 14,940 / 15,000 = 99.6%: must not read as 100%.
  assert.equal(
    summaryViewModel(summary({ volume_lb: 14940 }), catalog).comparison,
    "99% of your best (15,000 lb)",
  );
  assert.equal(
    summaryViewModel(summary({ volume_lb: 0 }), catalog).comparison,
    "0% of your best (15,000 lb)",
  );
});

test("equalling your best is a tie, not a record and not 100%", () => {
  const view = summaryViewModel(summary({ volume_lb: 15000 }), catalog);
  assert.equal(view.headline, "Workout saved");
  assert.equal(view.comparison, "Matched your best (15,000 lb)");
});

test("a visitor reads about someone else's workout: every comparison says their, never your", () => {
  /** @param {Record<string, any>} over */
  const seen = (over) => {
    const v = summaryViewModel(summary(over), catalog, { voice: "visitor" });
    return [v.headline, v.comparison];
  };
  assert.deepEqual(seen({ is_volume_record: true, previous_best_volume_lb: 11200 }), [
    "New volume record!",
    "Previous best 11,200 lb",
  ]);
  assert.deepEqual(seen({ volume_lb: 15000 }), [
    "Workout complete",
    "Matched their best (15,000 lb)",
  ]);
  // 14,940 / 15,000 = 99.6%: must not read as 100%.
  assert.deepEqual(seen({ volume_lb: 14940 }), [
    "Workout complete",
    "99% of their best (15,000 lb)",
  ]);
  assert.deepEqual(seen({ previous_best_volume_lb: null }), [
    "Workout complete",
    "Nothing to compare against yet.",
  ]);
});

test("only the words differ for a visitor: the numbers, records and map are the owner's", () => {
  const s = summary({
    firsts: ["0042"],
    records: [{ exercise_id: "0007", kind: "heaviest", value: 120, previous: 110 }],
  });
  const strip = (/** @type {any} */ v) => ({ ...v, headline: "", comparison: "" });
  assert.deepEqual(
    strip(summaryViewModel(s, catalog, { voice: "visitor" })),
    strip(summaryViewModel(s, catalog)),
  );
});

test("all four record kinds are worded for a lifter", () => {
  const view = summaryViewModel(
    summary({
      records: [
        { exercise_id: "0007", kind: "heaviest", value: 120, previous: 110 },
        { exercise_id: "0007", kind: "e1rm", value: 160, previous: 146.7 },
        { exercise_id: "0007", kind: "volume", value: 3000, previous: 2800 },
        { exercise_id: "0042", kind: "reps", value: 25, previous: 20 },
      ],
    }),
    catalog,
  );
  assert.deepEqual(view.records, [
    { label: "Cable Row", detail: "Heaviest 120 lb (prev 110 lb)" },
    { label: "Cable Row", detail: "Est. 1RM 160 lb (prev 146.7 lb)" },
    { label: "Cable Row", detail: "Volume 3,000 lb (prev 2,800 lb)" },
    { label: "Push-Up", detail: "Most reps 25 (prev 20)" },
  ]);
});

test("a summary with no records, no firsts and ties produces nothing to celebrate", () => {
  // A tie yields no RecordHit server-side, so the view has no records and no firsts.
  const view = summaryViewModel(summary({ records: [], firsts: [] }), catalog);
  assert.deepEqual(view.records, []);
  assert.deepEqual(view.firsts, []);
});

test("an exercise missing from the catalog is called Unknown exercise", () => {
  const view = summaryViewModel(
    summary({
      firsts: ["9999"],
      records: [{ exercise_id: "9999", kind: "heaviest", value: 5, previous: 4 }],
      per_exercise: [{ exercise_id: "9999", volume_lb: 50, top_set: { weight_lb: 5, reps: 10 } }],
    }),
    catalog,
  );
  assert.deepEqual(view.firsts, ["Unknown exercise"]);
  assert.equal(view.records[0]?.label, "Unknown exercise");
  assert.equal(view.perExercise[0]?.name, "Unknown exercise");
});

test("exercise ids keep the workout's order, including one the catalog doesn't know", () => {
  const top_set = { weight_lb: 5, reps: 10 };
  const view = summaryViewModel(
    summary({
      per_exercise: ["0042", "9999", "0007"].map((exercise_id) => ({
        exercise_id,
        volume_lb: 50,
        top_set,
      })),
    }),
    catalog,
  );
  assert.deepEqual(view.exerciseIds, ["0042", "9999", "0007"]);
});

test("totals and per-exercise lines read naturally, including bodyweight sets", () => {
  const view = summaryViewModel(
    summary({
      set_count: 1,
      rep_count: 1,
      duration_s: 45,
      per_exercise: [
        { exercise_id: "0007", volume_lb: 1025, top_set: { weight_lb: 102.25, reps: 10 } },
        { exercise_id: "0042", volume_lb: 0, top_set: { weight_lb: 0, reps: 12 } },
        { exercise_id: "0042", volume_lb: 0, top_set: { weight_lb: 0, reps: 1 } },
      ],
    }),
    catalog,
  );
  assert.deepEqual(view.totals, { duration: "45s", sets: "1 set", reps: "1 rep" });
  assert.deepEqual(
    view.perExercise.map((e) => [e.name, e.volume, e.topSet]),
    [
      // 102.25 shows as 102.3 (the display rounds to a tenth, PLAN § Units).
      ["Cable Row", "1,025 lb", "102.3 lb × 10"],
      ["Push-Up", "0 lb", "12 reps"],
      ["Push-Up", "0 lb", "1 rep"],
    ],
  );
});

test("the fun line comes from the volume, and is null for a tiny one", () => {
  // 12,340 / 2,900 = 4.25: the elephant (13,000) is too heavy, the compact car is the largest that fits.
  assert.equal(summaryViewModel(summary(), catalog).fun, "about 4 compact cars");
  assert.equal(summaryViewModel(summary({ volume_lb: 10 }), catalog).fun, null);
});

test("the view model survives JSON, so it can be cached as it is", () => {
  const view = summaryViewModel(summary({ is_volume_record: true }), catalog);
  assert.deepEqual(JSON.parse(JSON.stringify(view)), view);
  assert.equal(isSummaryView(JSON.parse(JSON.stringify(view))), true);
  assert.equal(isSummaryView({ headline: "x" }), false);
  assert.equal(isSummaryView({ ...view, exerciseIds: undefined }), false, "no ids, no map");
  assert.equal(isSummaryView(null), false);
});

test("the count-up starts at 0, eases, and lands exactly on the volume", () => {
  assert.equal(countUpValue(12340, 0, 900), 0);
  assert.equal(countUpValue(12340, -5, 900), 0);
  const mid = countUpValue(12340, 450, 900);
  assert.ok(mid > 12340 / 2 && mid < 12340, `eased out: ${mid}`);
  assert.equal(countUpValue(12340, 900, 900), 12340);
  assert.equal(countUpValue(12340, 5000, 900), 12340);
  assert.equal(countUpValue(12340, 100, 0), 12340, "no duration means no animation");
});

test("an exercise its owner deleted is called Deleted exercise, everywhere on the summary", () => {
  const id = "c_0193d2c4-7a10-7000-8000-000000000001";
  const view = summaryViewModel(
    {
      workout_id: "w",
      duration_s: 60,
      set_count: 1,
      rep_count: 10,
      volume_lb: 100,
      previous_best_volume_lb: null,
      is_volume_record: false,
      records: [{ exercise_id: id, kind: "heaviest", value: 10, previous: 5 }],
      firsts: [id],
      per_exercise: [{ exercise_id: id, volume_lb: 100, top_set: { weight_lb: 10, reps: 10 } }],
    },
    new Map(),
  );
  assert.deepEqual(view.firsts, ["Deleted exercise"]);
  assert.equal(view.records[0]?.label, "Deleted exercise");
  assert.equal(view.perExercise[0]?.name, "Deleted exercise");
});

test("in kilograms: 100 kg x 10, then 102.5 kg x 10, worked by hand", () => {
  // Stored as 220.5 lb and 226 lb. The server's sums: 220.5 x 10 = 2,205 and 226 x 10 = 2,260;
  // Epley 220.5 x 4/3 = 294 and 226 x 4/3 = 301.3.
  const s = summary({
    set_count: 1,
    rep_count: 10,
    volume_lb: 2260,
    previous_best_volume_lb: 2205,
    is_volume_record: true,
    records: [
      { exercise_id: "0007", kind: "heaviest", value: 226, previous: 220.5 },
      { exercise_id: "0007", kind: "e1rm", value: 301.3, previous: 294 },
      { exercise_id: "0007", kind: "volume", value: 2260, previous: 2205 },
      { exercise_id: "0042", kind: "reps", value: 13, previous: 12 },
    ],
    per_exercise: [
      { exercise_id: "0007", volume_lb: 2260, top_set: { weight_lb: 226, reps: 10 } },
      { exercise_id: "0042", volume_lb: 0, top_set: { weight_lb: 0, reps: 13 } },
    ],
  });
  const view = viewIn(s, catalog, { unit: "kg" });
  assert.equal(view.comparison, "Previous best 1,000 kg"); // 2,205 / 2.20462262 = 1,000.2
  assert.deepEqual(
    view.records.map((r) => r.detail),
    [
      "Heaviest 102.5 kg (prev 100 kg)",
      "Est. 1RM 136.7 kg (prev 133.4 kg)",
      "Volume 1,025 kg (prev 1,000 kg)",
      "Most reps 13 (prev 12)",
    ],
  );
  assert.deepEqual(
    view.perExercise.map((e) => [e.volume, e.topSet]),
    [
      ["1,025 kg", "102.5 kg × 10"],
      ["0 kg", "13 reps"],
    ],
  );
  // The number that counts up stays in pounds until it is drawn, and so does the fun fact.
  assert.equal(view.volumeLb, 2260);
  assert.equal(view.fun, "about 2 polar bears");
});

test("the unit changes no verdict: percentages, ties and records come from the pounds", () => {
  // 2,204 and 2,205 lb both read 1,000 kg, and still aren't a tie.
  const s = summary({ volume_lb: 2204, previous_best_volume_lb: 2205 });
  assert.equal(viewIn(s, catalog, { unit: "kg" }).comparison, "99% of your best (1,000 kg)");
  const tie = summary({ volume_lb: 2205, previous_best_volume_lb: 2205 });
  assert.equal(viewIn(tie, catalog, { unit: "kg" }).comparison, "Matched your best (1,000 kg)");
});
