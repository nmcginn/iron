import assert from "node:assert/strict";
import { test } from "node:test";
import {
  asWorkout,
  buildRoutine,
  inOrder,
  isRoutines,
  moveInRoutine,
  removeFromRoutine,
  routineFrom,
} from "../../web/js/core/routines.js";
import { addExercise, repeatFrom } from "../../web/js/core/workout.js";

const ID = "0193d2c4-7a10-7000-8000-000000000001";
const NOW = Date.UTC(2026, 11, 18, 17, 0, 0);

/** @param {string[]} exercise_ids @param {string} [name] @param {string} [id] */
const routine = (exercise_ids, name = "Push day", id = ID) => ({ id, name, exercise_ids });

test("a filled form becomes a routine with a tidy name and its exercises in order", () => {
  const draft = { ...routine(["0025", "c_1", "0007"], "  Push \n  day "), extra: true };
  assert.deepEqual(buildRoutine(draft), { ok: true, routine: routine(["0025", "c_1", "0007"]) });
});

test("a form with something missing says what to do about it", () => {
  /** @param {ReturnType<typeof routine>} draft */
  const message = (draft) => {
    const built = buildRoutine(draft);
    return built.ok ? null : built.message;
  };
  assert.equal(message(routine(["0025"], "  ")), "Give the routine a name.");
  assert.equal(message(routine([])), "Add at least one exercise to the routine.");
  // Counted in characters, as the server does: each of these is two UTF-16 units.
  assert.equal(message(routine(["0025"], "💪".repeat(60))), null);
  assert.match(message(routine(["0025"], "💪".repeat(61))) ?? "", /61 characters long/);
});

test("a routine made from a workout has its exercises, in order and once each, and nothing else", () => {
  const sets = [{ weight_lb: 100, reps: 10 }];
  const workout = {
    exercises: ["0025", "c_1", "0025"].map((exercise_id) => ({ exercise_id, sets })),
  };
  assert.deepEqual(routineFrom(workout, { id: ID, name: "" }), routine(["0025", "c_1"], ""));
  assert.deepEqual(routineFrom({ exercises: [] }, { id: ID, name: "" }), routine([], ""));
});

test("exercises move one place and stop at the ends, and removing takes only that one", () => {
  const abc = routine(["a", "b", "c"]);
  assert.deepEqual(moveInRoutine(abc, 2, -1), routine(["a", "c", "b"]));
  assert.deepEqual(moveInRoutine(abc, 0, 1), routine(["b", "a", "c"]));
  assert.deepEqual(moveInRoutine(abc, 0, -1), abc);
  assert.deepEqual(moveInRoutine(abc, 2, 1), abc);
  assert.deepEqual(removeFromRoutine(abc, 1), routine(["a", "c"]));
  assert.deepEqual(removeFromRoutine(abc, 9), abc);
  assert.deepEqual(abc, routine(["a", "b", "c"]), "the input is not changed");
});

test("starting one pre-fills each exercise from its last session, in the routine's order", () => {
  const stats = { exercises: { "0025": { last_sets: [{ weight_lb: 135, reps: 5 }] } } };
  const w = repeatFrom(asWorkout(routine(["c_gone", "0025"])), { id: "w1", now: NOW }, stats);
  assert.equal(w.id, "w1", "a workout of its own, not the routine's id");
  assert.equal(w.started_at, "2026-12-18T17:00:00Z");
  assert.deepEqual(w.exercises, [
    { exercise_id: "c_gone", sets: [{ weight_lb: 0, reps: 10, done: false }] },
    { exercise_id: "0025", sets: [{ weight_lb: 135, reps: 5, done: false }] },
  ]);
});

test("an exercise picked for a routine keeps no sets, is added once, and stops at 30", () => {
  const stats = { exercises: { "0007": { last_sets: [{ weight_lb: 25, reps: 12 }] } } };
  /** What the picker does. @param {ReturnType<typeof routine>} r @param {string} id */
  const pick = (r, id) => routineFrom(addExercise(asWorkout(r), id, stats), r);
  assert.deepEqual(pick(routine(["0025"]), "0007"), routine(["0025", "0007"]));
  assert.deepEqual(pick(routine(["0025"]), "0025"), routine(["0025"]));
  const full = routine(Array.from({ length: 30 }, (_, i) => String(i)));
  assert.deepEqual(pick(full, "0007"), full);
});

test("routines are listed by name, with 2 before 10, and the same way whatever order they came in", () => {
  const list = [
    routine(["a"], "Day 10", "1"),
    routine(["a"], "day 2", "2"),
    routine(["a"], "Arms", "3"),
    routine(["b"], "Arms", "4"),
  ];
  const ids = (/** @type {typeof list} */ l) => inOrder(l).map((r) => r.id);
  assert.deepEqual(ids(list), ["3", "4", "2", "1"]);
  assert.deepEqual(ids([...list].reverse()), ["3", "4", "2", "1"]);
});

test("only a stored list the app can show counts as one", () => {
  const good = { routines: [routine(["0025"])], unsaved_routine_ids: [ID] };
  assert.equal(isRoutines(good), true);
  for (const bad of [
    null,
    [],
    {},
    { ...good, routines: [null] },
    { ...good, routines: [{ ...routine([]), exercise_ids: "0025" }] },
    { ...good, routines: [{ ...routine([]), exercise_ids: [25] }] },
    { ...good, routines: [{ ...routine([]), name: undefined }] },
    { ...good, unsaved_routine_ids: undefined },
    { ...good, unsaved_routine_ids: [1] },
  ]) {
    assert.equal(isRoutines(bad), false, JSON.stringify(bad));
  }
});
