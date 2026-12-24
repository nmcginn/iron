// The steps behind the How to button (M20): one file, asked for late and kept only if it is good.

import assert from "node:assert/strict";
import { test } from "node:test";

const GOOD = { "0007": ["Step one.", "Step two."] };

/** @typedef {() => Promise<Response>} Reply */

let visits = 0;

/**
 * One visit to the app: a fresh copy of the module, and a fetch that gives these replies in turn.
 * @param {import("node:test").TestContext} t @param {Reply[]} replies
 */
async function visit(t, replies) {
  /** @type {{url: string, init: RequestInit | undefined}[]} */
  const requests = [];
  t.mock.method(
    globalThis,
    "fetch",
    /** @type {typeof fetch} */
    (
      (url, init) => {
        requests.push({ url: String(url), init });
        const reply = replies.shift();
        assert.ok(reply, "one request too many");
        return reply();
      }
    ),
  );
  /** @type {typeof import("../../web/js/io/catalog.js")} */
  const { loadInstructions } = await import(`../../web/js/io/catalog.js?visit=${++visits}`);
  return { loadInstructions, requests };
}

/** @param {string} body @param {number} [status] @returns {Reply} */
const text =
  (body, status = 200) =>
  async () =>
    new Response(body, { status });
/** @param {unknown} body @returns {Reply} */
const json = (body) => text(JSON.stringify(body));
/** @returns {Promise<Response>} */
const offline = async () => {
  throw new TypeError("Failed to fetch");
};

test("two calls, one after the other, fetch the steps once", async (t) => {
  const { loadInstructions, requests } = await visit(t, [json(GOOD)]);
  assert.deepEqual(await loadInstructions(), { ok: true, value: GOOD });
  assert.deepEqual(await loadInstructions(), { ok: true, value: GOOD });
  assert.deepEqual(
    requests.map((r) => r.url),
    ["data/instructions.json"],
  );
});

test("two calls at the same moment share one request", async (t) => {
  const { loadInstructions, requests } = await visit(t, [json(GOOD)]);
  const [a, b] = await Promise.all([loadInstructions(), loadInstructions()]);
  assert.deepEqual(a, { ok: true, value: GOOD });
  assert.deepEqual(b, a);
  assert.equal(requests.length, 1);
});

test("a failure is never remembered: the next call asks again", async (t) => {
  const { loadInstructions, requests } = await visit(t, [offline, text("", 500), json(GOOD)]);
  const message = "Couldn't load the steps. Check your connection, then try again.";
  assert.deepEqual(await loadInstructions(), { ok: false, message });
  assert.deepEqual(await loadInstructions(), { ok: false, message });
  assert.deepEqual(await loadInstructions(), { ok: true, value: GOOD });
  assert.equal(requests.length, 3);
});

test("a failure shared by two calls is forgotten for both", async (t) => {
  const { loadInstructions, requests } = await visit(t, [offline, json(GOOD)]);
  const both = await Promise.all([loadInstructions(), loadInstructions()]);
  assert.deepEqual(
    both.map((r) => r.ok),
    [false, false],
  );
  assert.equal((await loadInstructions()).ok, true);
  assert.equal(requests.length, 2);
});

test("a malformed file is a failure, and the next call asks again", async (t) => {
  const bad = [
    text("<html>Sign in to the gym's Wi-Fi</html>"),
    text('{"0007":["Step o'),
    json(null),
    json([["Step one."]]),
    json({ "0007": "Step one." }),
    json({ "0007": ["Step one.", 2] }),
  ];
  const { loadInstructions } = await visit(t, [...bad, json(GOOD)]);
  for (let i = 0; i < bad.length; i++) {
    assert.equal((await loadInstructions()).ok, false, `malformed file ${i}`);
  }
  assert.equal((await loadInstructions()).ok, true);
});

test("a signal too weak to answer ends in a failure to retry, not in waiting for good", async (t) => {
  t.mock.method(AbortSignal, "timeout", () => AbortSignal.abort());
  const { loadInstructions, requests } = await visit(t, [offline]);
  assert.equal((await loadInstructions()).ok, false);
  // Fetch is given the timeout; a stubbed one can't show the browser acting on it.
  assert.equal(requests[0]?.init?.signal?.aborted, true);
});
