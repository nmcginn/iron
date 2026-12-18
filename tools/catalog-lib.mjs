// Pure pieces of the catalog build (PLAN § Exercise catalog). No file or network access here, so
// tests/js/catalog.test.js can drive every rule with a small fixture; build-catalog.mjs is the shell.
import { REGION_IDS } from "../web/js/core/regions.js";

/**
 * @typedef {import("../web/js/core/regions.js").Region} Region
 * @typedef {{
 *   id: string, name: string, category?: string, equipment: string, target: string,
 *   secondary_muscles?: string[],
 *   instruction_steps?: {en?: string[]}, instructions?: {en?: string}
 * }} RawExercise
 * @typedef {{
 *   id: string, name: string, equipment: string, equipment_detail: string, target: string,
 *   primary: Region[], secondary: Region[]
 * }} CatalogExercise
 */

/** @type {Record<string, string>} */
const EQUIPMENT_GROUPS = {
  cable: "cable",
  "body weight": "bodyweight",
  weighted: "bodyweight",
  dumbbell: "dumbbell",
  barbell: "barbell",
  "ez barbell": "barbell",
  "olympic barbell": "barbell",
  "trap bar": "barbell",
  band: "band",
  "resistance band": "band",
  kettlebell: "kettlebell",
};

/**
 * Words the dataset misspells (or mangles in transcoding). Matched as whole words, lowercase.
 * Extend it when a new dataset release surprises you; the catalog test shows what slipped through.
 * @type {readonly (readonly [RegExp, string])[]}
 */
const TYPOS = [
  [/\brevers\b/g, "reverse"],
  [/\bsitted\b/g, "seated"],
  // "45°" arrives as UTF-8 read as Windows-1251 in a few names.
  [/в°/g, "°"],
];

/** Lowercase in Title Case unless first (PLAN step 5). */
const SMALL_WORDS = new Set(["a", "an", "and", "at", "for", "in", "of", "on", "the", "to", "with"]);

/** Words that are initialisms, not words. */
const ACRONYMS = new Map([
  ["pov", "POV"],
  ["ez", "EZ"],
]);

/**
 * Dataset muscle term → regions. An empty list means "deliberately ignored". Any term not listed
 * here fails the build, so a dataset update can never silently drop muscles.
 * @type {Record<string, Region[]>}
 */
const VOCABULARY = {
  abs: ["abs"],
  abdominals: ["abs"],
  "lower abs": ["abs"],
  core: ["abs", "obliques"],
  obliques: ["obliques"],
  "serratus anterior": ["obliques"],
  pectorals: ["chest"],
  chest: ["chest"],
  "upper chest": ["chest"],
  delts: ["front_delts", "rear_delts"],
  shoulders: ["front_delts", "rear_delts"],
  deltoids: ["front_delts", "rear_delts"],
  "rear deltoids": ["rear_delts"],
  "rotator cuff": ["rear_delts"],
  biceps: ["biceps"],
  brachialis: ["biceps"],
  triceps: ["triceps"],
  forearms: ["forearms"],
  wrists: ["forearms"],
  "wrist flexors": ["forearms"],
  "wrist extensors": ["forearms"],
  hands: ["forearms"],
  "grip muscles": ["forearms"],
  traps: ["traps"],
  trapezius: ["traps"],
  "levator scapulae": ["traps"],
  lats: ["upper_back"],
  "latissimus dorsi": ["upper_back"],
  "upper back": ["upper_back"],
  rhomboids: ["upper_back"],
  back: ["upper_back", "lower_back"],
  spine: ["lower_back"],
  "lower back": ["lower_back"],
  glutes: ["glutes"],
  quads: ["quads"],
  quadriceps: ["quads"],
  "hip flexors": ["quads"],
  hamstrings: ["hamstrings"],
  adductors: ["adductors"],
  groin: ["adductors"],
  "inner thighs": ["adductors"],
  abductors: ["abductors"],
  calves: ["calves"],
  soleus: ["calves"],
  "cardiovascular system": [],
  ankles: [],
  "ankle stabilizers": [],
  feet: [],
  shins: [],
  sternocleidomastoid: [],
};

/**
 * The equipment group a dataset `equipment` value belongs to, or null when we don't keep it.
 * @param {string} datasetEquipment
 * @returns {string | null}
 */
export function equipmentGroup(datasetEquipment) {
  return EQUIPMENT_GROUPS[datasetEquipment.trim().toLowerCase()] ?? null;
}

/**
 * Name cleanup steps 1, 2 and 5: drop the (male)/(female) tag, fix typos, Title Case. A trailing
 * variant suffix (" v. 2") is left alone; buildCatalog decides what to do with it (step 3) before
 * it Title Cases the result.
 * @param {string} rawName
 * @returns {string}
 */
export function cleanName(rawName) {
  return titleCase(tidyName(rawName));
}

/**
 * Steps 1 and 2, lowercased so names compare equal regardless of the dataset's casing.
 * @param {string} rawName
 * @returns {string}
 */
function tidyName(rawName) {
  // The dataset also leaves a bare trailing "male" on one name ("... (pistol) male").
  let name = rawName
    .toLowerCase()
    .replace(/\s*\((?:male|female)\)/g, "")
    .replace(/\s+(?:male|female)$/, "")
    .replace(/_/g, " ");
  for (const [typo, fix] of TYPOS) name = name.replace(typo, fix);
  return name.replace(/\s+/g, " ").trim();
}

/**
 * Capitalise the first letter of a word, skipping a leading "(" or digits ("45°").
 * @param {string} word
 * @returns {string}
 */
function capitalise(word) {
  return word.replace(/[a-z]/, (letter) => letter.toUpperCase());
}

/**
 * Title Case (step 5). A word that opens a parenthetical counts as first, so
 * "curl (with towel)" becomes "Curl (With Towel)" rather than leaving a lone lowercase "with".
 * @param {string} name
 * @returns {string}
 */
function titleCase(name) {
  return name
    .split(" ")
    .map((word, index) => {
      const bare = word.replace(/^\(/, "");
      const acronym = ACRONYMS.get(bare.replace(/\)$/, ""));
      if (acronym) return word.replace(bare.replace(/\)$/, ""), acronym);
      const opensClause = index === 0 || word.startsWith("(");
      if (!opensClause && SMALL_WORDS.has(word)) return word;
      return word.split("-").map(capitalise).join("-");
    })
    .join(" ");
}

/**
 * Map a dataset target and secondary list onto our regions (PLAN § Muscles). A region that is
 * primary is removed from secondary. Throws on a term the vocabulary doesn't know.
 * @param {string} target
 * @param {string[]} secondaryMuscles
 * @param {string} exerciseId named in the error so the fix is easy to find
 * @returns {{primary: Region[], secondary: Region[]}}
 */
export function mapMuscles(target, secondaryMuscles, exerciseId) {
  /** @param {string} term @returns {Region[]} */
  const regionsFor = (term) => {
    const regions = VOCABULARY[term.trim().toLowerCase()];
    if (!regions) {
      throw new Error(
        `Unknown muscle term "${term}" on exercise ${exerciseId}. Add it to VOCABULARY in tools/catalog-lib.mjs (and PLAN's table).`,
      );
    }
    return regions;
  };
  const primary = new Set(regionsFor(target));
  const secondary = new Set(secondaryMuscles.flatMap(regionsFor));
  for (const region of primary) secondary.delete(region);
  // REGION_IDS order keeps the output stable no matter how the dataset orders its lists.
  return {
    primary: REGION_IDS.filter((region) => primary.has(region)),
    secondary: REGION_IDS.filter((region) => secondary.has(region)),
  };
}

const VARIANT_SUFFIX = / v\. ?\d+$/;

/**
 * @param {RawExercise[]} rawExercises the dataset's exercises.json array
 * @returns {{catalog: {version: 1, exercises: CatalogExercise[]}, instructions: Record<string, string[]>}}
 */
export function buildCatalog(rawExercises) {
  // Equipment and cardio filters first, so a dropped exercise can neither appear in the catalog
  // nor justify dropping another exercise's variant.
  const kept = rawExercises
    .filter((raw) => raw.category !== "cardio" && equipmentGroup(raw.equipment) !== null)
    .map((raw) => ({ raw, name: tidyName(raw.name) }));

  const known = new Set(kept.map(({ raw, name }) => `${raw.equipment}\n${name}`));
  const resolved = kept.flatMap(({ raw, name }) => {
    if (!VARIANT_SUFFIX.test(name)) return [{ raw, name }];
    const base = name.replace(VARIANT_SUFFIX, "");
    // Step 3: "v. 2" of an exercise we already have is a duplicate; otherwise it's just a name.
    return known.has(`${raw.equipment}\n${base}`) ? [] : [{ raw, name: base }];
  });

  // Step 4: lowest id wins. Ids are fixed-width, so string order is numeric order.
  /** @type {Map<string, {raw: RawExercise, name: string}>} */
  const byName = new Map();
  for (const entry of resolved) {
    const winner = byName.get(entry.name);
    if (!winner || entry.raw.id < winner.raw.id) byName.set(entry.name, entry);
  }

  const entries = [...byName.values()].sort((a, b) => (a.raw.id < b.raw.id ? -1 : 1));
  /** @type {CatalogExercise[]} */
  const exercises = [];
  /** @type {Record<string, string[]>} */
  const instructions = {};
  for (const { raw, name } of entries) {
    const { primary, secondary } = mapMuscles(raw.target, raw.secondary_muscles ?? [], raw.id);
    if (primary.length === 0) {
      throw new Error(
        `Exercise ${raw.id} ("${raw.name}") has no primary region: target "${raw.target}" maps to nothing. Fix the vocabulary or exclude the exercise.`,
      );
    }
    exercises.push({
      id: raw.id,
      name: titleCase(name),
      equipment: /** @type {string} */ (equipmentGroup(raw.equipment)),
      equipment_detail: raw.equipment,
      target: raw.target,
      primary,
      secondary,
    });
    const steps = raw.instruction_steps?.en ?? (raw.instructions?.en ? [raw.instructions.en] : []);
    if (steps.length > 0) instructions[raw.id] = steps;
  }
  return { catalog: { version: 1, exercises }, instructions };
}

/**
 * One exercise per line: compact, and a dataset update shows up as a readable diff.
 * @param {{version: number, exercises: CatalogExercise[]}} catalog
 * @returns {string}
 */
export function formatCatalog(catalog) {
  const lines = catalog.exercises.map((exercise) => JSON.stringify(exercise));
  return `{"version":${catalog.version},"exercises":[\n${lines.join(",\n")}\n]}\n`;
}

/**
 * @param {Record<string, string[]>} instructions
 * @returns {string}
 */
export function formatInstructions(instructions) {
  const lines = Object.entries(instructions).map(
    ([id, steps]) => `${JSON.stringify(id)}:${JSON.stringify(steps)}`,
  );
  return `{\n${lines.join(",\n")}\n}\n`;
}
