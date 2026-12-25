import assert from "node:assert/strict";
import { test } from "node:test";
import { nextDelayMs } from "../../web/js/core/backoff.js";
import {
  formatClock,
  formatDuration,
  formatNumber,
  formatVersion,
  formatVolume,
  formatWeek,
  formatWeight,
  lbToUnit,
  unitToLb,
  volumeToUnit,
} from "../../web/js/core/format.js";

test("weights drop a trailing .0 and keep a real tenth", () => {
  assert.equal(formatWeight(102.5, "lb"), "102.5 lb");
  assert.equal(formatWeight(100, "lb"), "100 lb");
  assert.equal(formatWeight(100.0, "lb"), "100 lb");
  assert.equal(formatWeight(0, "lb"), "0 lb");
  assert.equal(formatWeight(102.25, "lb"), "102.3 lb");
  assert.equal(formatWeight(1000, "lb"), "1,000 lb");
});

test("volume has thousands separators", () => {
  assert.equal(formatVolume(12340, "lb"), "12,340 lb");
  assert.equal(formatVolume(999, "lb"), "999 lb");
  assert.equal(formatVolume(1_234_567, "lb"), "1,234,567 lb");
  assert.equal(formatVolume(0, "lb"), "0 lb");
  assert.equal(formatVolume(3000.5, "lb"), "3,000.5 lb");
});

test("-0 and float noise never reach the screen", () => {
  assert.equal(formatWeight(-0, "lb"), "0 lb");
  assert.equal(formatVolume(0.1 + 0.2, "lb"), "0.3 lb");
});

test("kilograms show weights to 0.1 kg and volumes to the whole kilogram", () => {
  // Worked by hand: lb / 2.20462262.
  assert.equal(formatWeight(220.5, "kg"), "100 kg"); // 100.017
  assert.equal(formatWeight(102.3, "kg"), "46.4 kg"); // 46.402
  assert.equal(formatWeight(102.25, "kg"), "46.4 kg");
  assert.equal(formatWeight(1000, "kg"), "453.6 kg");
  assert.equal(formatWeight(0, "kg"), "0 kg");
  assert.equal(formatWeight(-0, "kg"), "0 kg");
  assert.equal(formatVolume(12340, "kg"), "5,597 kg"); // 5597.33
  assert.equal(formatVolume(3000.5, "kg"), "1,361 kg"); // 1361.00
  assert.equal(formatVolume(0, "kg"), "0 kg");
});

test("every weight typed in kilograms shows as typed after being stored in pounds", () => {
  for (let tenths = 0; tenths <= 4535; tenths++) {
    const kg = tenths / 10;
    const lb = unitToLb(kg, "kg");
    assert.equal(lb, Number(lb.toFixed(1)), `${kg} kg is stored to 0.1 lb`);
    assert.equal(lbToUnit(lb, "kg"), kg);
  }
  assert.equal(unitToLb(100, "kg"), 220.5);
});

test("pounds pass through untouched", () => {
  for (let tenths = 0; tenths <= 10000; tenths++) {
    const lb = tenths / 10;
    assert.equal(lbToUnit(lb, "lb"), lb);
    assert.equal(unitToLb(lb, "lb"), lb);
  }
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

test("a week shows its Monday and Sunday, both months when it has two, and the years at New Year", () => {
  // Versions of the built-in formatter differ in the spaces round the dash.
  const week = (/** @type {string} */ monday, /** @type {string} */ locale) =>
    formatWeek(monday, { locale }).replace(/\s*–\s*/, " – ");
  assert.equal(week("2026-12-14", "en-US"), "Dec 14 – 20");
  assert.equal(week("2026-11-30", "en-US"), "Nov 30 – Dec 6");
  assert.equal(week("2026-12-28", "en-US"), "Dec 28, 2026 – Jan 3, 2027");
  assert.equal(week("2026-12-14", "en-GB"), "14 – 20 Dec");
});

test("a volume as a number is the one its text shows", () => {
  for (const unit of /** @type {const} */ (["lb", "kg"])) {
    const shown = `${formatNumber(volumeToUnit(12_340, unit))} ${unit}`;
    assert.equal(shown, formatVolume(12_340, unit));
  }
  assert.equal(volumeToUnit(12_340, "kg"), 5597); // 5,597.33
});

test("a deployed version reads as its date and a short commit, and any other as it is", () => {
  const sha = "71e110e0c1b2a39485766554433221100ffeedda";
  assert.equal(formatVersion(`2026-12-25-${sha}`), "2026-12-25 · 71e110e");
  assert.equal(formatVersion(`2026-12-25-71e110e${"0".repeat(57)}`), "2026-12-25 · 71e110e");
  assert.equal(formatVersion("dev"), "dev");
  assert.equal(formatVersion(sha), sha);
});
