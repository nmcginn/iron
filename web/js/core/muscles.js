// Which muscle regions a set of exercises works (PLAN § Muscle map). Pure: the caller passes
// the catalog, so custom exercises (M15) work the same way once they are merged into it.

import { REGIONS } from "./regions.js";

/**
 * @typedef {import("./regions.js").Region} Region
 * @typedef {"primary" | "secondary"} Load
 * @typedef {{primary: readonly Region[], secondary: readonly Region[]}} Worked
 */

/**
 * A region is primary if any exercise has it as primary, otherwise secondary if any has it as
 * secondary. Ids that are not in the catalog (a deleted custom exercise) are skipped, because a
 * map that throws would hide the workout screen.
 *
 * @param {Iterable<string>} exerciseIds
 * @param {ReadonlyMap<string, Worked>} catalogById
 * @returns {Map<Region, Load>}
 */
export function muscleLoad(exerciseIds, catalogById) {
  /** @type {Map<Region, Load>} */
  const load = new Map();
  for (const id of exerciseIds) {
    const exercise = catalogById.get(id);
    if (!exercise) continue;
    for (const region of exercise.secondary) {
      if (!load.has(region)) load.set(region, "secondary");
    }
    for (const region of exercise.primary) load.set(region, "primary");
  }
  return load;
}

/**
 * The same information as the colours, as words, for screen readers and the caption.
 * Regions come out in the catalog's body order, not insertion order, so the text is stable.
 *
 * @param {ReadonlyMap<Region, Load>} load
 * @param {string} [verb] "Working" while the workout is being logged, "Worked" once it is over
 * @returns {string} e.g. "Working: Chest, Triceps. Also: Front delts." or "No muscles selected yet."
 */
export function describeLoad(load, verb = "Working") {
  /** @param {Load} kind */
  const labels = (kind) => REGIONS.filter((r) => load.get(r.id) === kind).map((r) => r.label);
  const primary = labels("primary");
  const secondary = labels("secondary");
  if (primary.length === 0 && secondary.length === 0) return "No muscles selected yet.";
  const parts = [];
  if (primary.length > 0) parts.push(`${verb}: ${primary.join(", ")}.`);
  if (secondary.length > 0) parts.push(`Also: ${secondary.join(", ")}.`);
  return parts.join(" ");
}
