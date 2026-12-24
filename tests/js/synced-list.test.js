// The rules both lists on the phone share (core/synced-list.js, io/synced-list.js), run once for
// each kind of item, so a routine can't come to behave differently from a custom exercise.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  customExercisesFrom,
  exerciseList,
  NO_SETTINGS,
} from "../../web/js/core/custom-exercises.js";
import { NO_ROUTINES, routineList, routinesFrom } from "../../web/js/core/routines.js";
import { createCustomExercises } from "../../web/js/io/custom-exercises.js";
import { createRoutines } from "../../web/js/io/routines.js";
import { createStore, KEYS } from "../../web/js/io/store.js";

/** @typedef {{id: string, name: string}} Named */

const KINDS = [
  {
    kind: "custom exercises",
    rules: /** @type {any} */ (exerciseList),
    empty: NO_SETTINGS,
    fields: ["custom_exercises", "unsaved_exercise_ids"],
    key: KEYS.settings,
    from: customExercisesFrom,
    create: /** @type {any} */ (createCustomExercises),
    methods: ["listCustomExercises", "putCustomExercise", "deleteCustomExercise"],
    make: (/** @type {string} */ n, name = "Belt Squat") => ({
      id: `c_${n}`,
      name,
      equipment: "cable",
      primary: ["quads"],
      secondary: [],
    }),
  },
  {
    kind: "routines",
    rules: /** @type {any} */ (routineList),
    empty: NO_ROUTINES,
    fields: ["routines", "unsaved_routine_ids"],
    key: KEYS.routines,
    from: routinesFrom,
    create: /** @type {any} */ (createRoutines),
    methods: ["listRoutines", "putRoutine", "deleteRoutine"],
    make: (/** @type {string} */ n, name = "Push day") => ({
      id: `r-${n}`,
      name,
      exercise_ids: ["0025", "c_1"],
    }),
  },
];

/** @param {number | null} status */
const failure = (status) => ({
  ok: false,
  error: { kind: status === null ? "offline" : "server", message: "", status },
});

for (const { kind, rules, empty, fields, key, from, create, methods, make } of KINDS) {
  const [itemsField = "", unsavedField = ""] = fields;
  const [listMethod = "", putMethod = "", deleteMethod = ""] = methods;

  /** @param {any} stored @returns {string[]} */
  const unsavedIn = (stored) => stored[unsavedField];
  /** @param {any} stored @returns {Record<string, string>} */
  const namesIn = (stored) =>
    Object.fromEntries(rules.items(stored).map((/** @type {Named} */ e) => [e.id, e.name]));

  test(`${kind}: a new one is kept and has to be sent; saving it twice keeps one`, () => {
    const once = rules.add(empty, make("1"));
    assert.deepEqual(once, { [itemsField]: [make("1")], [unsavedField]: [make("1").id] });
    const twice = rules.add(once, make("1", "Renamed"));
    assert.deepEqual(twice, {
      [itemsField]: [make("1", "Renamed")],
      [unsavedField]: [make("1").id],
    });
    assert.deepEqual(rules.items(once), [make("1")], "the input is not changed");
    assert.deepEqual(rules.remove(twice, make("1").id), empty);
  });

  test(`${kind}: once the server has one there is nothing to send, unless it changed meanwhile`, () => {
    const kept = rules.add(empty, make("1"));
    const saved = rules.markSaved(kept, make("1"));
    assert.deepEqual(unsavedIn(saved), []);
    assert.equal(rules.items(saved), rules.items(kept), "so no screen redraws");
    const changed = rules.add(kept, make("1", "Renamed"));
    assert.deepEqual(unsavedIn(rules.markSaved(changed, make("1"))), [make("1").id]);
  });

  test(`${kind}: what is sent next is never one the server refused`, () => {
    const both = rules.add(rules.add(empty, make("1")), make("2"));
    assert.equal(rules.nextUnsaved(both, new Set())?.id, make("1").id);
    assert.equal(rules.nextUnsaved(both, new Set([make("1").id]))?.id, make("2").id);
    assert.equal(rules.nextUnsaved(rules.markSaved(both, make("1")), new Set())?.id, make("2").id);
    assert.equal(rules.nextUnsaved(empty, new Set()), undefined);
  });

  test(`${kind}: the server's list replaces ours but never drops what it hasn't been told yet`, () => {
    let s = rules.markSaved(rules.add(empty, make("old")), make("old"));
    s = rules.add(s, make("new"));
    s = rules.add(s, make("edited", "New Name"));
    const after = rules.withFetched(s, [make("edited", "Old Name"), make("other", "Theirs")]);
    assert.deepEqual(namesIn(after), {
      [make("other").id]: "Theirs", // made on another phone
      [make("new").id]: make("new").name, // not sent yet
      [make("edited").id]: "New Name", // our change is newer than the server's copy
      // "old" was deleted on another phone
    });
    assert.deepEqual(unsavedIn(after), [make("new").id, make("edited").id]);
  });

  test(`${kind}: a fetch that changes nothing gives back the same object, whatever the order`, () => {
    let s = empty;
    for (const e of [make("1"), make("2")]) s = rules.markSaved(rules.add(s, e), e);
    assert.equal(rules.withFetched(s, [make("2"), make("1")]), s);
    assert.notEqual(rules.withFetched(s, [make("2")]), s);
    assert.notEqual(rules.withFetched(s, [make("2"), make("1", "Renamed")]), s);
  });

  test(`${kind}: only what the app can use is taken from the server's reply`, () => {
    assert.deepEqual(from(undefined), [], "a server older than this app");
    assert.deepEqual(from({}), []);
    const shuffled = Object.fromEntries(Object.entries(make("1")).reverse());
    const reply = [{ added_later: true, ...shuffled }, { id: make("2").id }, null, "x"];
    assert.equal(JSON.stringify(from(reply)), JSON.stringify([make("1")]), "in our field order");
  });

  /** A phone and a server that answers each PUT with the next status (the last repeats).
   * @param {{puts?: (number | null)[], server?: Named[]}} [opts] */
  const setup = ({ puts = [200], server = [] } = {}) => {
    /** @type {Map<string, string>} */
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
    const api = {
      [listMethod]: async () => {
        calls.push("list");
        return online.list
          ? { ok: true, status: 200, value: { items: [...remote.values()] } }
          : failure(null);
      },
      [putMethod]: async (/** @type {Named} */ e) => {
        calls.push(`put ${e.id} ${e.name}`);
        const status = puts[Math.min(sent++, puts.length - 1)] ?? null;
        await Promise.resolve();
        duringPut?.();
        duringPut = null;
        if (status !== 200) return failure(status);
        remote.set(e.id, e);
        return { ok: true, status, value: e };
      },
      [deleteMethod]: async (/** @type {string} */ id) => {
        calls.push(`delete ${id}`);
        if (!online.delete) return failure(null);
        remote.delete(id);
        return { ok: true, status: 204, value: null };
      },
    };
    const mine = create({
      store: createStore(storage, { warn() {} }),
      api,
      setTimer: (/** @type {() => void} */ fn, /** @type {number} */ ms) => timers.push({ fn, ms }),
      clearTimer: () => {},
    });
    let changes = 0;
    mine.subscribe(() => changes++);
    return {
      mine,
      storage,
      remote,
      calls,
      timers,
      online,
      changes: () => changes,
      unsaved: () => unsavedIn(JSON.parse(data.get(key) ?? JSON.stringify(empty))),
      names: () => mine.all().map((/** @type {Named} */ e) => e.name),
      onNextPut: (/** @type {() => void} */ fn) => {
        duringPut = fn;
      },
    };
  };

  test(`${kind}: a new one is there at once, then saved to the server`, async () => {
    const t = setup();
    assert.deepEqual(t.mine.save(make("1", "Mine")), { ok: true });
    assert.deepEqual(t.names(), ["Mine"], "before any reply");
    assert.deepEqual(t.unsaved(), [make("1").id]);
    await t.mine.sync();
    assert.deepEqual([...t.remote.keys()], [make("1").id]);
    assert.deepEqual(t.unsaved(), []);
    assert.equal(t.changes(), 1, "being saved changes nothing on screen");
  });

  test(`${kind}: on a new phone they come from the server`, async () => {
    const t = setup({ server: [make("1", "Mine")] });
    await t.mine.sync();
    assert.deepEqual(t.names(), ["Mine"]);
    await t.mine.sync();
    assert.equal(t.changes(), 1, "nothing new, so nobody redraws");
    t.online.list = false;
    await t.mine.sync();
    assert.deepEqual(t.names(), ["Mine"], "a fetch that fails keeps what the phone knows");
  });

  test(`${kind}: offline, one stays on the phone and is retried until it is saved`, async () => {
    const t = setup({ puts: [null, 500, 200] });
    t.mine.save(make("1", "Mine"));
    await t.mine.sync(); // save's own try, then this one
    assert.deepEqual(t.names(), ["Mine"]);
    assert.deepEqual(t.unsaved(), [make("1").id]);
    assert.deepEqual(
      t.timers.map((x) => x.ms),
      [2000, 4000],
    );
    t.timers.at(-1)?.fn();
    await t.mine.sync();
    assert.deepEqual(t.unsaved(), []);
    assert.deepEqual([...t.remote.keys()], [make("1").id]);
  });

  test(`${kind}: a change made while the last one was being saved is sent too`, async () => {
    const t = setup();
    t.onNextPut(() => t.mine.save(make("1", "Renamed")));
    t.mine.save(make("1"));
    await t.mine.sync();
    assert.equal(t.remote.get(make("1").id)?.name, "Renamed");
    assert.deepEqual(t.names(), ["Renamed"]);
    assert.deepEqual(t.unsaved(), []);
  });

  test(`${kind}: one the server refuses stays, isn't asked again, and doesn't block the next`, async () => {
    const t = setup({ puts: [400, 200] });
    t.mine.save(make("bad", "Bad"));
    t.mine.save(make("good", "Good"));
    await t.mine.sync();
    await t.mine.sync();
    assert.deepEqual(t.names().sort(), ["Bad", "Good"]);
    assert.deepEqual([...t.remote.keys()], [make("good").id]);
    assert.equal(t.calls.filter((c) => c.startsWith(`put ${make("bad").id}`)).length, 1);
    assert.deepEqual(t.timers, []);
  });

  test(`${kind}: signed out, one waits without retrying and is sent after signing in`, async () => {
    const t = setup({ puts: [401, 200] });
    t.mine.save(make("1"));
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(t.timers, []);
    assert.deepEqual(t.unsaved(), [make("1").id]);
    await t.mine.sync();
    assert.deepEqual(t.unsaved(), []);
  });

  test(`${kind}: signing in as someone else swaps the lists, and only what was never saved goes along`, async () => {
    const t = setup({ puts: [200, 401, 200] });
    t.mine.save(make("1", "First person's"));
    await t.mine.sync();
    t.mine.save(make("2", "Never saved"));
    await new Promise((r) => setImmediate(r));
    t.remote.clear();
    t.remote.set(make("3").id, make("3", "Second person's"));
    await t.mine.sync();
    assert.deepEqual(t.names().sort(), ["Never saved", "Second person's"]);
    assert.deepEqual([...t.remote.keys()].sort(), [make("2").id, make("3").id]);
  });

  test(`${kind}: a delete waits for a save on its way, so the save can't bring it back`, async () => {
    const t = setup();
    t.mine.save(make("1", "Mine"));
    const { id } = make("1");
    assert.deepEqual(await t.mine.remove(id), { ok: true });
    await t.mine.sync();
    assert.deepEqual(t.calls.slice(0, 3), [`put ${id} Mine`, "list", `delete ${id}`]);
    assert.deepEqual(t.names(), []);
    assert.equal(t.remote.size, 0);
  });

  test(`${kind}: a delete that can't reach the server leaves it where it was`, async () => {
    const t = setup({ server: [make("1", "Mine")] });
    await t.mine.sync();
    t.online.delete = false;
    assert.equal((await t.mine.remove(make("1").id)).ok, false);
    assert.deepEqual(t.names(), ["Mine"]);
  });

  test(`${kind}: a full phone is reported, and nothing is sent that it couldn't keep`, async () => {
    const t = setup();
    t.storage.full = true;
    assert.equal(t.mine.save(make("1")).ok, false);
    await t.mine.sync();
    assert.deepEqual(t.calls, ["list"]);
  });
}
