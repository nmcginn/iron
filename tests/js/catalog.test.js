import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import {
  buildCatalog,
  cleanName,
  equipmentGroup,
  formatCatalog,
  mapMuscles,
} from "../../tools/catalog-lib.mjs";
import { REGION_IDS } from "../../web/js/core/regions.js";

/**
 * @param {string} id
 * @param {string} name
 * @param {Record<string, unknown>} [extra]
 */
function raw(id, name, extra = {}) {
  return {
    id,
    name,
    category: "upper arms",
    equipment: "dumbbell",
    target: "biceps",
    secondary_muscles: [],
    instruction_steps: { en: [`Do ${name}.`] },
    ...extra,
  };
}

/** @param {unknown[]} rawExercises */
function names(rawExercises) {
  // The fixture is deliberately loose JSON, as the dataset is.
  return buildCatalog(/** @type {never} */ (rawExercises)).catalog.exercises.map((e) => e.name);
}

test("male and female tags are stripped from names", () => {
  assert.equal(cleanName("barbell curl (male)"), "Barbell Curl");
  assert.equal(cleanName("barbell curl (female)"), "Barbell Curl");
  assert.equal(cleanName("single leg squat (pistol) male"), "Single Leg Squat (Pistol)");
});

test("known dataset typos are corrected as whole words only", () => {
  assert.equal(cleanName("cable revers fly"), "Cable Reverse Fly");
  assert.equal(cleanName("cable reverse fly"), "Cable Reverse Fly");
  assert.equal(cleanName("barbell sitted leg raise"), "Barbell Seated Leg Raise");
  assert.equal(cleanName("sled 45в° press"), "Sled 45° Press");
});

test("title case lowercases small words except at the start of the name or a parenthetical", () => {
  assert.equal(cleanName("the bar of the day"), "The Bar of the Day");
  assert.equal(cleanName("barbell curl with a twist"), "Barbell Curl with a Twist");
  assert.equal(cleanName("cable curl (with rope)"), "Cable Curl (With Rope)");
  assert.equal(cleanName("push-up"), "Push-Up");
  assert.equal(cleanName("3/4 sit-up"), "3/4 Sit-Up");
  assert.equal(cleanName("45° side bend"), "45° Side Bend");
  assert.equal(cleanName("squat (back pov)"), "Squat (Back POV)");
});

test("a v. 2 variant is dropped when its base exists with the same equipment", () => {
  const result = names([
    raw("0078", "barbell rear lunge", { equipment: "barbell" }),
    raw("0077", "barbell rear lunge v. 2", { equipment: "barbell" }),
    raw("0079", "barbell rear lunge v. 3", { equipment: "barbell" }),
  ]);
  assert.deepEqual(result, ["Barbell Rear Lunge"]);
});

test("a v. 2 variant keeps its exercise, minus the suffix, when no base exists", () => {
  assert.deepEqual(names([raw("0186", "cable lying triceps extension v. 2")]), [
    "Cable Lying Triceps Extension",
  ]);
});

test("a variant whose base only exists on other equipment is not dropped", () => {
  const result = names([
    raw("0001", "squat", { equipment: "body weight" }),
    raw("0002", "squat v. 2", { equipment: "barbell" }),
  ]);
  // Same final name, so step 4 keeps the lowest id: the two are one exercise either way.
  assert.deepEqual(result, ["Squat"]);
});

test("a variant is not dropped because of a base we filtered out", () => {
  const result = names([
    raw("0001", "lever press", { equipment: "leverage machine" }),
    raw("0002", "lever press v. 2", { equipment: "dumbbell" }),
  ]);
  assert.deepEqual(result, ["Lever Press"]);
});

test("duplicate names keep the lowest id", () => {
  const { catalog } = buildCatalog(
    /** @type {never} */ ([
      raw("0900", "push-up (male)", { equipment: "body weight", target: "pectorals" }),
      raw("0662", "push-up", { equipment: "body weight", target: "pectorals" }),
      raw("0901", "push-up (female)", { equipment: "body weight", target: "pectorals" }),
    ]),
  );
  assert.deepEqual(
    catalog.exercises.map((e) => [e.id, e.name]),
    [["0662", "Push-Up"]],
  );
});

test("cardio exercises are dropped even on equipment we keep", () => {
  assert.deepEqual(
    names([
      raw("0001", "kettlebell swing marathon", { category: "cardio", equipment: "kettlebell" }),
      raw("0002", "kettlebell swing", { equipment: "kettlebell" }),
    ]),
    ["Kettlebell Swing"],
  );
});

test("equipment we do not have is dropped, and the groups follow PLAN", () => {
  assert.deepEqual(names([raw("0001", "lever curl", { equipment: "leverage machine" })]), []);
  assert.equal(equipmentGroup("body weight"), "bodyweight");
  assert.equal(equipmentGroup("weighted"), "bodyweight");
  assert.equal(equipmentGroup("ez barbell"), "barbell");
  assert.equal(equipmentGroup("olympic barbell"), "barbell");
  assert.equal(equipmentGroup("trap bar"), "barbell");
  assert.equal(equipmentGroup("resistance band"), "band");
  assert.equal(equipmentGroup("smith machine"), null);
});

test("core maps to abs and obliques, and delts to both delt regions", () => {
  assert.deepEqual(mapMuscles("core", [], "x"), { primary: ["abs", "obliques"], secondary: [] });
  assert.deepEqual(mapMuscles("delts", [], "x"), {
    primary: ["front_delts", "rear_delts"],
    secondary: [],
  });
});

test("a region that is both target and secondary ends up primary only", () => {
  assert.deepEqual(mapMuscles("delts", ["shoulders", "triceps", "rear deltoids"], "x"), {
    primary: ["front_delts", "rear_delts"],
    secondary: ["triceps"],
  });
});

test("ignored terms add no regions, and terms are case-insensitive", () => {
  assert.deepEqual(mapMuscles("Pectorals", ["Ankles", "feet"], "x"), {
    primary: ["chest"],
    secondary: [],
  });
});

test("an unknown muscle term fails the build, naming the term and the exercise", () => {
  assert.throws(
    () =>
      buildCatalog(
        /** @type {never} */ ([raw("4242", "dumbbell shrug", { target: "neck flexors" })]),
      ),
    /neck flexors.*4242/,
  );
  assert.throws(() => mapMuscles("biceps", ["toes"], "0007"), /"toes".*0007/);
});

test("an exercise with no primary region fails the build", () => {
  assert.throws(
    () =>
      buildCatalog(/** @type {never} */ ([raw("0500", "kettlebell march", { target: "feet" })])),
    /0500.*no primary region/,
  );
});

test("output is sorted by id and identical however the input is ordered", () => {
  const input = [
    raw("0300", "dumbbell curl"),
    raw("0100", "dumbbell fly", { target: "pectorals" }),
    raw("0200", "dumbbell row", { target: "lats" }),
  ];
  const forward = formatCatalog(buildCatalog(/** @type {never} */ (input)).catalog);
  const backward = formatCatalog(buildCatalog(/** @type {never} */ ([...input].reverse())).catalog);
  assert.equal(forward, backward);
  assert.deepEqual(
    JSON.parse(forward).exercises.map((/** @type {{id: string}} */ e) => e.id),
    ["0100", "0200", "0300"],
  );
});

test("an exercise carries the PLAN fields and its English steps go to instructions", () => {
  const { catalog, instructions } = buildCatalog(
    /** @type {never} */ ([
      raw("0007", "cable lateral raise", {
        equipment: "cable",
        target: "delts",
        secondary_muscles: ["traps"],
        instruction_steps: { en: ["Step one.", "Step two."], es: ["Paso uno."] },
      }),
    ]),
  );
  assert.deepEqual(catalog, {
    version: 1,
    exercises: [
      {
        id: "0007",
        name: "Cable Lateral Raise",
        equipment: "cable",
        equipment_detail: "cable",
        target: "delts",
        primary: ["front_delts", "rear_delts"],
        secondary: ["traps"],
      },
    ],
  });
  assert.deepEqual(instructions, { "0007": ["Step one.", "Step two."] });
});

// The committed catalog (generated from the real dataset by `make catalog`).
const committed = JSON.parse(readFileSync("web/data/exercises.json", "utf8"));
/** @type {{id: string, name: string, equipment: string, primary: string[], secondary: string[]}[]} */
const exercises = committed.exercises;

test("the committed catalog has 900 to 1,100 exercises and is within the 200 KB budget", () => {
  assert.ok(exercises.length >= 900 && exercises.length <= 1100, `${exercises.length} exercises`);
  assert.ok(statSync("web/data/exercises.json").size <= 200 * 1024);
});

test("every committed exercise has a primary region and only known regions", () => {
  for (const e of exercises) {
    assert.ok(e.primary.length > 0, `${e.id} ${e.name} has no primary region`);
    for (const region of [...e.primary, ...e.secondary]) {
      assert.ok(REGION_IDS.includes(/** @type {never} */ (region)), `${e.id}: ${region}`);
    }
    assert.ok(
      e.secondary.every((region) => !e.primary.includes(region)),
      `${e.id} lists a region as both primary and secondary`,
    );
  }
});

test("committed ids are unique 4-digit strings and names are unique and clean", () => {
  assert.equal(new Set(exercises.map((e) => e.id)).size, exercises.length);
  assert.equal(new Set(exercises.map((e) => e.name)).size, exercises.length);
  for (const e of exercises) {
    assert.match(e.id, /^\d{4}$/);
    assert.doesNotMatch(e.name, /\((male|female)\)| v\. |\bmale\b|\bfemale\b/i);
    assert.equal(e.name, e.name.trim());
  }
});

test("committed equipment groups are the six we keep", () => {
  const groups = new Set(exercises.map((e) => e.equipment));
  assert.deepEqual([...groups].sort(), [
    "band",
    "barbell",
    "bodyweight",
    "cable",
    "dumbbell",
    "kettlebell",
  ]);
});

test("well-known committed exercises have the regions a lifter expects", () => {
  const byName = new Map(exercises.map((e) => [e.name, e]));
  assert.deepEqual(byName.get("Dumbbell Bench Press")?.primary, ["chest"]);
  assert.ok(byName.get("Dumbbell Bench Press")?.secondary.includes("triceps"));
  assert.deepEqual(byName.get("Push-Up")?.primary, ["chest"]);
  assert.deepEqual(byName.get("Cable Lateral Raise")?.primary, ["front_delts", "rear_delts"]);
});

// The screens can't know this before loading the file, so they offer How to on every one (D45).
test("every committed exercise has instructions", () => {
  const instructions = JSON.parse(readFileSync("web/data/instructions.json", "utf8"));
  for (const e of exercises) {
    assert.ok(Array.isArray(instructions[e.id]) && instructions[e.id].length > 0, `${e.id}`);
  }
});
