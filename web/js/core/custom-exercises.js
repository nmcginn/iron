// The rules for exercises people make themselves (PLAN § Custom exercises). The server checks the
// same things in tetsu-core; checking here first means the form can say what is missing at once,
// and an exercise made with no signal is one the server will accept later.

import { REGION_IDS } from "./regions.js";

/**
 * @typedef {import("./regions.js").Region} Region
 * @typedef {import("./muscles.js").Load} Load
 * @typedef {{id: string, name: string, equipment: string, primary: Region[], secondary: Region[]}} CustomExercise
 *   as PLAN § API has it. A catalog exercise has these fields too, so once merged they are alike.
 * @typedef {{custom_exercises: CustomExercise[], unsaved_exercise_ids: string[]}} Settings
 *   what `tetsu.settings.v1` holds: every custom exercise this phone knows, and which of them the
 *   server doesn't have yet as they are here
 */

export const MAX_NAME_CHARS = 60;
export const UNKNOWN_EXERCISE = "Unknown exercise";
export const DELETED_EXERCISE = "Deleted exercise";

/** The catalog's equipment groups. @type {readonly {id: string, label: string}[]} */
export const EQUIPMENT = [
  { id: "cable", label: "Cable" },
  { id: "bodyweight", label: "Bodyweight" },
  { id: "dumbbell", label: "Dumbbell" },
  { id: "barbell", label: "Barbell" },
  { id: "band", label: "Band" },
  { id: "kettlebell", label: "Kettlebell" },
];

/** @type {Settings} */
export const NO_SETTINGS = { custom_exercises: [], unsaved_exercise_ids: [] };

/** @param {string} id @returns {boolean} */
export const isCustomId = (id) => id.startsWith("c_");

/**
 * @param {string} id
 * @param {ReadonlyMap<string, {name: string}>} byId the catalog with custom exercises merged in
 * @returns {string} always something to show: a workout outlives an exercise that was deleted
 */
export function exerciseName(id, byId) {
  return byId.get(id)?.name ?? (isCustomId(id) ? DELETED_EXERCISE : UNKNOWN_EXERCISE);
}

/**
 * What a tap on a muscle does: main, then also worked, then off.
 * @param {ReadonlyMap<Region, Load>} load
 * @param {Region} region
 * @returns {Map<Region, Load>}
 */
export function cycleRegion(load, region) {
  const next = new Map(load);
  const level = load.get(region);
  if (level === "secondary") next.delete(region);
  else next.set(region, level === "primary" ? "secondary" : "primary");
  return next;
}

/**
 * Turns what is on the form into an exercise, or says what is missing.
 * @param {{id: string, name: string, equipment: string, load: ReadonlyMap<Region, Load>}} form
 * @returns {{ok: true, exercise: CustomExercise} | {ok: false, message: string}}
 */
export function buildExercise({ id, name, equipment, load }) {
  const tidy = name.replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (tidy === "") return { ok: false, message: "Give the exercise a name." };
  const chars = Array.from(tidy).length;
  if (chars > MAX_NAME_CHARS) {
    return {
      ok: false,
      message: `The name is ${chars} characters long; the limit is ${MAX_NAME_CHARS}. Shorten it.`,
    };
  }
  /** @param {Load} level */
  const regions = (level) => REGION_IDS.filter((r) => load.get(r) === level);
  const primary = regions("primary");
  if (primary.length === 0) {
    return { ok: false, message: "Pick at least one main muscle: tap it once on the body." };
  }
  return {
    ok: true,
    exercise: { id, name: tidy, equipment, primary, secondary: regions("secondary") },
  };
}

/**
 * @template {{id: string}} T
 * @param {readonly T[]} catalog the built-in exercises
 * @param {readonly CustomExercise[]} custom
 * @returns {{catalog: (T | CustomExercise)[], byId: Map<string, T | CustomExercise>}} everything
 *   the picker can search and the muscle map can light
 */
export function mergeCatalog(catalog, custom) {
  const merged = [...catalog, ...custom];
  return { catalog: merged, byId: new Map(merged.map((e) => [e.id, e])) };
}

/** @param {CustomExercise} a @param {CustomExercise} b */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * @param {Settings} settings
 * @param {CustomExercise} exercise new, or a new version of one already there
 * @returns {Settings}
 */
export function withExercise(settings, exercise) {
  const { id } = exercise;
  return {
    ...settings,
    custom_exercises: [...settings.custom_exercises.filter((e) => e.id !== id), exercise],
    unsaved_exercise_ids: [...settings.unsaved_exercise_ids.filter((u) => u !== id), id],
  };
}

/** @param {Settings} settings @param {string} id @returns {Settings} */
export function withoutExercise(settings, id) {
  return {
    ...settings,
    custom_exercises: settings.custom_exercises.filter((e) => e.id !== id),
    unsaved_exercise_ids: settings.unsaved_exercise_ids.filter((u) => u !== id),
  };
}

/**
 * The server accepted `sent`. If it was changed again while that was on its way, the newer version
 * still has to go.
 * @param {Settings} settings
 * @param {CustomExercise} sent
 * @returns {Settings}
 */
export function markSaved(settings, sent) {
  const now = settings.custom_exercises.find((e) => e.id === sent.id);
  if (now && !same(now, sent)) return settings;
  return {
    ...settings,
    unsaved_exercise_ids: settings.unsaved_exercise_ids.filter((u) => u !== sent.id),
  };
}

/**
 * The server's list replaces ours, except for what it hasn't been told yet.
 * @param {Settings} settings
 * @param {readonly CustomExercise[]} fetched
 * @returns {Settings} the same object when nothing changed, so nobody redraws for nothing
 */
export function withFetched(settings, fetched) {
  const unsaved = new Set(settings.unsaved_exercise_ids);
  const next = [
    ...fetched.filter((e) => !unsaved.has(e.id)),
    ...settings.custom_exercises.filter((e) => unsaved.has(e.id)),
  ];
  const before = new Map(settings.custom_exercises.map((e) => [e.id, e]));
  const unchanged =
    next.length === before.size &&
    next.every((e) => {
      const old = before.get(e.id);
      return old !== undefined && same(old, e);
    });
  return unchanged ? settings : { ...settings, custom_exercises: next };
}

/**
 * @param {unknown} value
 * @returns {value is CustomExercise} safe to search, name and light on the map?
 */
function isCustomExercise(value) {
  const e = /** @type {Record<string, unknown> | null} */ (value);
  /** @param {unknown} list */
  const areRegions = (list) =>
    Array.isArray(list) &&
    list.every((r) => /** @type {readonly unknown[]} */ (REGION_IDS).includes(r));
  return (
    !!e &&
    typeof e === "object" &&
    typeof e.id === "string" &&
    isCustomId(e.id) &&
    typeof e.name === "string" &&
    typeof e.equipment === "string" &&
    areRegions(e.primary) &&
    areRegions(e.secondary)
  );
}

/**
 * @param {unknown} reply a `custom_exercises` or `items` list from the server
 * @returns {CustomExercise[]} the readable ones, each with its fields in our order, which `same`
 *   relies on. A shared page may come from a server older than this app, so a missing list is an
 *   empty one.
 */
export function customExercisesFrom(reply) {
  if (!Array.isArray(reply)) return [];
  return reply.filter(isCustomExercise).map(({ id, name, equipment, primary, secondary }) => ({
    id,
    name,
    equipment,
    primary,
    secondary,
  }));
}

/** @param {unknown} value @returns {value is Settings} */
export function isSettings(value) {
  const s = /** @type {Record<string, unknown> | null} */ (value);
  return (
    !!s &&
    typeof s === "object" &&
    Array.isArray(s.custom_exercises) &&
    s.custom_exercises.every(isCustomExercise) &&
    Array.isArray(s.unsaved_exercise_ids) &&
    s.unsaved_exercise_ids.every((id) => typeof id === "string")
  );
}

/**
 * Why deleting didn't work, and what to do about it.
 * @param {{kind: string}} error
 * @returns {string}
 */
export function deleteErrorText(error) {
  const failed = "Couldn't delete it.";
  switch (error.kind) {
    case "offline":
      return `${failed} You're offline. Try again when you have a signal.`;
    case "auth":
      return `${failed} You're signed out. Sign in, then try again.`;
    case "storage":
      return `${failed} This phone's storage is full or blocked. Free some space, then try again.`;
    default:
      return `${failed} The server had a problem. Try again in a moment.`;
  }
}
