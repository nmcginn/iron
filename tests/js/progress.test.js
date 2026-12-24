import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addWeeks,
  PROGRESS_WEEKS,
  progressSince,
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
