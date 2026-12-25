// How numbers are shown (PLAN § Units and numbers). Every weight in the app is pounds, already
// rounded to 0.1. Kilograms exist only here, on the way to the screen and back from a typed number.

/** @typedef {"lb" | "kg"} Unit what this phone shows and takes weights in */

const LB_PER_KG = 2.20462262;

/** @param {number} n @returns {number} n rounded to 0.1, with -0 turned into 0 */
function tenth(n) {
  return Math.round(n * 10) / 10 + 0;
}

/**
 * @param {number} weightLb
 * @param {Unit} unit
 * @returns {number} the number to show, to 0.1
 */
export function lbToUnit(weightLb, unit) {
  return tenth(unit === "kg" ? weightLb / LB_PER_KG : weightLb);
}

/**
 * 0.1 lb is less than half of 0.1 kg, so a weight typed in kilograms always shows as typed.
 * @param {number} value a weight in `unit`
 * @param {Unit} unit
 * @returns {number} the pounds to store, to 0.1
 */
export function unitToLb(value, unit) {
  return tenth(unit === "kg" ? value * LB_PER_KG : value);
}

/** @param {number} n @returns {string} "12,340", or "102.5": to 0.1, with no trailing .0 */
export function formatNumber(n) {
  const [whole = "0", fraction] = String(Math.abs(tenth(n))).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const sign = tenth(n) < 0 ? "-" : "";
  return fraction ? `${sign}${grouped}.${fraction}` : `${sign}${grouped}`;
}

/** @param {number} weightLb @param {Unit} unit @returns {string} "102.5 lb", "46.5 kg" */
export function formatWeight(weightLb, unit) {
  return `${formatNumber(lbToUnit(weightLb, unit))} ${unit}`;
}

/** @param {number} volumeLb @param {Unit} unit @returns {number} kilograms are whole */
export function volumeToUnit(volumeLb, unit) {
  return unit === "kg" ? Math.round(volumeLb / LB_PER_KG) : volumeLb;
}

/** @param {number} volumeLb @param {Unit} unit @returns {string} "12,340 lb", or whole kilograms */
export function formatVolume(volumeLb, unit) {
  return `${formatNumber(volumeToUnit(volumeLb, unit))} ${unit}`;
}

/**
 * @param {number} durationS
 * @returns {string} "45s", "12m" or "1h 02m"; seconds are dropped once they stop mattering.
 */
export function formatDuration(durationS) {
  const total = Math.max(0, Math.floor(durationS));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/**
 * @param {number} durationS
 * @returns {string} "7:05" or "1:02:05": the running clock on the workout screen
 */
export function formatClock(durationS) {
  const total = Math.max(0, Math.floor(durationS));
  const hours = Math.floor(total / 3600);
  const mm = String(Math.floor(total / 60) % 60).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${Math.floor(total / 60)}:${ss}`;
}

/**
 * How dates are shown. The app passes nothing and gets the phone's own language and time zone;
 * tests pass both, so they don't depend on the machine.
 * @typedef {{locale?: string, timeZone?: string}} DateOptions
 */

/**
 * @param {string} iso RFC 3339
 * @param {DateOptions} [options]
 * @returns {string} "Fri, Dec 18, 2026" in en-US
 */
export function formatDay(iso, { locale, timeZone } = {}) {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(new Date(iso));
}

/**
 * @param {string} iso RFC 3339
 * @param {DateOptions} [options]
 * @returns {string} "5:00 PM" in en-US, "17:00" in en-GB
 */
export function formatTime(iso, { locale, timeZone } = {}) {
  return new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(new Date(iso));
}

/**
 * @param {string} version what the deploy stamped: the commit's date, then its id
 * @returns {string} "2026-12-25 · ca3869d", or a version of any other shape ("dev") as it is
 */
export function formatVersion(version) {
  const [, date, sha] = /^(\d{4}-\d{2}-\d{2})-([0-9a-f]{7})[0-9a-f]*$/.exec(version) ?? [];
  return sha ? `${date} · ${sha}` : version;
}

/**
 * @param {string} week the date of its Monday, "2026-12-14"
 * @param {{locale?: string}} [options]
 * @returns {string} "Dec 14 – 20" in en-US, or "Nov 30 – Dec 6" across two months
 */
export function formatWeek(week, { locale } = {}) {
  const monday = new Date(week); // a date alone is midnight UTC, and is shown as such
  const sunday = new Date(monday.getTime() + 6 * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).formatRange(monday, sunday);
}
