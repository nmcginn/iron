// Weeks and totals for the Progress screen (PLAN § Progress). The numbers in each point come from
// the server, which works them out as it does records. This file only adds them up by week, which
// the server can't do because it doesn't know the phone's time zone.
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

/** @param {InZone} zone @returns {(when: string | number) => string} for many times in one zone */
function weekFinder({ timeZone }) {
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
    const day = Date.UTC(part("year"), part("month") - 1, part("day")) / DAY_MS;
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
