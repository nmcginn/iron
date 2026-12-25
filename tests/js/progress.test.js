import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addWeeks,
  allTimeRecords,
  describeSets,
  exerciseSeries,
  exercisesDone,
  HEAT_STEPS,
  lastYear,
  PROGRESS_WEEKS,
  progressSince,
  setsHeat,
  statsBehind,
  weeklySets,
  weeklyVolume,
  weekStart,
} from "../../web/js/core/progress.js";

const NEW_YORK = "America/New_York";
const TOKYO = "Asia/Tokyo";

/** @param {string} started_at @param {number} volume_lb @param {[string, number][]} [exercises] */
const point = (started_at, volume_lb, exercises = []) => ({
  started_at,
  volume_lb,
  exercises: exercises.map(([exercise_id, set_count]) => ({
    exercise_id,
    set_count,
    heaviest_lb: null,
    best_e1rm_lb: null,
    most_reps: null,
  })),
});

/** @param {string} iso @param {string} timeZone @returns {string} "Mon 00:30" */
const clock = (iso, timeZone) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(new Date(iso));

test("a week starts on Monday, and Sunday is its last day", () => {
  const timeZone = "UTC";
  assert.equal(weekStart("2026-12-21T00:00:00Z", { timeZone }), "2026-12-21");
  assert.equal(weekStart("2026-12-24T12:00:00Z", { timeZone }), "2026-12-21");
  assert.equal(weekStart("2026-12-27T23:59:59.999Z", { timeZone }), "2026-12-21");
  assert.equal(weekStart("2026-12-28T00:00:00Z", { timeZone }), "2026-12-28");
  assert.equal(weekStart(Date.UTC(2026, 11, 27, 23), { timeZone }), "2026-12-21");
});

test("a workout at 11 pm on a Sunday is in the next week in a time zone where it is Monday", () => {
  const sundayNight = "2026-12-21T04:00:00Z";
  assert.equal(clock(sundayNight, NEW_YORK), "Sun 23:00");
  assert.equal(clock(sundayNight, TOKYO), "Mon 13:00");
  assert.equal(weekStart(sundayNight, { timeZone: NEW_YORK }), "2026-12-14");
  assert.equal(weekStart(sundayNight, { timeZone: TOKYO }), "2026-12-21");
  const range = { weeks: 2, now: Date.parse("2026-12-24T12:00:00Z") };
  const points = [point(sundayNight, 500)];
  assert.deepEqual(weeklyVolume(points, { ...range, timeZone: NEW_YORK }), [
    { week: "2026-12-14", volume_lb: 500 },
    { week: "2026-12-21", volume_lb: 0 },
  ]);
  assert.deepEqual(weeklyVolume(points, { ...range, timeZone: TOKYO }), [
    { week: "2026-12-14", volume_lb: 0 },
    { week: "2026-12-21", volume_lb: 500 },
  ]);
});

test("without a time zone, the phone's own is used", () => {
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  for (let hour = 0; hour < 7 * 24; hour++) {
    const when = Date.UTC(2026, 11, 20, hour);
    assert.equal(weekStart(when), weekStart(when, { timeZone }));
  }
});

// In 2026 the clocks in New York go forward at 2 am on Sunday 8 March, a 23-hour day, and back at
// 2 am on Sunday 1 November, a 25-hour one.
for (const [what, sunday, lastMinute, monday] of /** @type {const} */ ([
  ["23", "2026-03-08", "2026-03-09T03:59:00Z", "2026-03-09T04:00:00Z"],
  ["25", "2026-11-01", "2026-11-02T04:59:00Z", "2026-11-02T05:00:00Z"],
])) {
  test(`a Sunday of ${what} hours belongs whole to its week, and Monday to the next`, () => {
    const timeZone = NEW_YORK;
    const thisWeek = addWeeks(weekStart(monday, { timeZone }), -1);
    assert.equal(clock(lastMinute, timeZone), "Sun 23:59");
    assert.equal(clock(monday, timeZone), "Mon 00:00");
    assert.equal(weekStart(lastMinute, { timeZone }), thisWeek);
    assert.equal(weekStart(monday, { timeZone }), monday.slice(0, 10));
    // Every half hour of that Sunday, and the Saturday before it.
    const from = Date.parse(monday) - Number(what) * 3_600_000 - 24 * 3_600_000;
    for (let ms = from; ms < Date.parse(monday); ms += 1_800_000) {
      assert.equal(weekStart(ms, { timeZone }), thisWeek, new Date(ms).toISOString());
    }
    // Seen from the week after, the weeks on both sides of the change are still seven days apart.
    const weeks = weeklyVolume([point(`${sunday}T20:00:00Z`, 70), point(monday, 30)], {
      weeks: 3,
      now: Date.parse(monday),
      timeZone,
    });
    assert.deepEqual(weeks, [
      { week: addWeeks(thisWeek, -1), volume_lb: 0 },
      { week: thisWeek, volume_lb: 70 },
      { week: monday.slice(0, 10), volume_lb: 30 },
    ]);
  });
}

test("the week of New Year is one week, with both years in it", () => {
  const timeZone = "UTC";
  const weeks = weeklyVolume(
    [
      point("2026-12-31T23:30:00Z", 100),
      point("2027-01-01T00:30:00Z", 20),
      point("2027-01-04T00:00:00Z", 3),
    ],
    { weeks: 3, now: Date.parse("2027-01-05T00:00:00Z"), timeZone },
  );
  assert.deepEqual(weeks, [
    { week: "2026-12-21", volume_lb: 0 },
    { week: "2026-12-28", volume_lb: 120 },
    { week: "2027-01-04", volume_lb: 3 },
  ]);
  assert.equal(weekStart("2028-02-29T12:00:00Z", { timeZone }), "2028-02-28");
});

test("every week is there, an empty one as 0, and nothing outside them is counted", () => {
  const weeks = weeklyVolume(
    [
      point("2026-10-04T23:59:59Z", 1000), // the Sunday before the first week
      point("2026-10-05T00:00:00Z", 10),
      point("2026-12-22T10:00:00Z", 0.1),
      point("2026-12-23T10:00:00Z", 0.2),
      point("2026-12-28T00:00:00Z", 1000), // from a phone whose clock was ahead
    ],
    { weeks: 12, now: Date.parse("2026-12-24T12:00:00Z"), timeZone: "UTC" },
  );
  assert.equal(weeks.length, 12);
  assert.deepEqual(weeks[0], { week: "2026-10-05", volume_lb: 10 });
  assert.deepEqual(weeks[11], { week: "2026-12-21", volume_lb: 0.3 }); // and not 0.30000000000000004
  assert.ok(weeks.slice(1, 11).every((w) => w.volume_lb === 0));
  assert.deepEqual(
    weeklyVolume([], { weeks: 1, now: Date.parse("2026-12-24T12:00:00Z"), timeZone: "UTC" }),
    [{ week: "2026-12-21", volume_lb: 0 }],
  );
});

test("the server is asked for all of the first week, wherever the phone is", () => {
  for (const timeZone of ["Pacific/Kiritimati", TOKYO, "UTC", NEW_YORK, "Pacific/Pago_Pago"]) {
    for (const now of ["2026-12-24T12:00:00Z", "2026-12-21T04:00:00Z", "2027-01-03T23:00:00Z"]) {
      const nowMs = Date.parse(now);
      const since = Date.parse(progressSince(nowMs, { timeZone }));
      const first = addWeeks(weekStart(nowMs, { timeZone }), 1 - PROGRESS_WEEKS);
      assert.ok(weekStart(since, { timeZone }) < first, `${timeZone} at ${now} misses some`);
      const extraDays = (Date.parse(first) - since) / 86_400_000;
      assert.ok(extraDays <= 1, `${timeZone} at ${now} asks for too much`);
    }
  }
  assert.equal(
    progressSince(Date.parse("2026-12-24T12:00:00Z"), { timeZone: "UTC" }),
    "2025-12-28T00:00:00.000Z",
  );
});

/** @type {Map<string, import("../../web/js/core/muscles.js").Worked>} */
const byId = new Map([
  ["0001", { primary: ["chest"], secondary: ["triceps", "front_delts"] }],
  ["0002", { primary: ["triceps"], secondary: [] }],
  ["0003", { primary: ["quads", "glutes"], secondary: ["hamstrings"] }],
]);
const WEEK = { week: "2026-12-21", timeZone: "UTC" };
/** @param {ReturnType<typeof point>[]} points */
const sets = (points) =>
  weeklySets(points, byId, WEEK).map(({ label, sets: n }) => /** @type {const} */ ([label, n]));

test("three sets add 3 to each main muscle and 1.5 to each of the others", () => {
  assert.deepEqual(sets([point("2026-12-22T10:00:00Z", 0, [["0003", 3]])]), [
    ["Glutes", 3],
    ["Quads", 3],
    ["Hamstrings", 1.5],
  ]);
});

test("a muscle that is main in one exercise and not in another gets the sum", () => {
  const points = [
    point("2026-12-22T10:00:00Z", 0, [
      ["0001", 3],
      ["0002", 2],
    ]),
    point("2026-12-27T10:00:00Z", 0, [["0001", 2]]),
  ];
  // Triceps: 2 as the main muscle, and half of 3 + 2.
  assert.deepEqual(sets(points), [
    ["Chest", 5],
    ["Triceps", 4.5],
    ["Front delts", 2.5],
  ]);
});

test("sets of one week only, by the phone's time zone", () => {
  const sundayNight = point("2026-12-21T04:00:00Z", 0, [["0002", 4]]);
  const inZone = (/** @type {string} */ timeZone, /** @type {string} */ week) =>
    weeklySets([sundayNight], byId, { week, timeZone }).map((m) => m.sets);
  assert.deepEqual(inZone(NEW_YORK, "2026-12-14"), [4]);
  assert.deepEqual(inZone(NEW_YORK, "2026-12-21"), []);
  assert.deepEqual(inZone(TOKYO, "2026-12-21"), [4]);
});

test("a deleted custom exercise adds to volume and to no muscle", () => {
  const points = [
    point("2026-12-22T10:00:00Z", 900, [
      ["c_0193d2c4-7a10-7000-8000-000000000001", 3],
      ["0002", 1],
    ]),
  ];
  assert.deepEqual(sets(points), [["Triceps", 1]]);
  const range = { weeks: 1, now: Date.parse("2026-12-24T12:00:00Z"), timeZone: "UTC" };
  assert.equal(weeklyVolume(points, range)[0]?.volume_lb, 900);
  assert.deepEqual(weeklySets(points, new Map(), WEEK), []);
});

/**
 * @param {string} started_at
 * @param {Record<string, [e1rm: number | null, heaviest: number | null, reps: number | null]>} done
 */
const session = (started_at, done) => ({
  started_at,
  volume_lb: 0,
  exercises: Object.entries(done).map(([exercise_id, [best_e1rm_lb, heaviest_lb, most_reps]]) => ({
    exercise_id,
    set_count: 1,
    heaviest_lb,
    best_e1rm_lb,
    most_reps,
  })),
});

/** @param {ReturnType<typeof session>[]} points @param {string} [id] */
const series = (points, id = "a") => {
  const s = exerciseSeries(points, id, { timeZone: "UTC" });
  return [s.measure, s.points.map((p) => p.value), s.leftOut];
};

test("one exercise shows its estimated 1RM, and leaves out a workout without one", () => {
  const points = [
    session("2026-12-01T10:00:00Z", { a: [120, 100, null], b: [999, 999, null] }),
    session("2026-12-03T10:00:00Z", { a: [null, 60, null] }), // 13 reps or more
    session("2026-12-05T10:00:00Z", { a: [null, null, 20] }), // bodyweight
    session("2026-12-07T10:00:00Z", { b: [50, 40, null] }), // not this exercise at all
    session("2026-12-09T10:00:00Z", { a: [130, 100, 15] }),
  ];
  assert.deepEqual(series(points), ["e1rm", [120, 130], 2]);
  // One in the whole year is enough to decide it.
  assert.deepEqual(series(points.slice(1)), ["e1rm", [130], 2]);
});

test("done only at 13 reps or more, it shows the heaviest weight", () => {
  const points = [
    session("2026-12-01T10:00:00Z", { a: [null, 40, null] }),
    session("2026-12-03T10:00:00Z", { a: [null, null, 30] }),
    session("2026-12-05T10:00:00Z", { a: [null, 45, 12] }),
  ];
  assert.deepEqual(series(points), ["heaviest", [40, 45], 1]);
});

test("a bodyweight exercise shows the most reps", () => {
  const points = [
    session("2026-12-01T10:00:00Z", { a: [null, null, 12] }),
    session("2026-12-03T10:00:00Z", { a: [null, null, 13] }),
  ];
  assert.deepEqual(series(points), ["reps", [12, 13], 0]);
});

test("one workout is one point, and an exercise never done has none", () => {
  const points = [session("2026-12-01T10:00:00Z", { a: [120, 100, null] })];
  assert.deepEqual(series(points), ["e1rm", [120], 0]);
  assert.deepEqual(series(points, "b")[1], []);
  assert.deepEqual(series([])[1], []);
});

test("points are days apart as they were, and two on one day are both there, in order", () => {
  const points = [
    session("2026-12-01T10:00:00Z", { a: [100, 90, null] }),
    session("2026-12-03T08:00:00Z", { a: [110, 90, null] }),
    session("2026-12-03T23:30:00Z", { a: [105, 90, null] }),
    session("2026-12-13T10:00:00Z", { a: [120, 90, null] }),
  ];
  const days = (/** @type {string} */ timeZone) => {
    const all = exerciseSeries(points, "a", { timeZone }).points;
    return all.map((p) => [p.day - (all[0]?.day ?? 0), p.value]);
  };
  assert.deepEqual(days("UTC"), [[0, 100], [2, 110], [2, 105], [12, 120]]); // biome-ignore format: ″
  // In Tokyo the late one is on the 4th.
  assert.deepEqual(days(TOKYO), [[0, 100], [2, 110], [3, 105], [12, 120]]); // biome-ignore format: ″
});

test("the year is 52 weeks with this one, without the day asked for before it", () => {
  const range = { now: Date.parse("2026-12-24T18:00:00Z"), timeZone: NEW_YORK };
  const points = ["2025-12-29T04:59:59Z", "2025-12-29T05:00:00Z", "2026-12-24T17:00:00Z"].map((t) =>
    point(t, 0),
  );
  assert.deepEqual(lastYear(points, range), points.slice(1));
});

test("exercises done are listed once each, by the last time, in the workout's own order", () => {
  const points = [
    session("2026-12-01T10:00:00Z", { a: [1, 1, null], b: [1, 1, null] }),
    session("2026-12-03T10:00:00Z", { c: [1, 1, null], a: [1, 1, null] }),
  ];
  assert.deepEqual(exercisesDone(points), [
    { exercise_id: "c", started_at: "2026-12-03T10:00:00Z" },
    { exercise_id: "a", started_at: "2026-12-03T10:00:00Z" },
    { exercise_id: "b", started_at: "2026-12-01T10:00:00Z" },
  ]);
  assert.deepEqual(exercisesDone([]), []);
});

const STATS = {
  exercises: {
    a: {
      last_done_at: "2026-12-01T10:00:00Z",
      best_e1rm_lb: { value: 150 },
      heaviest_lb: { value: 120 },
      best_volume_lb: { value: 3000 },
      most_reps: null,
    },
  },
};

test("records are the all-time ones, not the best of the year, and only the kinds there are", () => {
  const points = [session("2026-12-01T10:00:00Z", { a: [140, 110, null] })];
  assert.deepEqual(allTimeRecords(STATS, points, "a"), [
    { kind: "e1rm", value: 150 },
    { kind: "heaviest", value: 120 },
    { kind: "volume", value: 3000 },
  ]);
  assert.deepEqual(allTimeRecords(STATS, points, "b"), []);
});

test("a copy of the stats that is behind never shows a record lower than the chart does", () => {
  const points = [
    session("2026-12-01T10:00:00Z", { a: [140, 110, null] }),
    session("2026-12-03T10:00:00Z", { a: [160, 110, 20] }), // from another phone
  ];
  assert.deepEqual(allTimeRecords(STATS, points, "a"), [
    { kind: "e1rm", value: 160 },
    { kind: "heaviest", value: 120 },
    { kind: "volume", value: 3000 },
    { kind: "reps", value: 20 },
  ]);
});

test("without stats there are no all-time records to show, whatever the year has", () => {
  const points = [session("2026-12-01T10:00:00Z", { a: [140, 110, null] })];
  assert.equal(allTimeRecords(null, points, "a"), null);
});

test("stats are behind when missing, or older than the last workout with the exercise", () => {
  const done = session("2026-12-01T10:00:00Z", { a: [140, 110, null] });
  const later = session("2026-12-01T10:00:00.5Z", { a: [140, 110, null], b: [1, 1, null] });
  assert.equal(statsBehind(null, [], "a"), true);
  assert.equal(statsBehind(STATS, [], "a"), false);
  assert.equal(statsBehind(STATS, [done], "a"), false);
  assert.equal(statsBehind(STATS, [done, later], "a"), true);
  assert.equal(statsBehind(STATS, [done, later], "b"), true); // never heard of it
  assert.equal(statsBehind(STATS, [done, later], "c"), false);
});

test("an id that is also the name of something in JavaScript is just an unknown exercise", () => {
  for (const id of ["constructor", "__proto__"]) {
    assert.deepEqual(allTimeRecords(STATS, [], id), []);
    assert.deepEqual(series([], id)[1], []);
  }
});

/** @param {[region: import("../../web/js/core/regions.js").Region, sets: number][]} all */
const weekly = (all) => all.map(([region, n]) => ({ region, label: region, sets: n }));

test("a muscle's colour is its share of the week's most, in quarters", () => {
  const heat = setsHeat(
    weekly([
      ["chest", 10],
      ["triceps", 7.5],
      ["abs", 5.5],
      ["traps", 2.5],
      ["calves", 0.5],
    ]),
  );
  assert.deepEqual([...heat], [["chest", 4], ["triceps", 3], ["abs", 3], ["traps", 1], ["calves", 1]]); // biome-ignore format: short
  assert.equal(HEAT_STEPS, 4);
});

test("a week of half a set still lights its muscle, and an empty week lights nothing", () => {
  assert.deepEqual([...setsHeat(weekly([["abs", 0.5]]))], [["abs", HEAT_STEPS]]);
  assert.equal(setsHeat([]).size, 0);
});

test("the map's words name every muscle that ties for the most, or say there were none", () => {
  const words = "A stronger shade means more sets.";
  assert.equal(describeSets(weekly([["chest", 5], ["abs", 5], ["traps", 1]])), `Most sets: chest, abs. ${words}`); // biome-ignore format: short
  assert.equal(describeSets([]), "No sets to count in this week.");
});
