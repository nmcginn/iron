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
