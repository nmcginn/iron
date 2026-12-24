// How numbers are shown (PLAN § Units and numbers). Stored weights are already rounded to
// 0.1, so display only has to drop a trailing ".0" and group thousands.

/** @param {number} n @returns {number} n rounded to 0.1, with -0 turned into 0 */
function tenth(n) {
  return Math.round(n * 10) / 10 + 0;
}

/** @param {number} n @returns {string} */
function plain(n) {
  const [whole = "0", fraction] = String(Math.abs(tenth(n))).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const sign = tenth(n) < 0 ? "-" : "";
  return fraction ? `${sign}${grouped}.${fraction}` : `${sign}${grouped}`;
}

/** @param {number} weightLb @returns {string} "102.5 lb", "100 lb" */
export function formatWeight(weightLb) {
  return `${plain(weightLb)} lb`;
}

/** @param {number} volumeLb @returns {string} "12,340 lb" */
export function formatVolume(volumeLb) {
  return `${plain(volumeLb)} lb`;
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
