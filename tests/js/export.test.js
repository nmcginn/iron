import assert from "node:assert/strict";
import { test } from "node:test";
import {
  exportErrorText,
  exportFileName,
  mergeWaiting,
  toCsv,
  toJson,
} from "../../web/js/core/export.js";
import { parseCsv } from "./parse-csv.js";

/** @typedef {import("../../web/js/core/export.js").ExportData} ExportData */
/** @typedef {import("../../web/js/core/workout.js").Workout} Workout */

const SQUAT = {
  id: "c_1",
  name: 'Belt "Titan" squat, heavy',
  equipment: "cable",
  primary: /** @type {any[]} */ (["quads"]),
  secondary: [],
};
const PUSH_DAY = { id: "r1", name: "Push day", exercise_ids: ["0662"] };
const BY_ID = new Map([
  ["0178", { name: "Cable Lateral Raise", equipment: "cable" }],
  ["0662", { name: "Push-Up", equipment: "bodyweight" }],
]);
const NOTHING = { pending: [], customExercises: null, routines: null };

/** @param {string} id @param {Partial<Workout>} [other] @returns {Workout} */
const workout = (id, other) => ({
  id,
  started_at: "2026-12-18T17:00:00Z",
  ended_at: "2026-12-18T18:00:00Z",
  notes: "",
  exercises: [{ exercise_id: "0178", sets: [{ weight_lb: 22, reps: 12 }] }],
  ...other,
});
/** @param {Partial<ExportData>} [some] @returns {ExportData} */
const data = (some) => ({ workouts: [], custom_exercises: [], routines: [], ...some });

const HEADER =
  "workout_id,started_at,ended_at,exercise_id,exercise,equipment,set,weight_lb,reps,notes";

test("the CSV has one row per set, in order, with the notes on every row", () => {
  const exercises = [
    {
      exercise_id: "0178",
      sets: [
        { weight_lb: 102.3, reps: 12 },
        { weight_lb: 100, reps: 1 },
      ],
    },
    { exercise_id: "0662", sets: [{ weight_lb: 0, reps: 13 }] },
  ];
  const csv = toCsv(
    data({ workouts: [workout("w1", { notes: "felt strong", exercises })] }),
    BY_ID,
  );
  const w = "w1,2026-12-18T17:00:00Z,2026-12-18T18:00:00Z";
  assert.equal(
    csv,
    [
      `\uFEFF${HEADER}`,
      `${w},0178,Cable Lateral Raise,cable,1,102.3,12,felt strong`,
      `${w},0178,Cable Lateral Raise,cable,2,100,1,felt strong`,
      `${w},0662,Push-Up,bodyweight,1,0,13,felt strong`,
      "",
    ].join("\r\n"),
  );
});

test("notes and names with commas, quotes, line breaks and formula signs survive a CSV round trip", () => {
  const notes = [
    'felt "strong", then not',
    "one\ntwo\r\nthree\n",
    '"',
    '""\n,,\r',
    "",
    "  spaces  ",
    "didn’t 重い 💪",
    "=1+1",
    "- shoulder sore",
    "+5 next time",
    "@home",
  ];
  const exercises = [{ exercise_id: "c_1", sets: [{ weight_lb: 5, reps: 5 }] }];
  const workouts = notes.map((n, i) => workout(`w${i}`, { notes: n, exercises }));
  const [header, ...rows] = parseCsv(toCsv(data({ workouts, custom_exercises: [SQUAT] }), BY_ID));
  assert.equal(header?.join(","), HEADER);
  assert.deepEqual(
    rows.map((r) => r[9]),
    notes,
  );
  assert.ok(rows.every((r) => r.length === 10 && r[4] === SQUAT.name && r[5] === "cable"));
});

test("a deleted custom exercise keeps its sets in the CSV", () => {
  const exercises = [{ exercise_id: "c_gone", sets: [{ weight_lb: 45, reps: 8 }] }];
  const [, row] = parseCsv(toCsv(data({ workouts: [workout("w1", { exercises })] }), BY_ID));
  assert.deepEqual(row?.slice(3, 9), ["c_gone", "Deleted exercise", "", "1", "45", "8"]);
});

test("an exercise renamed on another phone has the server's name in the CSV", () => {
  const exercises = [{ exercise_id: "c_1", sets: [{ weight_lb: 45, reps: 8 }] }];
  const stale = new Map([["c_1", { name: "Old name", equipment: "band" }]]);
  const all = data({ workouts: [workout("w1", { exercises })], custom_exercises: [SQUAT] });
  const [, row] = parseCsv(toCsv(all, stale));
  assert.deepEqual(row?.slice(4, 6), [SQUAT.name, "cable"]);
});

test("an empty account gives a header row and valid JSON", () => {
  const nothing = mergeWaiting(data(), NOTHING);
  assert.equal(toCsv(nothing, BY_ID), `\uFEFF${HEADER}\r\n`);
  assert.deepEqual(JSON.parse(toJson(nothing, { exportedAt: "2026-12-24T17:00:00.000Z" })), {
    version: 1,
    exported_at: "2026-12-24T17:00:00.000Z",
    workouts: [],
    custom_exercises: [],
    routines: [],
  });
});

test("the JSON holds everything exactly as the server sends it", () => {
  const all = data({
    workouts: [workout("w1", { notes: 'a "b",\nc' })],
    custom_exercises: [SQUAT],
    routines: [PUSH_DAY],
  });
  const file = JSON.parse(toJson(mergeWaiting(all, NOTHING), { exportedAt: "now" }));
  assert.deepEqual(file, { version: 1, exported_at: "now", ...all });
});

test("a queued edit replaces the server's copy, and new or refused workouts are added", () => {
  const edited = workout("w1", { notes: "edited" });
  const made = workout("w3", { started_at: "2026-12-20T17:00:00Z" });
  // Back-dated, so it isn't enough to put the queue at the end.
  const refused = workout("w9", { started_at: "2026-12-01T17:00:00Z" });
  const pending = [
    { id: "w1", workout: edited },
    { id: "w3", workout: made },
    { id: "w9", workout: refused, failed: { status: 400, message: "no" } },
  ];
  const reply = data({
    workouts: [workout("w2", { started_at: "2026-12-19T17:00:00Z" }), workout("w1")],
  });
  const before = structuredClone(reply);
  const merged = mergeWaiting(reply, { ...NOTHING, pending });
  assert.deepEqual(merged.workouts, [refused, edited, reply.workouts[0], made]);
  assert.deepEqual(reply, before, "the input is left alone");
});

test("workouts are oldest first by time and not by text, and by id when they tie", () => {
  const workouts = [
    workout("c", { started_at: "2026-12-18T17:00:00.5Z" }),
    workout("b"),
    workout("a"),
  ];
  const ids = mergeWaiting(data({ workouts }), NOTHING).workouts.map((w) => w.id);
  assert.deepEqual(ids, ["a", "b", "c"]);
});

test("exercises and routines the server hasn't heard of are in, and ones deleted elsewhere are not", () => {
  const renamed = { ...SQUAT, name: "Belt squat" };
  const made = { ...SQUAT, id: "c_2" };
  const deletedElsewhere = { ...SQUAT, id: "c_3" };
  const fromElsewhere = { ...SQUAT, id: "c_4" };
  const legs = { ...PUSH_DAY, id: "r2", name: "Leg day" };
  const merged = mergeWaiting(
    data({ custom_exercises: [SQUAT, fromElsewhere], routines: [PUSH_DAY] }),
    {
      pending: [],
      customExercises: {
        custom_exercises: [renamed, made, deletedElsewhere],
        unsaved_exercise_ids: ["c_1", "c_2"],
      },
      routines: { routines: [legs], unsaved_routine_ids: ["r2"] },
    },
  );
  assert.deepEqual(merged.custom_exercises, [fromElsewhere, renamed, made]);
  assert.deepEqual(merged.routines, [PUSH_DAY, legs]);
});

test("the file is named after the day it is on the phone, not in London", () => {
  const evening = Date.UTC(2026, 11, 25, 1, 0);
  const timeZone = "America/Los_Angeles";
  assert.equal(exportFileName(evening, "csv", { timeZone }), "tetsu-2026-12-24.csv");
  assert.equal(exportFileName(evening, "json", { timeZone: "UTC" }), "tetsu-2026-12-25.json");
});

test("a failed export says what to do, and never promises a retry nobody will make", () => {
  assert.match(exportErrorText({ kind: "offline" }), /offline.*when you have a signal/);
  assert.match(exportErrorText({ kind: "auth" }), /Sign in, then try again/);
  for (const kind of ["server", "invalid"]) {
    assert.match(exportErrorText({ kind }), /The server had a problem. Try again in a moment/);
  }
});
