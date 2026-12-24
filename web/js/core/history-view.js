// The words on the history screens. Volumes and records come from the server's stored numbers
// (PLAN § Records); this file only decides how to say them.

import { exerciseName } from "./custom-exercises.js";
import { formatDay, formatDuration, formatTime, formatVolume } from "./format.js";
import { count, recordDetail, setText } from "./summary-view.js";

/**
 * @typedef {import("./format.js").DateOptions} DateOptions
 * @typedef {import("./format.js").Unit} Unit
 * @typedef {import("./summary-view.js").Summary} Summary
 * @typedef {import("./workout.js").Workout} Workout
 * @typedef {{id: string, started_at: string, ended_at: string, exercise_ids: string[],
 *   set_count: number, volume_lb: number, notes: string}} WorkoutListItem  PLAN § API
 * @typedef {{id: string, date: string, volume: string, meta: string, notes: string}} HistoryRow
 * @typedef {{
 *   date: string, time: string, duration: string, sets: string,
 *   volume: string | null, isRecord: boolean, notes: string,
 *   exercises: {id: string, name: string, sets: string[], badges: string[]}[],
 * }} WorkoutDetail `volume` is null until the server has worked it out
 */

export const PAGE_SIZE = 20;
/** The server's limit for one page (PLAN § API). */
export const MAX_PAGE_SIZE = 50;
const NOTES_PREVIEW_CHARS = 40;

/** @param {string} startedAt @param {string} endedAt @returns {string} */
function durationText(startedAt, endedAt) {
  return formatDuration((Date.parse(endedAt) - Date.parse(startedAt)) / 1000);
}

/** @param {string} notes @returns {string} the first 40 characters, on one line */
export function notesPreview(notes) {
  const chars = Array.from(notes.replace(/\s+/g, " ").trim());
  if (chars.length <= NOTES_PREVIEW_CHARS) return chars.join("");
  return `${chars.slice(0, NOTES_PREVIEW_CHARS).join("").trimEnd()}…`;
}

/**
 * @param {WorkoutListItem} item
 * @param {Unit} unit
 * @param {DateOptions} [when]
 * @returns {HistoryRow}
 */
export function historyRowView(item, unit, when) {
  const exercises = count(item.exercise_ids.length, "exercise", "exercises");
  return {
    id: item.id,
    date: formatDay(item.started_at, when),
    volume: formatVolume(item.volume_lb, unit),
    meta: `${durationText(item.started_at, item.ended_at)} · ${exercises}`,
    notes: notesPreview(item.notes),
  };
}

/**
 * @param {Workout} workout
 * @param {Summary | null} summary null while an edit is still waiting to save: the stored
 *   numbers describe the old sets, so showing them beside the new ones would be wrong
 * @param {Map<string, {name: string}>} catalogById
 * @param {Unit} unit
 * @param {DateOptions} [when]
 * @returns {WorkoutDetail}
 */
export function workoutDetailView(workout, summary, catalogById, unit, when) {
  const setCount = workout.exercises.reduce((n, e) => n + e.sets.length, 0);
  return {
    date: formatDay(workout.started_at, when),
    time: `${formatTime(workout.started_at, when)} – ${formatTime(workout.ended_at, when)}`,
    duration: durationText(workout.started_at, workout.ended_at),
    sets: count(setCount, "set", "sets"),
    volume: summary ? formatVolume(summary.volume_lb, unit) : null,
    isRecord: summary?.is_volume_record ?? false,
    notes: workout.notes,
    exercises: workout.exercises.map((e) => ({
      id: e.exercise_id,
      name: exerciseName(e.exercise_id, catalogById),
      sets: e.sets.map((s) => setText(s, unit)),
      badges: [
        ...(summary?.firsts.includes(e.exercise_id) ? ["First time"] : []),
        ...(summary?.records ?? [])
          .filter((hit) => hit.exercise_id === e.exercise_id)
          .map((hit) => recordDetail(hit, unit)),
      ],
    })),
  };
}

/**
 * Why a history request failed and what to do about it. The API client's own messages are
 * about saving ("will sync automatically"), which would be untrue here.
 * @param {"load" | "delete"} action
 * @param {{kind: string, status: number | null, message: string}} error
 * @returns {string}
 */
export function historyErrorText(action, error) {
  const failed = action === "delete" ? "Couldn't delete it." : "Couldn't load this.";
  switch (error.kind) {
    case "offline":
      return `${failed} You're offline. Try again when you're connected.`;
    case "auth":
      return `${failed} You're signed out. Sign in, then try again.`;
    case "invalid":
      return error.message; // the server's own words: not found, or busy and try again
    default:
      return `${failed} The server had a problem. Try again in a moment.`;
  }
}
