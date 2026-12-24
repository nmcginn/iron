// io/progress.js: when the kept reply is used again, and when the server is asked.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createProgress } from "../../web/js/io/progress.js";

const MINUTE = 60_000;
const OFFLINE = { ok: false, error: { kind: "offline", message: "", status: null } };

/**
 * A server whose answers are the numbers 1, 2, 3… in place of points, held back while `hold` is on.
 */
function setup() {
  /** @type {string[]} */
  const asked = [];
  /** @type {(() => void)[]} */
  const held = [];
  const t = {
    nowMs: Date.parse("2026-12-24T12:00:00Z"),
    session: /** @type {string | null} */ ("me"),
    offline: false,
    hold: false,
    asked,
    release: () => held.shift()?.(),
  };
  const api = {
    getProgress: async (/** @type {string} */ since) => {
      const n = asked.push(since);
      if (t.hold) await new Promise((resolve) => held.push(() => resolve(null)));
      return /** @type {any} */ (
        t.offline ? OFFLINE : { ok: true, value: { items: [n] }, status: 200 }
      );
    },
  };
  const progress = createProgress({ api, auth: { session: () => t.session }, now: () => t.nowMs });
  /** @returns {Promise<any>} which answer it was, or the kind of error */
  const load = async () => {
    const res = await progress.load();
    return res.ok ? res.value[0] : res.error.kind;
  };
  return Object.assign(t, { load, drop: progress.drop });
}

test("a reply is used again for 10 minutes and no longer", async () => {
  const t = setup();
  assert.equal(await t.load(), 1);
  t.nowMs += 10 * MINUTE - 1;
  assert.equal(await t.load(), 1);
  t.nowMs += 1;
  assert.equal(await t.load(), 2);
  assert.equal(t.asked.length, 2);
  assert.match(t.asked[0] ?? "", /^2025-12-2[78]T00:00:00\.000Z$/);
});

test("a phone whose clock is put back asks again", async () => {
  const t = setup();
  await t.load();
  t.nowMs -= 60 * MINUTE;
  assert.equal(await t.load(), 2);
});

test("a save or a delete drops it", async () => {
  const t = setup();
  await t.load();
  t.drop();
  assert.equal(await t.load(), 2);
});

test("a reply from just after a change isn't kept, because it may miss that change", async () => {
  const t = setup();
  t.drop();
  t.nowMs += 4999;
  assert.equal(await t.load(), 1);
  t.nowMs += 1;
  assert.equal(await t.load(), 2);
  t.nowMs += MINUTE;
  assert.equal(await t.load(), 2);
});

test("nobody sees a reply that was for someone else, nor does someone who signs out", async () => {
  const t = setup();
  await t.load();
  t.session = "someone else";
  assert.equal(await t.load(), 2);
  t.session = null;
  assert.equal(await t.load(), 3);
});

test("a failure isn't kept, and the next try asks again", async () => {
  const t = setup();
  t.offline = true;
  assert.equal(await t.load(), "offline");
  t.offline = false;
  assert.equal(await t.load(), 2);
});

test("offline, a kept reply still shows", async () => {
  const t = setup();
  await t.load();
  t.offline = true;
  assert.equal(await t.load(), 1);
});

test("two screens asking at once make one request", async () => {
  const t = setup();
  assert.deepEqual(await Promise.all([t.load(), t.load()]), [1, 1]);
  assert.equal(t.asked.length, 1);
});

for (const [what, change] of /** @type {[string, (t: ReturnType<typeof setup>) => void][]} */ ([
  ["a workout is saved", (t) => t.drop()],
  [
    "someone else signs in",
    (t) => {
      t.session = "someone else";
    },
  ],
])) {
  test(`if ${what} while a request is on its way, its reply is thrown away and asked for again`, async () => {
    const t = setup();
    t.hold = true;
    const first = t.load();
    await Promise.resolve();
    change(t);
    t.hold = false;
    t.release();
    assert.equal(await first, 2);
    assert.equal(t.asked.length, 2);
  });
}
