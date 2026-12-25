// Weeks and totals for the Progress screen (PLAN § Progress). The numbers in each point come from
// the server, which works them out as it does records. This file only adds them up by week, which
// the server can't do because it doesn't know the phone's time zone.
//
// Most of it is about weeks. The end of the file is one exercise over the year.
//
// A week is named by the date of its Monday, "2026-12-21". Counting in dates, not in hours, is what
// keeps weeks right when the clocks change.

import { REGIONS } from "./regions.js";

/**
 * @typedef {import("./regions.js").Region} Region
 * @typedef {{exercise_id: string, set_count: number, heaviest_lb: number | null,
 *   best_e1rm_lb: number | null, most_reps: number | null}} ExercisePoint
 * @typedef {{started_at: string, volume_lb: number, exercises: ExercisePoint[]}} ProgressPoint
 *   one workout (PLAN § API)
 * @typedef {{timeZone?: string}} InZone the phone's own time zone unless a test says otherwise
 */

/** How far back Progress goes, and how much of that the volume chart shows. Both count this week. */
export const PROGRESS_WEEKS = 52;
export const CHART_WEEKS = 12;

const DAY_MS = 24 * 60 * 60 * 1000;

/** @param {number} utcMs @returns {string} "2026-12-21" */
const dateText = (utcMs) => new Date(utcMs).toISOString().slice(0, 10);

/**
 * @param {InZone} zone
 * @returns {(when: string | number) => number} the day a time is on, counted from 1 January 1970.
 *   Made once for many times in one zone
 */
function dayFinder({ timeZone }) {
  const format = new Intl.DateTimeFormat("en-US", {
    calendar: "gregory",
    numberingSystem: "latn",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    timeZone,
  });
  return (when) => {
    const parts = format.formatToParts(new Date(when));
    /** @param {string} type */
    const part = (type) => Number(parts.find((p) => p.type === type)?.value);
    return Date.UTC(part("year"), part("month") - 1, part("day")) / DAY_MS;
  };
}

/** @param {InZone} zone @returns {(when: string | number) => string} for many times in one zone */
function weekFinder(zone) {
  const dayOf = dayFinder(zone);
  return (when) => {
    const day = dayOf(when);
    return dateText((day - ((day + 3) % 7)) * DAY_MS); // day 0, 1 January 1970, was a Thursday
  };
}

/**
 * @param {string | number} when RFC 3339, or milliseconds
 * @param {InZone} [zone]
 * @returns {string} the Monday of the week it was in, where the phone is
 */
export const weekStart = (when, zone = {}) => weekFinder(zone)(when);

/** @param {string} week @param {number} n may be negative @returns {string} */
export const addWeeks = (week, n) => dateText(Date.parse(week) + n * 7 * DAY_MS);

/**
 * What to ask the server for: from a day before the first week, because midnight on that Monday
 * comes up to 14 hours sooner in some places than it does in UTC.
 * @param {number} now ms
 * @param {InZone} [zone]
 * @returns {string} RFC 3339
 */
export function progressSince(now, zone) {
  const first = addWeeks(weekStart(now, zone), 1 - PROGRESS_WEEKS);
  return new Date(Date.parse(first) - DAY_MS).toISOString();
}

/**
 * @param {readonly ProgressPoint[]} points as they came, for `progressSince`
 * @param {{now: number} & InZone} range
 * @returns {ProgressPoint[]} without the ones from just before the first week
 */
export function lastYear(points, { now, timeZone }) {
  const weekOf = weekFinder({ timeZone });
  const first = addWeeks(weekOf(now), 1 - PROGRESS_WEEKS);
  return points.filter((p) => weekOf(p.started_at) >= first);
}

/**
 * @param {readonly ProgressPoint[]} points
 * @param {{weeks: number, now: number} & InZone} range
 * @returns {{week: string, volume_lb: number}[]} oldest first and ending with this week, with a 0
 *   for a week without a workout
 */
export function weeklyVolume(points, { weeks, now, timeZone }) {
  const weekOf = weekFinder({ timeZone });
  const last = weekOf(now);
  const totals = new Map(
    Array.from({ length: weeks }, (_, i) => [addWeeks(last, i + 1 - weeks), 0]),
  );
  for (const p of points) {
    const week = weekOf(p.started_at);
    const total = totals.get(week);
    if (total !== undefined) totals.set(week, total + p.volume_lb);
  }
  // Volumes have at most one decimal, so this only removes what adding floats left behind.
  return [...totals].map(([week, total]) => ({ week, volume_lb: Math.round(total * 10) / 10 }));
}

/**
 * Each saved set is 1 for the main muscles of its exercise and a half for the others (D43).
 * @param {readonly ProgressPoint[]} points
 * @param {ReadonlyMap<string, import("./muscles.js").Worked>} byId a deleted exercise isn't in it,
 *   and nobody knows any more which muscles it worked
 * @param {{week: string} & InZone} range
 * @returns {{region: Region, label: string, sets: number}[]} the muscles worked that week, most
 *   sets first, and in body order where they are equal
 */
export function weeklySets(points, byId, { week, timeZone }) {
  const weekOf = weekFinder({ timeZone });
  /** @type {Map<Region, number>} */
  const sets = new Map();
  for (const p of points) {
    if (weekOf(p.started_at) !== week) continue;
    for (const { exercise_id, set_count } of p.exercises) {
      const exercise = byId.get(exercise_id);
      for (const r of exercise?.primary ?? []) sets.set(r, (sets.get(r) ?? 0) + set_count);
      for (const r of exercise?.secondary ?? []) sets.set(r, (sets.get(r) ?? 0) + set_count / 2);
    }
  }
  return REGIONS.map(({ id, label }) => ({ region: id, label, sets: sets.get(id) ?? 0 }))
    .filter((r) => r.sets > 0)
    .sort((a, b) => b.sets - a.sets);
}

/** How many strengths of colour the week's muscle map has. */
export const HEAT_STEPS = 4;

/**
 * Measured against the week's most-worked muscle, as the bars beside the map are.
 * @param {readonly {region: Region, sets: number}[]} weekly from `weeklySets`
 * @returns {Map<Region, number>} 1 for up to a quarter of the most, up to HEAT_STEPS
 */
export function setsHeat(weekly) {
  const most = Math.max(...weekly.map((m) => m.sets));
  return new Map(weekly.map((m) => [m.region, Math.ceil((m.sets / most) * HEAT_STEPS)]));
}

/**
 * @param {readonly {label: string, sets: number}[]} weekly from `weeklySets`
 * @returns {string} the map in words. The numbers are in the list under it.
 */
export function describeSets(weekly) {
  const top = weekly.filter((m) => m.sets === weekly[0]?.sets).map((m) => m.label);
  if (top.length === 0) return "No sets to count in this week.";
  return `Most sets: ${top.join(", ")}. A stronger shade means more sets.`;
}

/**
 * @typedef {"e1rm" | "heaviest" | "reps"} Measure
 * @typedef {{exercises?: Record<string, {last_done_at?: string,
 *   heaviest_lb?: {value: number} | null, best_e1rm_lb?: {value: number} | null,
 *   best_volume_lb?: {value: number} | null, most_reps?: {value: number} | null}>}} StatsLike
 *   what the records are read from in GET /api/stats
 */

/** The field of a point that holds each measure, in the order they are tried. */
const MEASURES = /** @type {const} */ ([
  ["e1rm", "best_e1rm_lb"],
  ["heaviest", "heaviest_lb"],
  ["reps", "most_reps"],
]);

/**
 * @param {readonly ProgressPoint[]} points oldest first
 * @returns {{exercise_id: string, started_at: string}[]} each exercise once, with the last time it
 *   was done, most recent first. Those of one workout stay in its order.
 */
export function exercisesDone(points) {
  /** @type {Map<string, string>} */
  const last = new Map();
  for (const p of points.toReversed()) {
    for (const { exercise_id } of p.exercises) {
      if (!last.has(exercise_id)) last.set(exercise_id, p.started_at);
    }
  }
  return [...last].map(([exercise_id, started_at]) => ({ exercise_id, started_at }));
}

/**
 * One line for one exercise: its best estimated 1RM in each workout. If none of them has one, the
 * heaviest weight, and if there is none of that either, the most reps.
 * @param {readonly ProgressPoint[]} points oldest first
 * @param {string} exerciseId
 * @param {InZone} [zone]
 * @returns {{measure: Measure, points: {started_at: string, day: number, value: number}[],
 *   leftOut: number}} oldest first. `day` counts days, so it is where a point goes along the chart.
 *   `leftOut` is how many workouts had the exercise but no value for this measure: as a 0 they
 *   would look like the worst day of the year.
 */
export function exerciseSeries(points, exerciseId, zone = {}) {
  const done = points.flatMap((p) => {
    const exercise = p.exercises.find((e) => e.exercise_id === exerciseId);
    return exercise ? [{ started_at: p.started_at, exercise }] : [];
  });
  const [measure, field] =
    MEASURES.find(([, f]) => done.some((d) => d.exercise[f] !== null)) ?? MEASURES[0];
  const dayOf = dayFinder(zone);
  const series = done.flatMap(({ started_at, exercise }) => {
    const value = exercise[field];
    return value === null ? [] : [{ started_at, day: dayOf(started_at), value }];
  });
  return { measure, points: series, leftOut: done.length - series.length };
}

/**
 * @param {StatsLike | null} stats this phone's copy
 * @param {readonly ProgressPoint[]} points oldest first
 * @param {string} exerciseId
 * @returns {boolean} is the copy missing, or from before a workout that is in the points?
 */
export function statsBehind(stats, points, exerciseId) {
  if (!stats) return true;
  const last = points.findLast((p) => p.exercises.some((e) => e.exercise_id === exerciseId));
  if (!last) return false;
  const known = stats.exercises?.[exerciseId]?.last_done_at;
  return !known || Date.parse(known) < Date.parse(last.started_at);
}

/**
 * @param {StatsLike | null} stats this phone's copy
 * @param {readonly ProgressPoint[]} points
 * @param {string} exerciseId
 * @returns {{kind: Measure | "volume", value: number}[] | null} the kinds there are, or null when
 *   this phone has no copy. The year alone can't stand in for it: the best may be older. But a
 *   copy that is behind never shows less than the chart does.
 */
export function allTimeRecords(stats, points, exerciseId) {
  if (!stats) return null;
  const known = stats.exercises?.[exerciseId];
  const inYear = points.flatMap((p) => p.exercises.filter((e) => e.exercise_id === exerciseId));
  /** @param {{value: number} | null | undefined} record @param {(number | null)[]} [year] */
  const best = (record, year = []) => Math.max(record?.value ?? 0, ...year.map((v) => v ?? 0));
  return /** @type {{kind: Measure | "volume", value: number}[]} */ ([
    {
      kind: "e1rm",
      value: best(
        known?.best_e1rm_lb,
        inYear.map((e) => e.best_e1rm_lb),
      ),
    },
    {
      kind: "heaviest",
      value: best(
        known?.heaviest_lb,
        inYear.map((e) => e.heaviest_lb),
      ),
    },
    { kind: "volume", value: best(known?.best_volume_lb) },
    {
      kind: "reps",
      value: best(
        known?.most_reps,
        inYear.map((e) => e.most_reps),
      ),
    },
  ]).filter((r) => r.value > 0); // a set that counts is never 0
}
