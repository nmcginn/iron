// This phone's preferences (PLAN § Settings).

/**
 * @typedef {{rest_s: number, unit: import("./format.js").Unit}} Prefs the stored shape. `rest_s` is
 *   how long to rest after a set, or 0 for no timer. `unit` is only for showing and typing weights
 */

export const REST_CHOICES_S = [0, 60, 90, 120, 180, 300];

/** @type {Prefs} */
export const DEFAULT_PREFS = { rest_s: 90, unit: "lb" };

/**
 * @param {unknown} value whatever was stored, by this release or another
 * @returns {Prefs} each field on its own, so one that is missing or unreadable costs only itself
 */
export function prefsFrom(value) {
  const stored = /** @type {Record<string, any>} */ (value ?? {});
  return {
    rest_s: REST_CHOICES_S.includes(stored.rest_s) ? stored.rest_s : DEFAULT_PREFS.rest_s,
    unit: stored.unit === "kg" ? "kg" : DEFAULT_PREFS.unit,
  };
}
