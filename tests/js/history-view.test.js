import assert from "node:assert/strict";
import { test } from "node:test";
import {
  historyErrorText,
  historyRowView,
  notesPreview,
  workoutDetailView,
} from "../../web/js/core/history-view.js";

const US = { locale: "en-US", timeZone: "UTC" };
const GB = { locale: "en-GB", timeZone: "UTC" };

const item = {
  id: "w1",
  started_at: "2026-12-18T17:00:00Z",
  ended_at: "2026-12-18T18:02:00Z",
  exercise_ids: ["0007", "0033"],
  set_count: 5,
  volume_lb: 12340,
  notes: "felt strong",
};
const catalog = new Map([
  ["0007", { name: "Cable Lateral Raise" }],
  ["0033", { name: "Push-Up" }],
]);
const workout = {
  id: "w1",
  started_at: "2026-12-18T17:00:00Z",
  ended_at: "2026-12-18T18:02:00Z",
  notes: "felt strong",
  exercises: [
    {
      exercise_id: "0007",
      sets: [
        { weight_lb: 102.3, reps: 12 },
        { weight_lb: 100, reps: 1 },
      ],
    },
    { exercise_id: "0033", sets: [{ weight_lb: 0, reps: 13 }] },
    { exercise_id: "9999", sets: [{ weight_lb: 0, reps: 1 }] },
  ],
};
/** @type {import("../../web/js/core/summary-view.js").Summary} */
const summary = {
  workout_id: "w1",
  duration_s: 3720,
  set_count: 4,
  rep_count: 27,
  volume_lb: 1327.6,
  previous_best_volume_lb: 1000,
  is_volume_record: true,
  records: [
    { exercise_id: "0007", kind: "heaviest", value: 102.3, previous: 100 },
    { exercise_id: "0007", kind: "volume", value: 1327.6, previous: 1000 },
  ],
  firsts: ["0033"],
  per_exercise: [],
};

test("a history row shows the date, duration, exercise count, volume and notes", () => {
  assert.deepEqual(historyRowView(item, "lb", US), {
    id: "w1",
    date: "Fri, Dec 18, 2026",
    volume: "12,340 lb",
    meta: "1h 02m · 2 exercises",
    notes: "felt strong",
  });
});

test("one exercise is singular and a bodyweight-only workout reads 0 lb", () => {
  const row = historyRowView(
    { ...item, exercise_ids: ["0033"], volume_lb: 0, notes: "" },
    "lb",
    US,
  );
  assert.equal(row.meta, "1h 02m · 1 exercise");
  assert.equal(row.volume, "0 lb");
  assert.equal(row.notes, "");
});

test("dates follow the locale and the time zone they are given", () => {
  assert.match(historyRowView(item, "lb", GB).date, /^Fri,? 18 Dec 2026$/);
  // 17:00 UTC on the 18th is already the 19th in Tokyo.
  assert.equal(
    historyRowView(item, "lb", { locale: "en-US", timeZone: "Asia/Tokyo" }).date,
    "Sat, Dec 19, 2026",
  );
});

test("the notes preview is the first 40 characters, and only longer notes get an ellipsis", () => {
  assert.equal(notesPreview("x".repeat(40)), "x".repeat(40));
  assert.equal(notesPreview("x".repeat(41)), `${"x".repeat(40)}…`);
  assert.equal(notesPreview("  two\n\nlines "), "two lines");
  // Counted in characters, so an emoji is never cut in half.
  assert.equal(notesPreview("💪".repeat(41)), `${"💪".repeat(40)}…`);
});

test("the detail shows each set, the times, and the stored records as badges", () => {
  const v = workoutDetailView(workout, summary, catalog, "lb", GB);
  assert.equal(v.time, "17:00 – 18:02");
  assert.equal(v.duration, "1h 02m");
  assert.equal(v.sets, "4 sets");
  assert.equal(v.volume, "1,327.6 lb");
  assert.equal(v.isRecord, true);
  assert.deepEqual(v.exercises, [
    {
      id: "0007",
      name: "Cable Lateral Raise",
      sets: ["102.3 lb × 12", "100 lb × 1"],
      badges: ["Heaviest 102.3 lb (prev 100 lb)", "Volume 1,327.6 lb (prev 1,000 lb)"],
    },
    { id: "0033", name: "Push-Up", sets: ["13 reps"], badges: ["First time"] },
    { id: "9999", name: "Unknown exercise", sets: ["1 rep"], badges: [] },
  ]);
});

test("in kilograms, every weight and volume on the history screens is converted", () => {
  assert.equal(historyRowView(item, "kg", US).volume, "5,597 kg");
  const v = workoutDetailView(workout, summary, catalog, "kg", GB);
  assert.equal(v.volume, "602 kg"); // 1,327.6 lb is 602.19
  assert.deepEqual(v.exercises[0], {
    id: "0007",
    name: "Cable Lateral Raise",
    sets: ["46.4 kg × 12", "45.4 kg × 1"],
    badges: ["Heaviest 46.4 kg (prev 45.4 kg)", "Volume 602 kg (prev 454 kg)"],
  });
  assert.deepEqual(v.exercises[1]?.sets, ["13 reps"]);
  assert.equal(workoutDetailView(workout, null, catalog, "kg", US).volume, null);
});

test("an edit still waiting to save shows its sets but claims no volume or records", () => {
  const v = workoutDetailView(workout, null, catalog, "lb", US);
  assert.equal(v.volume, null);
  assert.equal(v.isRecord, false);
  assert.equal(v.sets, "4 sets");
  assert.ok(v.exercises.every((e) => e.badges.length === 0));
});

test("a failed request says what failed and what to do, and never promises a sync", () => {
  const offline = { kind: "offline", status: null, message: "will sync automatically" };
  assert.equal(
    historyErrorText("load", offline),
    "Couldn't load this. You're offline. Try again when you're connected.",
  );
  assert.match(historyErrorText("delete", offline), /^Couldn't delete it\. You're offline\./);
  assert.match(historyErrorText("load", { kind: "auth", status: 401, message: "" }), /Sign in/);
  assert.match(historyErrorText("delete", { kind: "server", status: 500, message: "" }), /server/);
  const gone = "That workout wasn't found. It may have been deleted.";
  assert.equal(historyErrorText("load", { kind: "invalid", status: 404, message: gone }), gone);
  const busy = "The server is busy saving other changes.";
  assert.equal(historyErrorText("delete", { kind: "invalid", status: 409, message: busy }), busy);
});
