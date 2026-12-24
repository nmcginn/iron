// The in-progress workout (PLAN § Workout behaviour). Every action takes a workout and
// returns a new one without touching its input, so the UI can save the result to
// storage and then render it, in that order, and a crash never leaves them disagreeing.
//
// An in-progress set is `{weight_lb, reps, done}`. `finish` strips `done`, so what leaves this
// module is exactly the API's Workout shape. Fields keep their wire names (snake_case) so the
// same object is what we store and what we PUT.

import { lbToUnit, unitToLb } from "./format.js";

/**
 * @typedef {import("./format.js").Unit} Unit
 * @typedef {{weight_lb: number, reps: number}} SetValues
 * @typedef {SetValues & {done: boolean}} ActiveSet
 * @typedef {{exercise_id: string, sets: ActiveSet[]}} ActiveExercise
 * @typedef {{id: string, started_at: string, notes: string, exercises: ActiveExercise[]}} ActiveWorkout
 * @typedef {{exercise_id: string, sets: SetValues[]}} FinishedExercise
 * @typedef {{id: string, started_at: string, ended_at: string, notes: string, exercises: FinishedExercise[]}} Workout
 * @typedef {ActiveWorkout & {ended_at: string, changed: boolean}} EditDraft
 *   A past workout being edited. It keeps its `ended_at`, and `changed` says whether there is
 *   anything to lose, so opening an edit and leaving again never nags.
 * @typedef {{exercises?: Record<string, {last_sets?: SetValues[]}>}} StatsLike what pre-fill reads from GET /api/stats
 */

// Limits from PLAN § API. The server rejects anything beyond them, so the UI stops short.
export const MAX_EXERCISES = 30;
export const MAX_SETS = 30;
export const MAX_WEIGHT_LB = 1000;
export const MAX_REPS = 100;
export const MAX_NOTES_CHARS = 2000;
export const MAX_DURATION_MS = 12 * 60 * 60 * 1000;

const DEFAULT_SET = { weight_lb: 0, reps: 10 };

/** @param {number} ms @returns {string} RFC 3339 UTC at whole seconds */
function iso(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** @param {number} weightLb @returns {number} clamped to 0–1000 and rounded to 0.1 */
function cleanWeight(weightLb) {
  const clamped = Math.min(MAX_WEIGHT_LB, Math.max(0, weightLb));
  return Math.round(clamped * 10) / 10;
}

/** @param {number} reps @returns {number} a whole number from 0 to 100 */
function cleanReps(reps) {
  return Math.min(MAX_REPS, Math.max(0, Math.round(reps)));
}

/**
 * @param {ActiveWorkout} w
 * @param {number} exIdx
 * @param {(ex: ActiveExercise) => ActiveExercise} change
 * @returns {ActiveWorkout} w itself when exIdx is out of range or `change` returns its input
 */
function withExercise(w, exIdx, change) {
  const ex = w.exercises[exIdx];
  if (!ex) return w;
  const changed = change(ex);
  if (changed === ex) return w;
  return { ...w, exercises: w.exercises.map((e, i) => (i === exIdx ? changed : e)) };
}

/** @param {ActiveSet[]} sets @returns {ActiveSet[]} */
function copySets(sets) {
  return sets.map((s) => ({ ...s }));
}

/**
 * @param {{id: string, now: number}} args `now` is Unix milliseconds.
 * @returns {ActiveWorkout}
 */
export function newWorkout({ id, now }) {
  return { id, started_at: iso(now), notes: "", exercises: [] };
}

/**
 * Step size of the weight stepper: the Titan's cable moves in 1 lb steps, plates and
 * dumbbells in 5.
 * @param {string} equipment an equipment group from the catalog
 * @param {Unit} unit
 * @returns {number} in `unit`
 */
export function weightStep(equipment, unit) {
  if (unit === "kg") return equipment === "cable" ? 0.5 : 2.5;
  return equipment === "cable" ? 1 : 5;
}

/**
 * One tap on the weight stepper. It counts from the number on the screen, so 100 kg goes to
 * exactly 102.5 and a long run of taps doesn't drift.
 * @param {number} weightLb
 * @param {number} delta steps, negative for down
 * @param {string} equipment
 * @param {Unit} unit
 * @returns {number} pounds
 */
export function nudgeWeight(weightLb, delta, equipment, unit) {
  const shown = lbToUnit(weightLb, unit) + delta * weightStep(equipment, unit);
  return cleanWeight(unitToLb(shown, unit));
}

/**
 * Pre-fills every set of the last session as an unchecked row; with no history it is one
 * 0 × 10 row. Adding an exercise that is already in the workout is a no-op.
 * @param {ActiveWorkout} w
 * @param {string} exerciseId
 * @param {StatsLike | null | undefined} stats
 * @returns {ActiveWorkout}
 */
export function addExercise(w, exerciseId, stats) {
  if (w.exercises.some((e) => e.exercise_id === exerciseId)) return w;
  if (w.exercises.length >= MAX_EXERCISES) return w;
  const last = stats?.exercises?.[exerciseId]?.last_sets;
  const source = last && last.length > 0 ? last.slice(0, MAX_SETS) : [DEFAULT_SET];
  const sets = source.map((s) => ({ weight_lb: s.weight_lb, reps: s.reps, done: false }));
  return { ...w, exercises: [...w.exercises, { exercise_id: exerciseId, sets }] };
}

/**
 * Which rows a row's weight carries to: later unchecked ones of the same exercise with the same
 * weight (D12).
 * @param {ActiveWorkout} w
 * @param {number} exIdx
 * @param {number} setIdx
 * @returns {number[]} their indexes
 */
export function followersOf(w, exIdx, setIdx) {
  const sets = w.exercises[exIdx]?.sets ?? [];
  const weightLb = sets[setIdx]?.weight_lb;
  return sets.flatMap((s, i) => (i > setIdx && !s.done && s.weight_lb === weightLb ? [i] : []));
}

/**
 * Sets a row's weight and that of the rows that follow it; checked rows and rows with a
 * different weight stay put.
 * A value that isn't a number is ignored, so a half-typed field can't wipe a row.
 * @param {ActiveWorkout} w
 * @param {number} exIdx
 * @param {number} setIdx
 * @param {number} weightLb
 * @param {number[]} [among] only these rows may follow. Typing 102.5 passes through 10, so while
 *   a number is being typed this is who followed before its first digit; without it, a set that
 *   really is 10 would be picked up on the way.
 * @returns {ActiveWorkout}
 */
export function setWeight(w, exIdx, setIdx, weightLb, among) {
  if (!Number.isFinite(weightLb)) return w;
  const next = cleanWeight(weightLb);
  return withExercise(w, exIdx, (ex) => {
    if (!ex.sets[setIdx]) return ex;
    const following = followersOf(w, exIdx, setIdx).filter((i) => !among || among.includes(i));
    return {
      ...ex,
      sets: ex.sets.map((s, i) =>
        i === setIdx || following.includes(i) ? { ...s, weight_lb: next } : s,
      ),
    };
  });
}

/**
 * @param {ActiveWorkout} w
 * @param {number} exIdx
 * @param {number} setIdx
 * @param {number} reps
 * @returns {ActiveWorkout}
 */
export function setReps(w, exIdx, setIdx, reps) {
  if (!Number.isFinite(reps)) return w;
  return mapSet(w, exIdx, setIdx, (s) => ({ ...s, reps: cleanReps(reps) }));
}

/** @param {ActiveWorkout} w @param {number} exIdx @param {number} setIdx @returns {ActiveWorkout} */
export function toggleDone(w, exIdx, setIdx) {
  return mapSet(w, exIdx, setIdx, (s) => ({ ...s, done: !s.done }));
}

/**
 * @param {ActiveWorkout} w
 * @param {number} exIdx
 * @param {number} setIdx
 * @param {(s: ActiveSet) => ActiveSet} change
 * @returns {ActiveWorkout}
 */
function mapSet(w, exIdx, setIdx, change) {
  return withExercise(w, exIdx, (ex) =>
    ex.sets[setIdx] ? { ...ex, sets: ex.sets.map((s, i) => (i === setIdx ? change(s) : s)) } : ex,
  );
}

/**
 * Appends an unchecked copy of the exercise's last row.
 * @param {ActiveWorkout} w
 * @param {number} exIdx
 * @returns {ActiveWorkout}
 */
export function addSet(w, exIdx) {
  return withExercise(w, exIdx, (ex) => {
    if (ex.sets.length >= MAX_SETS) return ex;
    const last = ex.sets[ex.sets.length - 1] ?? DEFAULT_SET;
    return {
      ...ex,
      sets: [...copySets(ex.sets), { weight_lb: last.weight_lb, reps: last.reps, done: false }],
    };
  });
}

/** @param {ActiveWorkout} w @param {number} exIdx @param {number} setIdx @returns {ActiveWorkout} */
export function removeSet(w, exIdx, setIdx) {
  return withExercise(w, exIdx, (ex) => ({
    ...ex,
    sets: ex.sets.filter((_, i) => i !== setIdx),
  }));
}

/** @param {ActiveWorkout} w @param {number} exIdx @returns {ActiveWorkout} */
export function removeExercise(w, exIdx) {
  if (!w.exercises[exIdx]) return w;
  return { ...w, exercises: w.exercises.filter((_, i) => i !== exIdx) };
}

/**
 * Moves an exercise up (negative delta) or down. Moving past either end does nothing.
 * @param {ActiveWorkout} w
 * @param {number} exIdx
 * @param {number} delta
 * @returns {ActiveWorkout}
 */
export function moveExercise(w, exIdx, delta) {
  const to = exIdx + delta;
  if (!w.exercises[exIdx] || to < 0 || to >= w.exercises.length || to === exIdx) return w;
  const exercises = [...w.exercises];
  const [moved] = exercises.splice(exIdx, 1);
  if (!moved) return w;
  exercises.splice(to, 0, moved);
  return { ...w, exercises };
}

/**
 * @param {ActiveWorkout} w
 * @param {string} notes cut to the server's 2,000-character limit, counted in characters
 *   (code points), the way the server counts them
 * @returns {ActiveWorkout}
 */
export function setNotes(w, notes) {
  return { ...w, notes: Array.from(notes).slice(0, MAX_NOTES_CHARS).join("") };
}

/** @param {ActiveWorkout} w @returns {FinishedExercise[]} what is worth saving (PLAN: Finish) */
function keptExercises(w) {
  /** @type {FinishedExercise[]} */
  const exercises = [];
  for (const ex of w.exercises) {
    const sets = ex.sets
      .filter((s) => s.done && s.reps >= 1)
      .map((s) => ({ weight_lb: s.weight_lb, reps: s.reps }));
    if (sets.length > 0) exercises.push({ exercise_id: ex.exercise_id, sets });
  }
  return exercises;
}

/**
 * Keeps only checked sets with at least one rep, drops exercises left with none, and stamps
 * `ended_at`. `empty` means there is nothing worth saving, so the UI offers to discard.
 * `ended_at` never lands more than 12 hours after the start, so a workout left open
 * overnight is still accepted by the server rather than stuck as a failed save.
 * @param {ActiveWorkout} w
 * @param {number} now Unix milliseconds
 * @returns {{ok: true, workout: Workout} | {ok: false, reason: "empty"}}
 */
export function finish(w, now) {
  const exercises = keptExercises(w);
  if (exercises.length === 0) return { ok: false, reason: "empty" };
  const startedMs = Date.parse(w.started_at);
  // A clock that moved backwards must not make ended_at precede started_at.
  const endedMs = Math.min(startedMs + MAX_DURATION_MS, Math.max(startedMs, now));
  return {
    ok: true,
    workout: {
      id: w.id,
      started_at: w.started_at,
      ended_at: iso(endedMs),
      notes: w.notes,
      exercises,
    },
  };
}

/**
 * Starts a new workout with a past workout's exercises in the same order, each pre-filled
 * from the latest stats rather than from the old sets.
 * @param {{exercises: {exercise_id: string}[]}} pastWorkout
 * @param {{id: string, now: number}} args
 * @param {StatsLike | null | undefined} stats
 * @returns {ActiveWorkout}
 */
export function repeatFrom(pastWorkout, { id, now }, stats) {
  return pastWorkout.exercises.reduce(
    (w, ex) => addExercise(w, ex.exercise_id, stats),
    newWorkout({ id, now }),
  );
}

/**
 * Opens a past workout for editing. Every set starts checked, because every one was done.
 * @param {Workout} workout
 * @returns {EditDraft}
 */
export function editFrom(workout) {
  return {
    id: workout.id,
    started_at: workout.started_at,
    ended_at: workout.ended_at,
    notes: workout.notes,
    exercises: workout.exercises.map((e) => ({
      exercise_id: e.exercise_id,
      sets: e.sets.map((s) => ({ weight_lb: s.weight_lb, reps: s.reps, done: true })),
    })),
    changed: false,
  };
}

/**
 * Like `finish`, but the workout keeps the times it already had.
 * @param {EditDraft} draft
 * @returns {{ok: true, workout: Workout} | {ok: false, reason: "empty"}}
 */
export function finishEdit(draft) {
  const exercises = keptExercises(draft);
  if (exercises.length === 0) return { ok: false, reason: "empty" };
  const { id, started_at, ended_at, notes } = draft;
  return { ok: true, workout: { id, started_at, ended_at, notes, exercises } };
}

/**
 * Is this parsed JSON usable as an in-progress workout? `io/store.js` checks it on load, so a
 * truncated or hand-edited blob is set aside instead of crashing the workout screen.
 * @param {unknown} value
 * @returns {value is ActiveWorkout}
 */
export function isActiveWorkout(value) {
  const w = /** @type {Record<string, any> | null} */ (value);
  if (!w || typeof w !== "object") return false;
  return (
    typeof w.id === "string" &&
    typeof w.started_at === "string" &&
    typeof w.notes === "string" &&
    Array.isArray(w.exercises) &&
    w.exercises.every(
      (/** @type {any} */ e) =>
        e &&
        typeof e.exercise_id === "string" &&
        Array.isArray(e.sets) &&
        e.sets.every(
          (/** @type {any} */ s) =>
            s &&
            Number.isFinite(s.weight_lb) &&
            Number.isFinite(s.reps) &&
            typeof s.done === "boolean",
        ),
    )
  );
}

/**
 * @param {unknown} value
 * @returns {value is EditDraft}
 */
export function isEditDraft(value) {
  if (!isActiveWorkout(value)) return false;
  const draft = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (value));
  return (
    typeof draft.ended_at === "string" &&
    typeof draft.changed === "boolean" &&
    Number.isFinite(Date.parse(value.started_at))
  );
}
