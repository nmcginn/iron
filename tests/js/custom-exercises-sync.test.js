import assert from "node:assert/strict";
import { test } from "node:test";
import { createCustomExercises } from "../../web/js/io/custom-exercises.js";
import { createStore } from "../../web/js/io/store.js";

/** @typedef {import("../../web/js/core/custom-exercises.js").CustomExercise} CustomExercise */

/** @param {string} id @param {string} [name] @returns {CustomExercise} */
const squat = (id, name = "Belt Squat") => ({
  id,
  name,
  equipment: "cable",
  primary: ["quads"],
  secondary: [],
});

/** @param {number | null} status */
const failure = (status) => ({
  ok: false,
  error: { kind: status === null ? "offline" : "server", message: "", status },
});

/** A phone and a server that answers each PUT with the next status (the last repeats).
 * @param {{puts?: (number | null)[], server?: CustomExercise[]}} [opts] */
function setup({ puts = [200], server = [] } = {}) {
  const data = new Map();
  const storage = {
    full: false,
    getItem: (/** @type {string} */ k) => data.get(k) ?? null,
    setItem(/** @type {string} */ k, /** @type {string} */ v) {
      if (this.full) throw new DOMException("full", "QuotaExceededError");
      data.set(k, v);
    },
    removeItem: (/** @type {string} */ k) => void data.delete(k),
  };
  const remote = new Map(server.map((e) => [e.id, e]));
  /** @type {string[]} */
  const calls = [];
  /** @type {{fn: () => void, ms: number}[]} */
  const timers = [];
  let sent = 0;
  const online = { list: true, delete: true };
  /** @type {(() => void) | null} */
  let duringPut = null;
  const api = /** @type {any} */ ({
    listCustomExercises: async () => {
      calls.push("list");
      return online.list
        ? { ok: true, status: 200, value: { items: [...remote.values()] } }
        : failure(null);
    },
    putCustomExercise: async (/** @type {CustomExercise} */ e) => {
      calls.push(`put ${e.id} ${e.name}`);
      const status = puts[Math.min(sent++, puts.length - 1)] ?? null;
      await Promise.resolve();
      duringPut?.();
      duringPut = null;
      if (status !== 200) return failure(status);
      remote.set(e.id, e);
      return { ok: true, status, value: e };
    },
    deleteCustomExercise: async (/** @type {string} */ id) => {
      calls.push(`delete ${id}`);
      if (!online.delete) return failure(null);
      remote.delete(id);
      return { ok: true, status: 204, value: null };
    },
  });
  const store = createStore(storage, { warn() {} });
  const mine = createCustomExercises({
    store,
    api,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => {},
  });
  let changes = 0;
  mine.subscribe(() => changes++);
  return {
    mine,
    store,
    storage,
    remote,
    calls,
    timers,
    online,
    changes: () => changes,
    unsaved: () => store.loadSettings()?.unsaved_exercise_ids ?? [],
    names: () => mine.all().map((e) => e.name),
    onNextPut: (/** @type {() => void} */ fn) => {
      duringPut = fn;
    },
  };
}

test("a new exercise is usable at once, then saved to the server", async () => {
  const t = setup();
  assert.deepEqual(t.mine.save(squat("c_1")), { ok: true });
  assert.deepEqual(t.names(), ["Belt Squat"], "before any reply");
  assert.deepEqual(t.unsaved(), ["c_1"]);
  await t.mine.sync();
  assert.deepEqual([...t.remote.keys()], ["c_1"]);
  assert.deepEqual(t.unsaved(), []);
  assert.equal(t.changes(), 1, "being saved changes nothing on screen");
});

test("on a new phone, the exercises come from the server", async () => {
  const t = setup({ server: [squat("c_1")] });
  await t.mine.sync();
  assert.deepEqual(t.names(), ["Belt Squat"]);
  assert.equal(t.changes(), 1);
  await t.mine.sync();
  assert.equal(t.changes(), 1, "nothing new, so nobody redraws");
});

test("offline, an exercise stays on the phone and is retried until it is saved", async () => {
  const t = setup({ puts: [null, 500, 200] });
  t.mine.save(squat("c_1"));
  await t.mine.sync(); // save's own try, then this one
  assert.deepEqual(t.names(), ["Belt Squat"]);
  assert.deepEqual(t.unsaved(), ["c_1"]);
  assert.deepEqual(
    t.timers.map((x) => x.ms),
    [2000, 4000],
  );
  t.timers.at(-1)?.fn();
  await t.mine.sync();
  assert.deepEqual(t.unsaved(), []);
  assert.deepEqual([...t.remote.keys()], ["c_1"]);
});

test("a fetch that fails keeps what the phone knows", async () => {
  const t = setup({ server: [squat("c_1")] });
  await t.mine.sync();
  t.online.list = false;
  await t.mine.sync();
  assert.deepEqual(t.names(), ["Belt Squat"]);
});

test("a change made while the last one was being saved is sent too", async () => {
  const t = setup();
  t.onNextPut(() => t.mine.save(squat("c_1", "Renamed")));
  t.mine.save(squat("c_1"));
  await t.mine.sync();
  assert.equal(t.remote.get("c_1")?.name, "Renamed");
  assert.deepEqual(t.names(), ["Renamed"]);
  assert.deepEqual(t.unsaved(), []);
});

test("one the server refuses stays on the phone, isn't asked again, and doesn't block the next", async () => {
  const t = setup({ puts: [400, 200] });
  t.mine.save(squat("c_bad", "Bad"));
  t.mine.save(squat("c_good", "Good"));
  await t.mine.sync();
  await t.mine.sync();
  assert.deepEqual(t.names().sort(), ["Bad", "Good"]);
  assert.deepEqual([...t.remote.keys()], ["c_good"]);
  assert.equal(t.calls.filter((c) => c.startsWith("put c_bad")).length, 1);
  assert.deepEqual(t.timers, []);
});

test("signed out, it waits without retrying and is sent after signing in", async () => {
  const t = setup({ puts: [401, 200] });
  t.mine.save(squat("c_1"));
  await Promise.resolve();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(t.timers, []);
  assert.deepEqual(t.unsaved(), ["c_1"]);
  await t.mine.sync();
  assert.deepEqual(t.unsaved(), []);
});

test("a delete waits for a save on its way, so the save can't bring the exercise back", async () => {
  const t = setup();
  t.mine.save(squat("c_1"));
  assert.deepEqual(await t.mine.remove("c_1"), { ok: true });
  await t.mine.sync();
  assert.deepEqual(t.calls.slice(0, 3), ["put c_1 Belt Squat", "list", "delete c_1"]);
  assert.deepEqual(t.names(), []);
  assert.equal(t.remote.size, 0);
});

test("a delete that can't reach the server leaves the exercise where it was", async () => {
  const t = setup({ server: [squat("c_1")] });
  await t.mine.sync();
  t.online.delete = false;
  const res = await t.mine.remove("c_1");
  assert.equal(res.ok, false);
  assert.deepEqual(t.names(), ["Belt Squat"]);
});

test("a full phone is reported, and nothing is sent that the phone couldn't keep", async () => {
  const t = setup();
  t.storage.full = true;
  const saved = t.mine.save(squat("c_1"));
  assert.equal(saved.ok, false);
  await t.mine.sync();
  assert.deepEqual(t.calls, ["list"]);
});
