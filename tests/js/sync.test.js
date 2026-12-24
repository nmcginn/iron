import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "../../web/js/io/store.js";
import { createSync } from "../../web/js/io/sync.js";

/** @returns {Pick<Storage, "getItem" | "setItem" | "removeItem">} */
function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
  };
}

/** @param {string} id */
function workout(id) {
  return {
    id,
    started_at: "2026-12-18T17:00:00Z",
    ended_at: "2026-12-18T18:00:00Z",
    notes: "",
    exercises: [{ exercise_id: "0007", sets: [{ weight_lb: 25, reps: 10 }] }],
  };
}

/** @param {number | null} status @param {any} [value] */
function reply(status, value) {
  if (status !== null && status >= 200 && status < 300) return { ok: true, value, status };
  const kind =
    status === null ? "offline" : status === 401 ? "auth" : status >= 500 ? "server" : "invalid";
  return { ok: false, error: { kind, message: `m${status}`, status } };
}

/**
 * A sync wired to an in-memory store, scripted PUT replies and a manual timer.
 * @param {(number | null)[]} putStatuses one per PUT; the last repeats
 */
function setup(putStatuses) {
  const store = createStore(memoryStorage(), { warn() {} }, memoryStorage());
  /** @type {string[]} */
  const puts = [];
  /** @type {any[]} */
  const sent = [];
  let statsCalls = 0;
  const api = /** @type {any} */ ({
    putWorkout: async (/** @type {{id: string}} */ w) => {
      puts.push(w.id);
      sent.push(w);
      const status = putStatuses[Math.min(puts.length - 1, putStatuses.length - 1)] ?? null;
      return reply(status, { summary: { workout_id: w.id, volume_lb: 250 } });
    },
    getStats: async () => {
      statsCalls++;
      return reply(200, {
        workouts: 1,
        exercises: { "0007": { last_sets: [{ weight_lb: 25, reps: 10 }] } },
      });
    },
  });
  /** @type {{fn: () => void, ms: number}[]} */
  const timers = [];
  const sync = createSync({
    store,
    api,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => {},
  });
  return { store, sync, puts, sent, timers, statsCalls: () => statsCalls };
}

test("a 2xx removes the workout from the queue and keeps the server's summary", async () => {
  const { store, sync, puts } = setup([200]);
  store.enqueuePending(workout("a"));
  await sync.drain();
  assert.deepEqual(puts, ["a"]);
  assert.deepEqual(store.loadPending(), []);
  assert.equal(sync.summaryFor("a").volume_lb, 250);
});

test("stats are refreshed and cached after a successful save", async () => {
  const { store, sync, statsCalls } = setup([200]);
  store.enqueuePending(workout("a"));
  await sync.drain();
  assert.equal(statsCalls(), 1);
  assert.equal(store.loadStats()?.exercises?.["0007"]?.last_sets?.[0]?.weight_lb, 25);
});

test("nothing is requested when the queue is empty", async () => {
  const { sync, puts, statsCalls } = setup([200]);
  await sync.drain();
  assert.deepEqual(puts, []);
  assert.equal(statsCalls(), 0);
});

test("a 500 keeps the workout queued and retries after 2s, then 4s, then succeeds", async () => {
  const { store, sync, puts, timers } = setup([500, 500, 200]);
  store.enqueuePending(workout("a"));

  await sync.drain();
  assert.equal(store.loadPending().length, 1, "still queued after the first 500");
  assert.equal(timers.at(-1)?.ms, 2000);
  assert.equal(sync.status().retryInMs, 2000);

  timers.at(-1)?.fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(store.loadPending().length, 1, "still queued after the second 500");
  assert.equal(timers.at(-1)?.ms, 4000);

  timers.at(-1)?.fn();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(store.loadPending(), []);
  assert.equal(puts.length, 3, "the same workout was PUT each time (idempotent)");
  assert.deepEqual([...new Set(puts)], ["a"]);
});

test("offline (no response) is retried and flagged offline, never failed", async () => {
  const { store, sync } = setup([null]);
  store.enqueuePending(workout("a"));
  await sync.drain();
  assert.equal(sync.status().offline, true);
  const [item] = store.loadPending();
  assert.equal(item?.failed, undefined);
});

test("an unrecoverable 4xx marks the workout failed, keeps it, and carries on with the next", async () => {
  const { store, sync, puts } = setup([400, 200]);
  store.enqueuePending(workout("bad"));
  store.enqueuePending(workout("good"));
  await sync.drain();
  assert.deepEqual(puts, ["bad", "good"]);
  const left = store.loadPending();
  assert.deepEqual(
    left.map((i) => i.id),
    ["bad"],
  );
  assert.equal(left[0]?.failed?.status, 400);
  assert.equal(left[0]?.workout.exercises[0]?.sets[0]?.reps, 10, "the data is intact");
});

test("a failed workout is not sent again on the next drain", async () => {
  const { store, sync, puts } = setup([400]);
  store.enqueuePending(workout("bad"));
  await sync.drain();
  await sync.drain();
  assert.equal(puts.length, 1);
});

test("401 keeps the queue, does not mark it failed, and schedules no retry", async () => {
  const { store, sync, timers } = setup([401]);
  store.enqueuePending(workout("a"));
  await sync.drain();
  assert.equal(sync.status().signIn, true);
  assert.equal(timers.length, 0);
  assert.equal(store.loadPending()[0]?.failed, undefined);
});

test("two drains at once send each workout once", async () => {
  const { store, sync, puts } = setup([200]);
  store.enqueuePending(workout("a"));
  await Promise.all([sync.drain(), sync.drain()]);
  assert.deepEqual(puts, ["a"]);
});

test("a workout queued while a drain is running is still sent", async () => {
  const { store, sync, puts } = setup([200]);
  store.enqueuePending(workout("a"));
  const first = sync.drain();
  store.enqueuePending(workout("b"));
  await sync.drain();
  await first;
  assert.deepEqual(puts.sort(), ["a", "b"]);
  assert.deepEqual(store.loadPending(), []);
});

test("listeners hear about status changes until they unsubscribe", async () => {
  const { store, sync } = setup([200]);
  let calls = 0;
  const off = sync.subscribe(() => calls++);
  store.enqueuePending(workout("a"));
  await sync.drain();
  assert.ok(calls > 0);
  const seen = calls;
  off();
  store.enqueuePending(workout("b"));
  await sync.drain();
  assert.equal(calls, seen);
});

test("a successful save forgets the cached summary view of that workout, so an edit can't show old numbers", async () => {
  const { store, sync } = setup([200]);
  const stale = {
    headline: "old",
    isRecord: false,
    volumeLb: 1,
    comparison: "",
    totals: { duration: "", sets: "", reps: "" },
    records: [],
    firsts: [],
    perExercise: [],
    exerciseIds: [],
    fun: null,
  };
  store.saveSummaryView("a", stale);
  store.saveSummaryView("other", stale);
  store.enqueuePending(workout("a"));
  await sync.drain();
  assert.equal(store.loadSummaryView("a"), null);
  store.saveSummaryView("other", stale);
  assert.equal(store.loadSummaryView("other")?.headline, "old");
});

for (const [status, what] of /** @type {[number, string][]} */ ([
  [200, "saved"],
  [400, "refused"],
])) {
  test(`an edit queued while an older copy of the same workout is being ${what} is still sent`, async () => {
    const { store, sync, sent, puts } = setup([status, 200]);
    store.enqueuePending(workout("a"));
    const first = sync.drain(); // the old copy is now on its way to the server
    store.enqueuePending({ ...workout("a"), notes: "edited" });
    await first;
    assert.deepEqual(puts, ["a", "a"]);
    assert.equal(sent[1]?.notes, "edited");
    assert.deepEqual(store.loadPending(), []);
  });
}

test("onSaved hears about each workout the server accepted, after it has left the queue", async () => {
  const { store, sync } = setup([400, 200]);
  /** @type {[string, number][]} */
  const heard = [];
  const off = sync.onSaved((id) => heard.push([id, store.loadPending().length]));
  store.enqueuePending(workout("bad"));
  store.enqueuePending(workout("good"));
  await sync.drain();
  assert.deepEqual(heard, [["good", 1]], "only the refused one is left in the queue");
  off();
  store.enqueuePending(workout("later"));
  await sync.drain();
  assert.equal(heard.length, 1);
});
