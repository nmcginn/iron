import assert from "node:assert/strict";
import { test } from "node:test";
import { nextDelayMs } from "../../web/js/core/backoff.js";
import {
  formatClock,
  formatDuration,
  formatVolume,
  formatWeight,
} from "../../web/js/core/format.js";

test("weights drop a trailing .0 and keep a real tenth", () => {
  assert.equal(formatWeight(102.5), "102.5 lb");
  assert.equal(formatWeight(100), "100 lb");
  assert.equal(formatWeight(100.0), "100 lb");
  assert.equal(formatWeight(0), "0 lb");
  assert.equal(formatWeight(102.25), "102.3 lb");
  assert.equal(formatWeight(1000), "1,000 lb");
});

test("volume has thousands separators", () => {
  assert.equal(formatVolume(12340), "12,340 lb");
  assert.equal(formatVolume(999), "999 lb");
  assert.equal(formatVolume(1_234_567), "1,234,567 lb");
  assert.equal(formatVolume(0), "0 lb");
  assert.equal(formatVolume(3000.5), "3,000.5 lb");
});

test("-0 and float noise never reach the screen", () => {
  assert.equal(formatWeight(-0), "0 lb");
  assert.equal(formatVolume(0.1 + 0.2), "0.3 lb");
});

test("durations read as seconds, minutes, or hours and minutes", () => {
  assert.equal(formatDuration(0), "0s");
  assert.equal(formatDuration(45), "45s");
  assert.equal(formatDuration(60), "1m");
  assert.equal(formatDuration(3599), "59m");
  assert.equal(formatDuration(3720), "1h 02m");
  assert.equal(formatDuration(7260), "2h 01m");
  assert.equal(formatDuration(-5), "0s");
});

test("retry delays go 2, 4, 8, 16, 32 seconds and then stay at 60", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 100].map(nextDelayMs),
    [2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000],
  );
});

test("a nonsense attempt count never throws: negative and NaN start over, infinity is the cap", () => {
  assert.equal(nextDelayMs(-3), 2000);
  assert.equal(nextDelayMs(Number.NaN), 2000);
  assert.equal(nextDelayMs(Number.POSITIVE_INFINITY), 60000);
});

test("the running clock shows minutes and seconds, then hours", () => {
  assert.equal(formatClock(0), "0:00");
  assert.equal(formatClock(7), "0:07");
  assert.equal(formatClock(425), "7:05");
  assert.equal(formatClock(3599), "59:59");
  assert.equal(formatClock(3725), "1:02:05");
  assert.equal(formatClock(-5), "0:00");
});
