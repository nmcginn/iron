import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addExercise,
  addSet,
  finish,
  isActiveWorkout,
  moveExercise,
  newWorkout,
  nudgeWeight,
  removeExercise,
  removeSet,
  repeatFrom,
  setNotes,
  setReps,
  setWeight,
  toggleDone,
  weightStep,
  editFrom,
  finishEdit,
  followersOf,
  isEditDraft,
} from "../../web/js/core/workout.js";
import { lbToUnit, unitToLb } from "../../web/js/core/format.js";

const T0 = Date.UTC(2026, 11, 18, 17, 0, 0);
const STATS = {
  exercises: {
    "0007": {
      last_sets: [
        { weight_lb: 25, reps: 12 },
        { weight_lb: 25, reps: 10 },
      ],
    },
  },
};

/** @param {...[string, [number, number, boolean][]]} exs */
function workoutWith(...exs) {
  return {
    ...newWorkout({ id: "w1", now: T0 }),
    exercises: exs.map(([exercise_id, sets]) => ({
      exercise_id,
      sets: sets.map(([weight_lb, reps, done]) => ({ weight_lb, reps, done })),
    })),
  };
}

/** @param {unknown} value */
function frozen(value) {
  return JSON.parse(JSON.stringify(value));
}

test("a new workout starts empty with an RFC 3339 start time at whole seconds", () => {
  assert.deepEqual(newWorkout({ id: "w1", now: T0 + 999 }), {
    id: "w1",
    started_at: "2026-12-18T17:00:00Z",
    notes: "",
    exercises: [],
  });
});

test("adding an exercise pre-fills all of the last session's sets, unchecked", () => {
  const w = addExercise(newWorkout({ id: "w1", now: T0 }), "0007", STATS);
  assert.deepEqual(w.exercises, [
    {
      exercise_id: "0007",
      sets: [
        { weight_lb: 25, reps: 12, done: false },
        { weight_lb: 25, reps: 10, done: false },
      ],
    },
  ]);
});

test("an exercise with no history gets one row at 0 lb by 10 reps", () => {
  for (const stats of [STATS, null, undefined, {}]) {
    const w = addExercise(newWorkout({ id: "w1", now: T0 }), "0123", stats);
    assert.deepEqual(w.exercises[0]?.sets, [{ weight_lb: 0, reps: 10, done: false }]);
  }
});

test("the first workout ever, with no stats at all, can still add an exercise", () => {
  const w = addExercise(newWorkout({ id: "w1", now: T0 }), "0007", null);
  assert.equal(w.exercises.length, 1);
});

test("adding an exercise already in the workout is a no-op", () => {
  const once = addExercise(newWorkout({ id: "w1", now: T0 }), "0007", STATS);
  assert.equal(addExercise(once, "0007", STATS), once);
});

test("the 31st exercise is not added, because the server would reject the workout", () => {
  let w = newWorkout({ id: "w1", now: T0 });
  for (let i = 0; i < 31; i++) w = addExercise(w, String(1000 + i), null);
  assert.equal(w.exercises.length, 30);
});

test("pre-fill copies the stats rows, so editing the workout never edits the cached stats", () => {
  const stats = frozen(STATS);
  let w = addExercise(newWorkout({ id: "w1", now: T0 }), "0007", stats);
  w = setReps(w, 0, 0, 3);
  assert.equal(stats.exercises["0007"].last_sets[0].reps, 12);
});

test("actions never mutate their input", () => {
  const w = workoutWith(
    [
      "0007",
      [
        [100, 10, false],
        [100, 10, false],
      ],
    ],
    ["0008", [[5, 5, true]]],
  );
  const before = frozen(w);
  const actions = [
    (/** @type {any} */ x) => addExercise(x, "0123", STATS),
    (/** @type {any} */ x) => setWeight(x, 0, 0, 105),
    (/** @type {any} */ x) => setReps(x, 0, 0, 8),
    (/** @type {any} */ x) => toggleDone(x, 0, 0),
    (/** @type {any} */ x) => addSet(x, 0),
    (/** @type {any} */ x) => removeSet(x, 0, 0),
    (/** @type {any} */ x) => removeExercise(x, 0),
    (/** @type {any} */ x) => moveExercise(x, 0, 1),
    (/** @type {any} */ x) => setNotes(x, "hi"),
    (/** @type {any} */ x) => finish(x, T0 + 1000),
    (/** @type {any} */ x) => repeatFrom(x, { id: "w2", now: T0 }, STATS),
  ];
  for (const act of actions) {
    Object.freeze(w);
    act(w);
    assert.deepEqual(w, before);
  }
});

test("changing a weight carries to later unchecked rows that had the same old weight", () => {
  const w = workoutWith([
    "0007",
    [
      [100, 10, true],
      [100, 10, false],
      [100, 10, false],
    ],
  ]);
  const next = setWeight(w, 0, 1, 105);
  assert.deepEqual(
    next.exercises[0]?.sets.map((s) => s.weight_lb),
    [100, 105, 105],
  );
});

test("weight propagation skips checked rows and rows with a different weight", () => {
  const w = workoutWith([
    "0007",
    [
      [100, 10, false],
      [100, 10, true],
      [90, 10, false],
      [100, 10, false],
      [100, 10, false],
    ],
  ]);
  const next = setWeight(w, 0, 0, 110);
  assert.deepEqual(
    next.exercises[0]?.sets.map((s) => s.weight_lb),
    [110, 100, 90, 110, 110],
  );
});

test("a weight typed digit by digit carries only to the rows that matched before the first one", () => {
  let w = workoutWith([
    "0007",
    [
      [100, 10, false],
      [100, 10, false],
      [10, 10, false], // 102.5 is 10 for a moment on the way
      [102, 10, false], // and then 102
    ],
  ]);
  const followers = followersOf(w, 0, 0);
  assert.deepEqual(followers, [1]);
  for (const typed of [1, 10, 102, 102, 102.5]) w = setWeight(w, 0, 0, typed, followers);
  assert.deepEqual(
    w.exercises[0]?.sets.map((s) => s.weight_lb),
    [102.5, 102.5, 10, 102],
  );
});

test("a row ticked or changed while the weight is being typed stops following it", () => {
  let w = workoutWith([
    "0007",
    [
      [100, 10, false],
      [100, 10, false],
      [100, 10, false],
      [100, 10, false],
    ],
  ]);
  const followers = followersOf(w, 0, 0);
  w = setWeight(w, 0, 0, 9, followers);
  w = setWeight(toggleDone(w, 0, 1), 0, 2, 50, []);
  w = setWeight(w, 0, 0, 95, followers);
  assert.deepEqual(
    w.exercises[0]?.sets.map((s) => s.weight_lb),
    [95, 9, 50, 95],
  );
});

test("weight propagation never reaches earlier rows or other exercises", () => {
  const w = workoutWith(
    [
      "0007",
      [
        [100, 10, false],
        [100, 10, false],
      ],
    ],
    ["0008", [[100, 10, false]]],
  );
  const next = setWeight(w, 0, 1, 95);
  assert.deepEqual(
    next.exercises[0]?.sets.map((s) => s.weight_lb),
    [100, 95],
  );
  assert.equal(next.exercises[1]?.sets[0]?.weight_lb, 100);
});

test("weight is clamped to 0–1000 and rounded to 0.1, so 102.25 becomes 102.3", () => {
  const w = workoutWith(["0007", [[100, 10, false]]]);
  const weights = [
    [102.25, 102.3],
    [102.5, 102.5],
    [-5, 0],
    [1200, 1000],
    [0.04, 0],
  ];
  for (const [typed, stored] of weights) {
    assert.equal(setWeight(w, 0, 0, Number(typed)).exercises[0]?.sets[0]?.weight_lb, stored);
  }
});

test("a weight that is not a number, like a half-typed field, changes nothing", () => {
  const w = workoutWith(["0007", [[100, 10, false]]]);
  assert.equal(setWeight(w, 0, 0, Number.NaN), w);
  assert.equal(setWeight(w, 0, 0, Number.POSITIVE_INFINITY), w);
});

test("reps are clamped to 0–100 and rounded to a whole number", () => {
  const w = workoutWith(["0007", [[100, 10, false]]]);
  const reps = [
    [12, 12],
    [-1, 0],
    [101, 100],
    [7.6, 8],
  ];
  for (const [typed, stored] of reps) {
    assert.equal(setReps(w, 0, 0, Number(typed)).exercises[0]?.sets[0]?.reps, stored);
  }
  assert.equal(setReps(w, 0, 0, Number.NaN), w);
});

test("an index that doesn't exist changes nothing", () => {
  const w = workoutWith(["0007", [[100, 10, false]]]);
  assert.equal(setWeight(w, 3, 0, 5), w);
  assert.equal(setWeight(w, 0, 3, 5), w);
  assert.equal(setReps(w, 0, 3, 5), w);
  assert.equal(toggleDone(w, 0, 3), w);
  assert.equal(addSet(w, 3), w);
  assert.equal(removeExercise(w, 3), w);
  assert.equal(moveExercise(w, 3, -1), w);
});

test("toggling a set twice returns it to unchecked", () => {
  const w = workoutWith(["0007", [[100, 10, false]]]);
  const once = toggleDone(w, 0, 0);
  assert.equal(once.exercises[0]?.sets[0]?.done, true);
  assert.equal(toggleDone(once, 0, 0).exercises[0]?.sets[0]?.done, false);
});

test("add set appends an unchecked copy of the last row", () => {
  const w = workoutWith([
    "0007",
    [
      [100, 10, true],
      [105, 8, true],
    ],
  ]);
  const next = addSet(w, 0);
  assert.deepEqual(next.exercises[0]?.sets[2], { weight_lb: 105, reps: 8, done: false });
});

test("add set on an exercise with every row removed falls back to 0 × 10", () => {
  const w = removeSet(workoutWith(["0007", [[100, 10, false]]]), 0, 0);
  assert.deepEqual(addSet(w, 0).exercises[0]?.sets, [{ weight_lb: 0, reps: 10, done: false }]);
});

test("the 31st set is not added", () => {
  let w = workoutWith(["0007", [[100, 10, false]]]);
  for (let i = 0; i < 35; i++) w = addSet(w, 0);
  assert.equal(w.exercises[0]?.sets.length, 30);
});

test("remove set and remove exercise take the right one out", () => {
  const w = workoutWith(
    [
      "0007",
      [
        [1, 1, false],
        [2, 2, false],
        [3, 3, false],
      ],
    ],
    ["0008", [[4, 4, false]]],
  );
  assert.deepEqual(
    removeSet(w, 0, 1).exercises[0]?.sets.map((s) => s.weight_lb),
    [1, 3],
  );
  assert.deepEqual(
    removeExercise(w, 0).exercises.map((e) => e.exercise_id),
    ["0008"],
  );
});

test("moving an exercise swaps it with its neighbour and stops at either end", () => {
  const w = workoutWith(["a", [[1, 1, false]]], ["b", [[1, 1, false]]], ["c", [[1, 1, false]]]);
  const ids = (/** @type {any} */ x) => x.exercises.map((/** @type {any} */ e) => e.exercise_id);
  assert.deepEqual(ids(moveExercise(w, 2, -1)), ["a", "c", "b"]);
  assert.deepEqual(ids(moveExercise(w, 0, 1)), ["b", "a", "c"]);
  assert.equal(moveExercise(w, 0, -1), w);
  assert.equal(moveExercise(w, 2, 1), w);
});

test("notes are cut at 2,000 characters, counting an emoji as one", () => {
  const w = newWorkout({ id: "w1", now: T0 });
  assert.equal(setNotes(w, "💪".repeat(2500)).notes, "💪".repeat(2000));
  assert.equal(setNotes(w, "felt strong").notes, "felt strong");
});

test("finish keeps only checked sets with at least one rep and drops the done flag", () => {
  const w = workoutWith([
    "0007",
    [
      [25, 12, true],
      [25, 10, false],
      [25, 0, true],
    ],
  ]);
  const done = finish(w, T0 + 3_720_000);
  assert.deepEqual(done, {
    ok: true,
    workout: {
      id: "w1",
      started_at: "2026-12-18T17:00:00Z",
      ended_at: "2026-12-18T18:02:00Z",
      notes: "",
      exercises: [{ exercise_id: "0007", sets: [{ weight_lb: 25, reps: 12 }] }],
    },
  });
});

test("finish drops an exercise left with no kept sets but keeps the others in order", () => {
  const w = workoutWith(["a", [[5, 5, false]]], ["b", [[5, 5, true]]], ["c", [[0, 12, true]]]);
  const done = finish(w, T0 + 1000);
  assert.ok(done.ok);
  assert.deepEqual(
    done.workout.exercises.map((e) => e.exercise_id),
    ["b", "c"],
  );
});

test("a 0-weight bodyweight set that is checked is kept", () => {
  const done = finish(workoutWith(["0003", [[0, 15, true]]]), T0 + 1000);
  assert.ok(done.ok);
  assert.deepEqual(done.workout.exercises[0]?.sets, [{ weight_lb: 0, reps: 15 }]);
});

test("finishing an empty workout, or one with nothing checked, says it is empty", () => {
  assert.deepEqual(finish(newWorkout({ id: "w1", now: T0 }), T0 + 1000), {
    ok: false,
    reason: "empty",
  });
  assert.deepEqual(finish(workoutWith(["0007", [[25, 12, false]]]), T0 + 1000), {
    ok: false,
    reason: "empty",
  });
  assert.deepEqual(finish(workoutWith(["0007", [[25, 0, true]]]), T0 + 1000), {
    ok: false,
    reason: "empty",
  });
});

test("finish keeps the notes", () => {
  const w = setNotes(workoutWith(["0007", [[25, 12, true]]]), "felt strong");
  const done = finish(w, T0 + 1000);
  assert.ok(done.ok);
  assert.equal(done.workout.notes, "felt strong");
});

test("a workout left open for a day ends 12 hours after it started, so the server accepts it", () => {
  const done = finish(workoutWith(["0007", [[25, 12, true]]]), T0 + 30 * 3_600_000);
  assert.ok(done.ok);
  assert.equal(done.workout.ended_at, "2026-12-19T05:00:00Z");
});

test("a clock that went backwards never makes the workout end before it started", () => {
  const done = finish(workoutWith(["0007", [[25, 12, true]]]), T0 - 60_000);
  assert.ok(done.ok);
  assert.equal(done.workout.ended_at, done.workout.started_at);
});

test("repeat keeps the exercise order and pre-fills from the latest stats, not the old sets", () => {
  const past = {
    exercises: [
      { exercise_id: "0008", sets: [{ weight_lb: 1, reps: 1 }] },
      { exercise_id: "0007", sets: [{ weight_lb: 1, reps: 1 }] },
    ],
  };
  const w = repeatFrom(past, { id: "w2", now: T0 }, STATS);
  assert.equal(w.id, "w2");
  assert.deepEqual(
    w.exercises.map((e) => e.exercise_id),
    ["0008", "0007"],
  );
  assert.deepEqual(
    w.exercises[1]?.sets.map((s) => s.weight_lb),
    [25, 25],
  );
  assert.deepEqual(w.exercises[0]?.sets, [{ weight_lb: 0, reps: 10, done: false }]);
});

test("cable steps by 1 lb or 0.5 kg, and everything else by 5 lb or 2.5 kg", () => {
  assert.equal(weightStep("cable", "lb"), 1);
  assert.equal(weightStep("cable", "kg"), 0.5);
  for (const eq of ["dumbbell", "barbell", "bodyweight", "band", "kettlebell", ""]) {
    assert.equal(weightStep(eq, "lb"), 5);
    assert.equal(weightStep(eq, "kg"), 2.5);
  }
});

test("a step in pounds adds the step to whatever the weight is", () => {
  assert.equal(nudgeWeight(20, 1, "cable", "lb"), 21);
  assert.equal(nudgeWeight(102.3, 1, "barbell", "lb"), 107.3);
  assert.equal(nudgeWeight(102.3, -1, "cable", "lb"), 101.3);
});

test("a step in kilograms moves the number shown by exactly the step", () => {
  const shown = (/** @type {number} */ lb) => lbToUnit(lb, "kg");
  assert.equal(nudgeWeight(220.5, 1, "barbell", "kg"), 226); // 100 to 102.5 kg
  // 225 lb is 102.1 kg, on no step: it moves to 104.6, not to a round number.
  assert.equal(shown(nudgeWeight(225, 1, "barbell", "kg")), 104.6);
  assert.equal(shown(nudgeWeight(225, -1, "barbell", "kg")), 99.6);
  assert.equal(shown(nudgeWeight(225, 1, "cable", "kg")), 102.6);
  // 40 taps from 0 are 100 kg: rounding to pounds each time doesn't add up.
  let lb = 0;
  for (let i = 0; i < 40; i++) lb = nudgeWeight(lb, 1, "barbell", "kg");
  assert.equal(lb, 220.5);
  // From any weight there is, except where it hits a limit.
  for (let tenths = 56; tenths <= 9944; tenths++) {
    const from = tenths / 10;
    for (const delta of [1, -1]) {
      const moved = shown(nudgeWeight(from, delta, "barbell", "kg")) - shown(from);
      assert.ok(Math.abs(moved - delta * 2.5) < 1e-9, `${from} lb moved ${moved} kg`);
    }
  }
});

test("the stepper stops at 0 and at 1,000 lb in both units", () => {
  for (const unit of /** @type {const} */ (["lb", "kg"])) {
    assert.equal(nudgeWeight(0, -1, "cable", unit), 0);
    assert.equal(nudgeWeight(0.1, -1, "cable", unit), 0);
    assert.equal(nudgeWeight(1000, 1, "barbell", unit), 1000);
    assert.equal(nudgeWeight(999.9, 1, "cable", unit), 1000);
  }
});

test("a weight typed in kilograms is held to 1,000 lb", () => {
  const w = workoutWith(["0007", [[25, 10, false]]]);
  const typed = (/** @type {number} */ kg) =>
    setWeight(w, 0, 0, unitToLb(kg, "kg")).exercises[0]?.sets[0]?.weight_lb;
  assert.equal(typed(453.5), 999.8);
  assert.equal(typed(453.6), 1000); // 1,000.02 lb
  assert.equal(typed(1000), 1000);
  assert.equal(typed(-5), 0);
  assert.equal(typed(Number.NaN), 25);
});

test("rows that read the same in kilograms but differ in pounds don't follow each other", () => {
  // 225 and 225.1 lb are both 102.1 kg.
  assert.equal(lbToUnit(225, "kg"), lbToUnit(225.1, "kg"));
  const w = workoutWith([
    "0007",
    [
      [225, 5, false],
      [225.1, 5, false],
      [225, 5, false],
      [225, 5, true],
    ],
  ]);
  const next = setWeight(w, 0, 0, nudgeWeight(225, 1, "barbell", "kg"));
  assert.deepEqual(
    next.exercises[0]?.sets.map((s) => s.weight_lb),
    [230.6, 225.1, 230.6, 225],
  );
});

test("isActiveWorkout accepts what the actions produce and rejects broken shapes", () => {
  const good = addExercise(newWorkout({ id: "w1", now: T0 }), "0007", STATS);
  assert.equal(isActiveWorkout(good), true);
  for (const bad of [
    null,
    "x",
    [],
    {},
    { ...good, exercises: "no" },
    {
      ...good,
      exercises: [{ exercise_id: "0007", sets: [{ weight_lb: "100", reps: 1, done: false }] }],
    },
    { ...good, exercises: [{ exercise_id: "0007", sets: [{ weight_lb: 100, reps: 1 }] }] },
    { ...good, id: 7 },
  ]) {
    assert.equal(isActiveWorkout(bad), false, JSON.stringify(bad));
  }
});

const PAST = {
  id: "past",
  started_at: "2026-12-10T17:00:00Z",
  ended_at: "2026-12-10T18:00:00Z",
  notes: "ok",
  exercises: [
    {
      exercise_id: "0007",
      sets: [
        { weight_lb: 100, reps: 10 },
        { weight_lb: 100, reps: 8 },
      ],
    },
    { exercise_id: "0033", sets: [{ weight_lb: 0, reps: 13 }] },
  ],
};

test("editing a past workout starts with every set checked and nothing changed", () => {
  const draft = editFrom(PAST);
  assert.ok(draft.exercises.every((e) => e.sets.every((s) => s.done)));
  assert.equal(draft.changed, false);
  assert.ok(isEditDraft(draft));
});

test("saving an unedited edit gives back exactly the workout it came from", () => {
  assert.deepEqual(finishEdit(editFrom(PAST)), { ok: true, workout: PAST });
});

test("an edit keeps the id and both times, and the workout actions work on it", () => {
  const draft = /** @type {import("../../web/js/core/workout.js").EditDraft} */ (
    setWeight(editFrom(PAST), 0, 0, 105)
  );
  const result = finishEdit(draft);
  assert.ok(result.ok);
  assert.equal(result.workout.id, PAST.id);
  assert.equal(result.workout.started_at, PAST.started_at);
  assert.equal(result.workout.ended_at, PAST.ended_at);
  // Set 2 was checked, so it does not follow set 1 (D12).
  assert.deepEqual(result.workout.exercises[0]?.sets, [
    { weight_lb: 105, reps: 10 },
    { weight_lb: 100, reps: 8 },
  ]);
});

test("un-ticking every set of an edit leaves nothing to save", () => {
  let draft = editFrom({ ...PAST, exercises: PAST.exercises.slice(1) });
  draft = /** @type {typeof draft} */ (toggleDone(draft, 0, 0));
  assert.deepEqual(finishEdit(draft), { ok: false, reason: "empty" });
});

test("opening an edit never changes the workout it was opened from", () => {
  const before = JSON.stringify(PAST);
  toggleDone(setWeight(editFrom(PAST), 0, 0, 500), 0, 1);
  assert.equal(JSON.stringify(PAST), before);
});

test("a draft with missing fields or an unreadable date is not usable", () => {
  const draft = editFrom(PAST);
  for (const bad of [
    null,
    { ...draft, ended_at: undefined },
    { ...draft, changed: undefined },
    { ...draft, started_at: "yesterday" },
    { ...draft, exercises: [{}] },
  ]) {
    assert.equal(isEditDraft(bad), false);
  }
});
