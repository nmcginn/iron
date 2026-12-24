import assert from "node:assert/strict";
import { test } from "node:test";
import { mayOfferUpdate, maySaveOffline } from "../../web/js/core/updates.js";
import { createUpdates } from "../../web/js/io/updates.js";

const HOUR_MS = 60 * 60 * 1000;

test("an update is offered on every screen where nobody is logging", () => {
  for (const path of ["/", "/login", "/history", "/history/abc", "/summary/abc"]) {
    const s = { updateReady: true, hasActiveWorkout: false, path };
    assert.equal(mayOfferUpdate(s), true, path);
    assert.equal(mayOfferUpdate({ ...s, updateReady: false }), false, path);
  }
});

test("an update is never offered while a workout is in progress, on any screen", () => {
  for (const path of ["/", "/workout", "/workout/add", "/history"]) {
    assert.equal(mayOfferUpdate({ updateReady: true, hasActiveWorkout: true, path }), false, path);
  }
});

test("an update is never offered while a past workout is being edited", () => {
  for (const path of ["/history/abc/edit", "/history/abc/edit/add", "/history/abc/edit/add/new"]) {
    assert.equal(mayOfferUpdate({ updateReady: true, hasActiveWorkout: false, path }), false, path);
  }
});

test("an update is never offered while a routine is being made, because a reload would drop it", () => {
  for (const path of ["/routine/abc", "/routine/abc/add", "/routine/abc/add/new"]) {
    assert.equal(mayOfferUpdate({ updateReady: true, hasActiveWorkout: false, path }), false, path);
  }
});

test("a signed-out visitor to a shared link doesn't get the app installed on their device", () => {
  assert.equal(maySaveOffline({ hasAccess: false, path: "/share/abc" }), false);
  assert.equal(maySaveOffline({ hasAccess: true, path: "/share/abc" }), true);
  for (const path of ["/", "/login", "/workout"]) {
    assert.equal(maySaveOffline({ hasAccess: false, path }), true, path);
  }
});

/** @param {string} state */
function fakeWorker(state) {
  const worker = Object.assign(new EventTarget(), {
    state,
    /** @type {unknown[]} */
    messages: [],
    postMessage: (/** @type {unknown} */ m) => void worker.messages.push(m),
    become(/** @type {string} */ next) {
      worker.state = next;
      worker.dispatchEvent(new Event("statechange"));
    },
  });
  return worker;
}
/** @typedef {ReturnType<typeof fakeWorker>} FakeWorker */

/** @param {{version?: string, registerFails?: boolean}} [opts] */
function setup({ version = "one", registerFails = false } = {}) {
  const calls = { registered: 0, unregistered: 0, updates: 0, reloads: 0, ready: 0 };
  const reg = Object.assign(new EventTarget(), {
    installing: /** @type {FakeWorker | null} */ (null),
    waiting: /** @type {FakeWorker | null} */ (null),
    active: /** @type {FakeWorker | null} */ (null),
    update: async () => {
      calls.updates += 1;
      throw new TypeError("offline");
    },
    unregister: async () => {
      calls.unregistered += 1;
      return true;
    },
  });
  const container = {
    register: async () => {
      calls.registered += 1;
      if (registerFails) throw new DOMException("blocked", "SecurityError");
      return reg;
    },
    getRegistrations: async () => [reg],
  };
  const clock = { ms: 1_000_000_000 };
  const updates = createUpdates({
    version,
    container: /** @type {any} */ (container),
    now: () => clock.ms,
    reload: () => {
      calls.reloads += 1;
    },
  });
  const start = () =>
    updates.start(() => {
      calls.ready += 1;
    });
  /** A new release finishes downloading. */
  function download() {
    const worker = fakeWorker("installing");
    reg.installing = worker;
    reg.dispatchEvent(new Event("updatefound"));
    reg.installing = null;
    reg.waiting = worker;
    worker.become("installed");
    return worker;
  }
  return { updates, reg, calls, clock, start, download };
}

test("the very first install is not announced as an update", async () => {
  const s = setup();
  await s.start();
  s.download();
  assert.equal(s.updates.isReady(), false);
  assert.equal(s.calls.ready, 0);
});

test("a release that finishes downloading while the app is open is announced", async () => {
  const s = setup();
  s.reg.active = fakeWorker("activated");
  await s.start();
  assert.equal(s.updates.isReady(), false);
  s.download();
  assert.equal(s.updates.isReady(), true);
  assert.equal(s.calls.ready, 1);
});

test("a release already waiting from last time is announced on load", async () => {
  const s = setup();
  s.reg.active = fakeWorker("activated");
  s.reg.waiting = fakeWorker("installed");
  await s.start();
  assert.equal(s.calls.ready, 1);
});

test("a download the page load itself started is followed to the end", async () => {
  const s = setup();
  s.reg.active = fakeWorker("activated");
  const worker = fakeWorker("installing");
  s.reg.installing = worker;
  await s.start();
  s.reg.waiting = worker;
  worker.become("installed");
  assert.equal(s.calls.ready, 1);
});

test("switching reloads once the new release is in charge, not before", async () => {
  const s = setup();
  s.reg.active = fakeWorker("activated");
  await s.start();
  const worker = s.download();
  s.updates.apply();
  assert.deepEqual(worker.messages, ["skip-waiting"]);
  worker.become("activating");
  assert.equal(s.calls.reloads, 0);
  worker.become("activated");
  assert.equal(s.calls.reloads, 1);
});

test("switching after another tab already did just reloads", async () => {
  const s = setup();
  s.reg.active = fakeWorker("activated");
  await s.start();
  s.download();
  s.reg.waiting = null;
  s.updates.apply();
  assert.equal(s.calls.reloads, 1);
});

test("coming back to the app looks for a release at most once an hour, and offline is no error", async () => {
  const s = setup();
  await s.updates.check(); // before start: nothing to ask
  await s.start();
  await s.updates.check();
  assert.equal(s.calls.updates, 0);
  s.clock.ms += HOUR_MS;
  await s.updates.check();
  await s.updates.check();
  assert.equal(s.calls.updates, 1);
});

test("the dev copy registers nothing and removes a leftover service worker", async () => {
  const s = setup({ version: "dev" });
  await s.start();
  assert.equal(s.calls.registered, 0);
  assert.equal(s.calls.unregistered, 1);
});

test("a browser that has no service workers, or refuses this one, still gets the app", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  await createUpdates({ version: "one", container: undefined }).start(() => assert.fail());
  const s = setup({ registerFails: true });
  await s.start();
  assert.equal(s.updates.isReady(), false);
  assert.equal(warn.mock.callCount(), 1);
});
