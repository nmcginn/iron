import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  buildExercise,
  customExercisesFrom,
  cycleRegion,
  deleteErrorText,
  EQUIPMENT,
  exerciseName,
  isSettings,
  markSaved,
  mergeCatalog,
  NO_SETTINGS,
  withExercise,
  withFetched,
  withoutExercise,
} from "../../web/js/core/custom-exercises.js";
import { muscleLoad } from "../../web/js/core/muscles.js";
import { searchExercises } from "../../web/js/core/search.js";

/** @typedef {import("../../web/js/core/custom-exercises.js").CustomExercise} CustomExercise */
/** @typedef {import("../../web/js/core/regions.js").Region} Region */
/** @typedef {import("../../web/js/core/muscles.js").Load} Load */

/** @param {string} id @param {string} [name] @returns {CustomExercise} */
const squat = (id, name = "Titan Belt Squat") => ({
  id,
  name,
  equipment: "cable",
  primary: ["quads"],
  secondary: ["glutes"],
});
/** @type {CustomExercise} */
const bench = {
  id: "0025",
  name: "Barbell Bench Press",
  equipment: "barbell",
  primary: ["chest"],
  secondary: ["triceps"],
};
/** @param {[Region, Load][]} entries */
const load = (...entries) => new Map(entries);

test("the form's equipment groups are exactly the catalog's", () => {
  const { exercises } = JSON.parse(readFileSync("web/data/exercises.json", "utf8"));
  const used = new Set(exercises.map((/** @type {{equipment: string}} */ e) => e.equipment));
  assert.deepEqual(EQUIPMENT.map((g) => g.id).sort(), [...used].sort());
});

test("tapping a muscle goes main, also worked, off, and leaves the other muscles alone", () => {
  const start = load(["chest", "primary"]);
  const once = cycleRegion(start, "quads");
  assert.deepEqual([...once], [...load(["chest", "primary"], ["quads", "primary"])]);
  const twice = cycleRegion(once, "quads");
  assert.equal(twice.get("quads"), "secondary");
  const thrice = cycleRegion(twice, "quads");
  assert.deepEqual([...thrice], [...start]);
  assert.deepEqual([...start], [["chest", "primary"]], "the input is not changed");
});

test("a filled form becomes an exercise with a tidy name and its muscles in body order", () => {
  const built = buildExercise({
    id: "c_1",
    name: "  Titan \n Belt  Squat ",
    equipment: "cable",
    load: load(["quads", "primary"], ["glutes", "secondary"], ["abs", "primary"]),
  });
  assert.deepEqual(built, {
    ok: true,
    exercise: {
      id: "c_1",
      name: "Titan Belt Squat",
      equipment: "cable",
      primary: ["abs", "quads"],
      secondary: ["glutes"],
    },
  });
});

test("a form with something missing says what to do about it", () => {
  const good = { id: "c_1", name: "Squat", equipment: "cable", load: load(["quads", "primary"]) };
  /** @param {Partial<typeof good>} over */
  const message = (over) => {
    const built = buildExercise({ ...good, ...over });
    return built.ok ? null : built.message;
  };
  assert.equal(message({}), null);
  assert.equal(message({ name: "  " }), "Give the exercise a name.");
  assert.match(message({ load: load() }) ?? "", /at least one main muscle/);
  assert.match(message({ load: load(["quads", "secondary"]) }) ?? "", /at least one main muscle/);
  // Counted in characters, as the server does: each of these is two UTF-16 units.
  assert.equal(message({ name: "💪".repeat(60) }), null);
  assert.match(message({ name: "💪".repeat(61) }) ?? "", /61 characters long; the limit is 60/);
});

test("merged in, a custom exercise is searched and lights the map like any other", () => {
  const { catalog, byId } = mergeCatalog([bench], [squat("c_1")]);
  assert.deepEqual(
    searchExercises(catalog, "belt sq").results.map((e) => e.id),
    ["c_1"],
  );
  assert.deepEqual(
    searchExercises(catalog, "", { equipment: "cable" }).results.map((e) => e.id),
    ["c_1"],
  );
  assert.deepEqual([...muscleLoad(["c_1"], byId)].sort(), [
    ["glutes", "secondary"],
    ["quads", "primary"],
  ]);
});

test("a missing exercise is Deleted if someone made it, and Unknown if it was built in", () => {
  const { byId } = mergeCatalog([bench], [squat("c_1")]);
  assert.equal(exerciseName("c_1", byId), "Titan Belt Squat");
  assert.equal(exerciseName("0025", byId), "Barbell Bench Press");
  assert.equal(exerciseName("c_2", byId), "Deleted exercise");
  assert.equal(exerciseName("9999", byId), "Unknown exercise");
});

test("the server's list replaces ours but never drops what it hasn't been told yet", () => {
  let s = withExercise(NO_SETTINGS, squat("c_old"));
  s = markSaved(s, squat("c_old"));
  s = withExercise(s, squat("c_new"));
  s = withExercise(s, squat("c_edited", "New Name"));
  const after = withFetched(s, [squat("c_edited", "Old Name"), squat("c_other")]);
  const names = Object.fromEntries(after.custom_exercises.map((e) => [e.id, e.name]));
  assert.deepEqual(names, {
    c_other: "Titan Belt Squat", // made on another phone
    c_new: "Titan Belt Squat", // not sent yet
    c_edited: "New Name", // our edit is newer than the server's copy
    // c_old was deleted on another phone
  });
  assert.deepEqual(after.unsaved_exercise_ids, ["c_new", "c_edited"]);
});

test("a fetch that changes nothing gives back the same object, whatever the order", () => {
  let s = NO_SETTINGS;
  for (const e of [squat("c_1"), squat("c_2")]) s = markSaved(withExercise(s, e), e);
  assert.equal(withFetched(s, [squat("c_2"), squat("c_1")]), s);
  assert.notEqual(withFetched(s, [squat("c_2")]), s);
  assert.notEqual(withFetched(s, [squat("c_2"), squat("c_1", "Renamed")]), s);
});

test("an exercise edited while it was being saved still has to be sent", () => {
  const sent = squat("c_1");
  const s = withExercise(withExercise(NO_SETTINGS, sent), squat("c_1", "Renamed"));
  assert.deepEqual(markSaved(s, sent).unsaved_exercise_ids, ["c_1"]);
  assert.deepEqual(markSaved(s, squat("c_1", "Renamed")).unsaved_exercise_ids, []);
});

test("saving one twice keeps one, and removing it leaves nothing to send", () => {
  const s = withExercise(withExercise(NO_SETTINGS, squat("c_1")), squat("c_1", "Renamed"));
  assert.deepEqual(s.custom_exercises, [squat("c_1", "Renamed")]);
  assert.deepEqual(s.unsaved_exercise_ids, ["c_1"]);
  assert.deepEqual(withoutExercise(s, "c_1"), NO_SETTINGS);
});

test("a list from the server keeps only what the app can draw", () => {
  assert.deepEqual(customExercisesFrom(undefined), [], "a server older than this app");
  assert.deepEqual(customExercisesFrom({}), []);
  const reply = [
    { ...squat("c_1"), added_later: true },
    { ...squat("c_2"), primary: ["wings"] },
    { ...squat("0025") },
    null,
  ];
  assert.deepEqual(customExercisesFrom(reply), [squat("c_1")]);
  assert.equal(isSettings({ custom_exercises: [null], unsaved_exercise_ids: [] }), false);
});

test("a delete that fails says why and what to do", () => {
  assert.match(deleteErrorText({ kind: "offline" }), /You're offline/);
  assert.match(deleteErrorText({ kind: "auth" }), /Sign in/);
  assert.match(deleteErrorText({ kind: "storage" }), /Free some space/);
  assert.match(deleteErrorText({ kind: "server" }), /Try again in a moment/);
});
