import assert from "node:assert/strict";
import { test } from "node:test";
import { uuidv7 } from "../../web/js/core/uuid7.js";

const RANDOM = Uint8Array.from({ length: 16 }, (_, i) => 0xf0 + i);
const NOW = Date.UTC(2026, 11, 18, 17, 0, 0);

test("uuidv7 is a lowercase hyphenated UUID with version 7 and variant 10", () => {
  const id = uuidv7(NOW, RANDOM);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("uuidv7 carries the timestamp in its first 48 bits", () => {
  const id = uuidv7(NOW, RANDOM);
  assert.equal(Number.parseInt(id.replace("-", "").slice(0, 12), 16), NOW);
});

test("uuidv7 ids sort by time, including across a 32-bit boundary", () => {
  const times = [0, 1, 2 ** 32 - 1, 2 ** 32, NOW, NOW + 1, NOW + 86_400_000];
  const ids = times.map((t) => uuidv7(t, RANDOM));
  assert.deepEqual([...ids].sort(), ids);
});

test("uuidv7 is fully determined by its two inputs", () => {
  assert.equal(uuidv7(NOW, RANDOM), uuidv7(NOW, RANDOM));
  assert.notEqual(
    uuidv7(NOW, RANDOM),
    uuidv7(
      NOW,
      RANDOM.map((b) => b ^ 0x0f),
    ),
  );
});

test("uuidv7 refuses too few random bytes rather than minting a weak id", () => {
  assert.throws(() => uuidv7(NOW, new Uint8Array(8)), RangeError);
});

test("uuidv7 of a known time and bytes matches the RFC layout", () => {
  const bytes = new Uint8Array(16).fill(0xff);
  assert.equal(uuidv7(0x0123456789ab, bytes), "01234567-89ab-7fff-bfff-ffffffffffff");
});
