import assert from "node:assert/strict";
import { test } from "node:test";
import { addExercise, editFrom, newWorkout, toggleDone } from "../../web/js/core/workout.js";
import { createStore, KEYS } from "../../web/js/io/store.js";

/** An in-memory Storage that can be told to fail, like a full or blocked browser storage. */
function fakeStorage(/** @type {Record<string, string>} */ initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    failWrites: false,
    getItem(/** @type {string} */ k) {
      return data.has(k) ? (data.get(k) ?? null) : null;
    },
    setItem(/** @type {string} */ k, /** @type {string} */ v) {
      if (this.failWrites) throw new DOMException("full", "QuotaExceededError");
      data.set(k, String(v));
    },
    removeItem(/** @type {string} */ k) {
      data.delete(k);
    },
  };
}

/** @returns {{warn: (...a: unknown[]) => void, warnings: unknown[][]}} */
function quietLog() {
  /** @type {unknown[][]} */
  const warnings = [];
  return { warn: (...a) => void warnings.push(a), warnings };
}

const NOW = Date.UTC(2026, 11, 18, 17, 0, 0);
const active = toggleDone(addExercise(newWorkout({ id: "w1", now: NOW }), "0007", null), 0, 0);
const finished = (/** @type {string} */ id) => ({
  id,
  started_at: "2026-12-18T17:00:00Z",
  ended_at: "2026-12-18T18:00:00Z",
  notes: "",
  exercises: [{ exercise_id: "0007", sets: [{ weight_lb: 25, reps: 10 }] }],
});

test("the in-progress workout round-trips through storage exactly, check state included", () => {
  const store = createStore(fakeStorage(), quietLog());
  assert.deepEqual(store.saveActive(active), { ok: true });
  assert.deepEqual(store.loadActive(), active);
  assert.equal(store.loadActive()?.exercises[0]?.sets[0]?.done, true);
});

test("keys are versioned the way CLAUDE.md says", () => {
  const storage = fakeStorage();
  const store = createStore(storage, quietLog());
  store.saveActive(active);
  store.enqueuePending(finished("p1"));
  store.saveStats({ exercises: {} });
  assert.deepEqual([...storage.data.keys()].sort(), [
    "tetsu.active.v1",
    "tetsu.pending.v1",
    "tetsu.stats.v1",
  ]);
});

test("with nothing stored, there is no active workout, no queue and no stats", () => {
  const store = createStore(fakeStorage(), quietLog());
  assert.equal(store.loadActive(), null);
  assert.deepEqual(store.loadPending(), []);
  assert.equal(store.loadStats(), null);
});

test("clearing the active workout removes it", () => {
  const store = createStore(fakeStorage(), quietLog());
  store.saveActive(active);
  assert.deepEqual(store.clearActive(), { ok: true });
  assert.equal(store.loadActive(), null);
});

test("corrupt JSON gives the empty value, warns, and never throws", () => {
  const log = quietLog();
  const store = createStore(
    fakeStorage({ [KEYS.active]: "{not json", [KEYS.pending]: "[[[", [KEYS.stats]: "oops" }),
    log,
  );
  assert.equal(store.loadActive(), null);
  assert.deepEqual(store.loadPending(), []);
  assert.equal(store.loadStats(), null);
  assert.equal(log.warnings.length, 3);
});

test("valid JSON of the wrong shape is treated as corrupt", () => {
  const store = createStore(
    fakeStorage({
      [KEYS.active]: JSON.stringify({ id: "w1", exercises: 5 }),
      [KEYS.pending]: JSON.stringify({ not: "an array" }),
      [KEYS.stats]: JSON.stringify([1, 2]),
    }),
    quietLog(),
  );
  assert.equal(store.loadActive(), null);
  assert.deepEqual(store.loadPending(), []);
  assert.equal(store.loadStats(), null);
});

test("a corrupt active workout is copied aside before the next save overwrites it", () => {
  const storage = fakeStorage({ [KEYS.active]: '{"id":"w1","exercises":[{"truncated' });
  const store = createStore(storage, quietLog());
  assert.equal(store.loadActive(), null);
  store.saveActive(active);
  assert.equal(storage.getItem("tetsu.active-corrupt.v1"), '{"id":"w1","exercises":[{"truncated');
  assert.deepEqual(store.loadActive(), active);
});

test("a second corrupt blob does not overwrite the first copy", () => {
  const storage = fakeStorage({ [KEYS.pending]: "first" });
  const store = createStore(storage, quietLog());
  store.loadPending();
  storage.setItem(KEYS.pending, "second");
  store.loadPending();
  assert.equal(storage.getItem(KEYS.pendingCorrupt), "first");
});

test("one bad pending entry sets the whole queue aside rather than silently losing a good one", () => {
  const good = { id: "p1", workout: finished("p1") };
  const storage = fakeStorage({ [KEYS.pending]: JSON.stringify([good, { id: "p2" }]) });
  const store = createStore(storage, quietLog());
  assert.deepEqual(store.loadPending(), []);
  assert.ok(storage.getItem(KEYS.pendingCorrupt)?.includes('"p1"'));
});

test("enqueue is idempotent by id: a second enqueue replaces the first and clears failed", () => {
  const store = createStore(fakeStorage(), quietLog());
  store.enqueuePending(finished("p1"));
  store.markPending("p1", { failed: { status: 400, message: "bad" } });
  store.enqueuePending({ ...finished("p1"), notes: "edited" });
  const queue = store.loadPending();
  assert.equal(queue.length, 1);
  assert.equal(queue[0]?.workout.notes, "edited");
  assert.equal(queue[0]?.failed, undefined);
});

test("the queue keeps workouts in the order they were finished", () => {
  const store = createStore(fakeStorage(), quietLog());
  for (const id of ["p1", "p2", "p3"]) store.enqueuePending(finished(id));
  assert.deepEqual(
    store.loadPending().map((p) => p.id),
    ["p1", "p2", "p3"],
  );
});

test("marking a workout failed keeps it queued with its error", () => {
  const store = createStore(fakeStorage(), quietLog());
  store.enqueuePending(finished("p1"));
  store.markPending("p1", { failed: { status: 400, message: "Weight must be 0 to 1000." } });
  assert.deepEqual(store.loadPending()[0]?.failed, {
    status: 400,
    message: "Weight must be 0 to 1000.",
  });
  assert.deepEqual(store.loadPending()[0]?.workout, finished("p1"));
});

test("marking or removing an id that isn't queued is harmless", () => {
  const store = createStore(fakeStorage(), quietLog());
  store.enqueuePending(finished("p1"));
  assert.deepEqual(store.markPending("nope", { failed: null }), { ok: true });
  assert.deepEqual(store.removePending("nope"), { ok: true });
  assert.equal(store.loadPending().length, 1);
});

test("removing a pending workout leaves the others", () => {
  const store = createStore(fakeStorage(), quietLog());
  store.enqueuePending(finished("p1"));
  store.enqueuePending(finished("p2"));
  store.removePending("p1");
  assert.deepEqual(
    store.loadPending().map((p) => p.id),
    ["p2"],
  );
});

test("finishing moves the workout into the queue before clearing the active slot", () => {
  const storage = fakeStorage();
  const store = createStore(storage, quietLog());
  store.saveActive(active);
  /** @type {string[]} */
  const order = [];
  const watch = {
    ...storage,
    getItem: storage.getItem.bind(storage),
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => {
      order.push(`set ${k}`);
      storage.setItem(k, v);
    },
    removeItem: (/** @type {string} */ k) => {
      order.push(`remove ${k}`);
      storage.removeItem(k);
    },
  };
  const result = createStore(watch, quietLog()).finishToPending(finished("w1"));
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(order, [`set ${KEYS.pending}`, `remove ${KEYS.active}`]);
  assert.equal(store.loadActive(), null);
  assert.equal(store.loadPending()[0]?.id, "w1");
});

test("if the queue can't be written, finishing keeps the active workout", () => {
  const storage = fakeStorage();
  const store = createStore(storage, quietLog());
  store.saveActive(active);
  storage.failWrites = true;
  const result = store.finishToPending(finished("w1"));
  assert.equal(result.ok, false);
  assert.deepEqual(store.loadActive(), active);
});

test("a full storage is reported, with words for a person, instead of being swallowed", () => {
  const storage = fakeStorage();
  storage.failWrites = true;
  const result = createStore(storage, quietLog()).saveActive(active);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && /storage is full or blocked/.test(result.error.message));
  assert.ok(!result.ok && result.error.kind === "storage");
});

test("a store with no storage at all (blocked by the browser) degrades instead of throwing", () => {
  const store = createStore(null, quietLog());
  assert.equal(store.loadActive(), null);
  assert.deepEqual(store.loadPending(), []);
  assert.equal(store.saveActive(active).ok, false);
  assert.equal(store.enqueuePending(finished("p1")).ok, false);
});

test("a storage whose reads throw degrades the same way", () => {
  const throwing = {
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {},
    removeItem() {},
  };
  const store = createStore(throwing, quietLog());
  assert.equal(store.loadActive(), null);
  assert.deepEqual(store.loadPending(), []);
  assert.equal(store.loadStats(), null);
});

test("stats round-trip, so pre-fill works offline", () => {
  const store = createStore(fakeStorage(), quietLog());
  const stats = {
    workouts: 1,
    exercises: { "0007": { last_sets: [{ weight_lb: 25, reps: 12 }] } },
  };
  store.saveStats(stats);
  assert.deepEqual(store.loadStats(), stats);
});

test("methods work when destructured, as UI code will use them", () => {
  const { saveActive, loadActive } = createStore(fakeStorage(), quietLog());
  saveActive(active);
  assert.deepEqual(loadActive(), active);
});

const view = {
  headline: "Workout saved",
  isRecord: false,
  volumeLb: 420,
  comparison: "Nothing to compare against yet. This is your first benchmark.",
  totals: { duration: "45m", sets: "2 sets", reps: "20 reps" },
  records: [],
  firsts: ["Cable Lateral Raise"],
  perExercise: [],
  exerciseIds: ["0178"],
  fun: "about 28 bowling balls",
};

test("the summary view is cached per workout for the session, and only the latest", () => {
  const session = fakeStorage();
  const store = createStore(fakeStorage(), quietLog(), session);
  assert.equal(store.loadSummaryView("a"), null);
  store.saveSummaryView("a", view);
  assert.deepEqual(store.loadSummaryView("a"), view);
  assert.equal(store.loadSummaryView("b"), null, "another workout's summary is never shown");
  store.saveSummaryView("b", { ...view, volumeLb: 1 });
  assert.equal(store.loadSummaryView("a"), null);
  assert.equal(store.loadSummaryView("b")?.volumeLb, 1);
});

test("clearing the summary view only forgets that workout", () => {
  const store = createStore(fakeStorage(), quietLog(), fakeStorage());
  store.saveSummaryView("a", view);
  store.clearSummaryView("b");
  assert.deepEqual(store.loadSummaryView("a"), view);
  store.clearSummaryView("a");
  assert.equal(store.loadSummaryView("a"), null);
});

test("changing the unit forgets the cached summary, whichever workout it is", () => {
  const session = fakeStorage();
  const storage = fakeStorage();
  const store = createStore(storage, quietLog(), session);
  store.saveActive(active);
  store.saveSummaryView("a", view);
  store.clearSummaryViews();
  assert.equal(store.loadSummaryView("a"), null);
  assert.equal(session.data.size, 0);
  assert.deepEqual(store.loadActive(), active);
  createStore(storage, quietLog()).clearSummaryViews(); // no sessionStorage: must not throw
});

test("a corrupt or foreign cached summary is ignored, never thrown", () => {
  const session = fakeStorage({ "tetsu.summary.v2": "{not json" });
  const store = createStore(fakeStorage(), quietLog(), session);
  assert.equal(store.loadSummaryView("a"), null);
  session.data.set("tetsu.summary.v2", JSON.stringify({ id: "a", view: { headline: 3 } }));
  assert.equal(store.loadSummaryView("a"), null);
  store.clearSummaryView("a"); // unreadable: must not throw
});

test("a summary cached before the muscle map existed is fetched again, not shown without it", () => {
  const { exerciseIds: _ids, ...old } = view;
  const session = fakeStorage({ "tetsu.summary.v1": JSON.stringify({ id: "a", view: old }) });
  const store = createStore(fakeStorage(), quietLog(), session);
  assert.equal(store.loadSummaryView("a"), null, "a leftover v1 key");
  session.data.set("tetsu.summary.v2", JSON.stringify({ id: "a", view: old }));
  assert.equal(store.loadSummaryView("a"), null, "the old shape under the new key");
});

test("a blocked or full sessionStorage never breaks the summary", () => {
  const session = fakeStorage();
  session.failWrites = true;
  const log = quietLog();
  const store = createStore(fakeStorage(), log, session);
  store.saveSummaryView("a", view);
  assert.equal(store.loadSummaryView("a"), null);
  assert.equal(log.warnings.length, 1);
  const none = createStore(fakeStorage(), quietLog());
  none.saveSummaryView("a", view);
  assert.equal(none.loadSummaryView("a"), null);
});

test("an edit draft survives a reload and never touches the workout in progress", () => {
  const storage = fakeStorage();
  const store = createStore(storage, quietLog());
  store.saveActive(active);
  const draft = { ...editFrom(finished("old")), changed: true };
  store.saveEditing(draft);
  const reloaded = createStore(storage, quietLog());
  assert.deepEqual(reloaded.loadEditing(), draft);
  assert.deepEqual(reloaded.loadActive(), active);
  reloaded.clearEditing();
  assert.equal(reloaded.loadEditing(), null);
  assert.deepEqual(reloaded.loadActive(), active);
});

test("a corrupt edit draft reads as none and a copy is kept", () => {
  const storage = fakeStorage({ [KEYS.editing]: '{"id":"old","exer' });
  const store = createStore(storage, quietLog());
  assert.equal(store.loadEditing(), null);
  assert.equal(storage.data.get(KEYS.editingCorrupt), '{"id":"old","exer');
});

test("saving an edit queues it before the draft goes, and a full storage keeps the draft", () => {
  const storage = fakeStorage();
  const store = createStore(storage, quietLog());
  const draft = { ...editFrom(finished("old")), changed: true };
  store.saveEditing(draft);
  storage.failWrites = true;
  assert.equal(store.editToPending(finished("old")).ok, false);
  assert.deepEqual(store.loadEditing(), draft);
  storage.failWrites = false;
  assert.equal(store.editToPending(finished("old")).ok, true);
  assert.equal(store.loadEditing(), null);
  assert.equal(store.loadPending()[0]?.id, "old");
});

test("custom exercises survive a reload, and corrupt settings read as none without a crash", () => {
  const storage = fakeStorage();
  const store = createStore(storage, quietLog());
  assert.equal(store.loadSettings(), null);
  const settings = {
    custom_exercises: [
      {
        id: "c_1",
        name: "Belt Squat",
        equipment: "cable",
        primary: [/** @type {const} */ ("quads")],
        secondary: [],
      },
    ],
    unsaved_exercise_ids: ["c_1"],
  };
  assert.deepEqual(store.saveSettings(settings), { ok: true });
  assert.deepEqual(createStore(storage, quietLog()).loadSettings(), settings);
  assert.equal(KEYS.settings, "tetsu.settings.v1");
  for (const bad of ["{not json", "[]", "null", '{"custom_exercises":[{"id":"c_1"}]}']) {
    storage.data.set(KEYS.settings, bad);
    assert.equal(store.loadSettings(), null, bad);
  }
});

test("preferences and the rest being counted round-trip, and the rest can be cleared", () => {
  const storage = fakeStorage();
  const store = createStore(storage, quietLog());
  assert.deepEqual(store.loadPrefs(), { rest_s: 90, unit: "lb" });
  assert.equal(store.loadRest(), null);
  const rest = { workout_id: "w1", started_at_ms: NOW, rest_s: 60 };
  assert.deepEqual(store.savePrefs({ rest_s: 60, unit: "kg" }), { ok: true });
  assert.deepEqual(store.saveRest(rest), { ok: true });
  assert.deepEqual(store.loadPrefs(), { rest_s: 60, unit: "kg" });
  assert.deepEqual(store.loadRest(), rest);
  assert.deepEqual([...storage.data.keys()].sort(), ["tetsu.prefs.v1", "tetsu.rest.v1"]);
  assert.deepEqual(store.clearRest(), { ok: true });
  assert.equal(store.loadRest(), null);
});

test("corrupt preferences or a corrupt rest give the default, and no copy is kept", () => {
  const storage = fakeStorage({ [KEYS.prefs]: "{oops", [KEYS.rest]: '{"workout_id":"w1"}' });
  const store = createStore(storage, quietLog());
  assert.deepEqual(store.loadPrefs(), { rest_s: 90, unit: "lb" });
  assert.equal(store.loadRest(), null);
  assert.equal(storage.data.size, 2);
});

test("routines survive a reload, and corrupt ones never touch the active workout or the queue", () => {
  const storage = fakeStorage();
  const log = quietLog();
  const store = createStore(storage, log);
  assert.equal(store.loadRoutines(), null);
  const routines = {
    routines: [{ id: "r1", name: "Push day", exercise_ids: ["0025", "c_1"] }],
    unsaved_routine_ids: ["r1"],
  };
  assert.deepEqual(store.saveRoutines(routines), { ok: true });
  assert.deepEqual(createStore(storage, log).loadRoutines(), routines);
  assert.equal(KEYS.routines, "tetsu.routines.v1");

  store.saveActive(active);
  store.enqueuePending(finished("p1"));
  for (const bad of ["{not json", "[]", "null", '{"routines":[{"id":"r1"}]}']) {
    storage.data.set(KEYS.routines, bad);
    const others = [...storage.data].filter(([k]) => k !== KEYS.routines);
    assert.equal(store.loadRoutines(), null, bad);
    assert.deepEqual(store.saveRoutines(routines), { ok: true }, "the next save repairs it");
    assert.deepEqual(
      [...storage.data].filter(([k]) => k !== KEYS.routines),
      others,
    );
    assert.deepEqual(store.loadActive(), active);
    assert.equal(store.loadPending()[0]?.id, "p1");
  }
});

test("someone else signing in starts clean, and each person gets their own things back", () => {
  const storage = fakeStorage();
  const store = createStore(storage, quietLog());
  store.switchTo("alice");
  store.enqueuePending(finished("p1"));
  store.saveActive(active);
  store.saveStats({ exercises: {} });
  store.saveRoutines({ routines: [], unsaved_routine_ids: [] });
  store.savePrefs({ rest_s: 60, unit: "kg" });

  assert.deepEqual(store.switchTo("bob"), { ok: true });
  assert.deepEqual(store.loadPending(), []);
  assert.equal(store.loadActive(), null);
  assert.equal(store.loadStats(), null);
  assert.equal(store.loadRoutines(), null);
  assert.deepEqual(store.loadPrefs(), { rest_s: 60, unit: "kg" }, "these belong to the phone");
  store.enqueuePending(finished("p2"));

  store.switchTo("alice");
  assert.deepEqual(
    store.loadPending().map((i) => i.id),
    ["p1"],
  );
  assert.deepEqual(store.loadActive(), active);
  store.switchTo("bob");
  assert.deepEqual(
    store.loadPending().map((i) => i.id),
    ["p2"],
  );
});

test("the same person signing in again keeps everything where it is", () => {
  const store = createStore(fakeStorage(), quietLog());
  store.switchTo("alice");
  store.enqueuePending(finished("p1"));
  store.switchTo("alice");
  assert.equal(store.loadPending().length, 1);
});

test("what was on the phone before owners were noted goes to the first person seen", () => {
  const store = createStore(fakeStorage(), quietLog());
  store.enqueuePending(finished("p1"));
  store.switchTo("alice");
  assert.equal(store.loadPending().length, 1);
});

test("a phone too full to set someone's things aside leaves them alone and says so", () => {
  const storage = fakeStorage();
  const store = createStore(storage, quietLog());
  store.switchTo("alice");
  store.enqueuePending(finished("p1"));
  storage.failWrites = true;
  assert.equal(store.switchTo("bob").ok, false);
  assert.equal(store.loadPending().length, 1);
  storage.failWrites = false;
  store.switchTo("alice");
  assert.equal(store.loadPending().length, 1);
});
