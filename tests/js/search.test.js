import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { searchExercises } from "../../web/js/core/search.js";

/** @param {string} id @param {string} name @param {string} [equipment] */
const ex = (id, name, equipment = "cable") => ({ id, name, equipment });

/** @param {{id: string}[]} list */
const ids = (list) => list.map((e) => e.id);

const CATALOG = [
  ex("1", "Cable Lateral Raise"),
  ex("2", "Lateral Raise", "dumbbell"),
  ex("3", "Front Raise", "dumbbell"),
  ex("4", "Dumbbell Bench Press", "dumbbell"),
  ex("5", "Incline Bench Press", "barbell"),
  ex("6", "Push-Up", "bodyweight"),
  ex("7", "Reverse Lateral Raise", "cable"),
  ex("10", "Decline Curl-Up", "bodyweight"),
];

test("a name that starts with the query ranks above a word start", () => {
  assert.deepEqual(ids(searchExercises(CATALOG, "lat").results), ["2", "1", "7"]);
});

test("a word start ranks above a match in the middle of a word", () => {
  const catalog = [ex("d", "Scurl Thing"), ex("a", "Overhead Curl"), ex("c", "Curl")];
  assert.deepEqual(ids(searchExercises(catalog, "curl").results), ["c", "a", "d"]);
});

test("a hyphen or bracket starts a word", () => {
  assert.deepEqual(ids(searchExercises(CATALOG, "up").results), ["10", "6"]);
  assert.deepEqual(ids(searchExercises([ex("a", "Curl (With Rope)")], "rope").results), ["a"]);
});

test("every typed word must appear, in any order", () => {
  assert.deepEqual(ids(searchExercises(CATALOG, "dumb bench").results), ["4"]);
  assert.deepEqual(ids(searchExercises(CATALOG, "bench dumb").results), ["4"]);
  assert.deepEqual(searchExercises(CATALOG, "bench cable").results, []);
});

test("ties break on times done, most first, then on name", () => {
  const catalog = [ex("a", "Overhead Curl"), ex("b", "Hammer Curl"), ex("c", "Zottman Curl")];
  assert.deepEqual(ids(searchExercises(catalog, "curl").results), ["b", "a", "c"]);
  const stats = { exercises: { c: { times_done: 9 }, a: { times_done: 2 } } };
  assert.deepEqual(ids(searchExercises(catalog, "curl", { stats }).results), ["c", "a", "b"]);
});

test("times done never lifts a worse match above a better one", () => {
  const catalog = [ex("a", "Curl"), ex("b", "Hammer Curl")];
  const stats = { exercises: { b: { times_done: 99 } } };
  assert.deepEqual(ids(searchExercises(catalog, "curl", { stats }).results), ["a", "b"]);
});

test("matching ignores case and extra spaces", () => {
  assert.deepEqual(ids(searchExercises(CATALOG, "  CABLE   lateral ").results), ["1"]);
});

test("a query with no match gives empty lists, not an error", () => {
  assert.deepEqual(searchExercises(CATALOG, "zzzz"), { recent: [], results: [] });
});

test("the equipment chip narrows a query", () => {
  assert.deepEqual(ids(searchExercises(CATALOG, "raise", { equipment: "dumbbell" }).results), [
    "3",
    "2",
  ]);
  assert.deepEqual(ids(searchExercises(CATALOG, "raise", { equipment: "all" }).results), [
    "1",
    "3",
    "2",
    "7",
  ]);
});

test("an empty query lists the whole catalog A to Z with recent exercises on top, newest first", () => {
  const stats = {
    exercises: {
      3: { times_done: 1, last_done_at: "2026-12-10T10:00:00Z" },
      5: { times_done: 4, last_done_at: "2026-12-17T10:00:00Z" },
      999: { times_done: 1, last_done_at: "2026-12-18T10:00:00Z" },
    },
  };
  const { recent, results } = searchExercises(CATALOG, "", { stats });
  assert.deepEqual(ids(recent), ["5", "3"]);
  assert.equal(results.length, CATALOG.length);
  assert.deepEqual(
    results.map((e) => e.name),
    [...CATALOG.map((e) => e.name)].sort(),
  );
});

test("a whitespace-only query counts as empty", () => {
  const { results } = searchExercises(CATALOG, "   ");
  assert.equal(results.length, CATALOG.length);
});

test("with no history at all, recent is empty and the list is still there", () => {
  for (const stats of [null, undefined, {}, { exercises: {} }]) {
    const { recent, results } = searchExercises(CATALOG, "", { stats });
    assert.deepEqual(recent, []);
    assert.equal(results.length, CATALOG.length);
  }
});

test("recent holds at most 10 exercises", () => {
  const catalog = Array.from({ length: 15 }, (_, i) => ex(`id${i}`, `Move ${i}`));
  const stats = {
    exercises: Object.fromEntries(
      catalog.map((e, i) => [
        e.id,
        { last_done_at: `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z` },
      ]),
    ),
  };
  const { recent } = searchExercises(catalog, "", { stats });
  assert.equal(recent.length, 10);
  assert.equal(recent[0]?.id, "id14");
});

test("the equipment chip narrows recent as well as the list", () => {
  const stats = {
    exercises: {
      1: { last_done_at: "2026-12-10T10:00:00Z" },
      3: { last_done_at: "2026-12-11T10:00:00Z" },
    },
  };
  const { recent, results } = searchExercises(CATALOG, "", { stats, equipment: "cable" });
  assert.deepEqual(ids(recent), ["1"]);
  assert.ok(results.every((e) => e.equipment === "cable"));
});

test("the real catalog puts Cable Lateral Raise first when it is typed out", () => {
  const { exercises } = JSON.parse(readFileSync("web/data/exercises.json", "utf8"));
  assert.equal(
    searchExercises(exercises, "cable lateral raise").results[0]?.name,
    "Cable Lateral Raise",
  );
});

test("re-filtering a 1,100-exercise catalog takes under 16 ms per keystroke on average", () => {
  const words = ["cable", "curl", "press", "row", "raise", "fly", "squat", "lunge", "pull", "push"];
  const catalog = Array.from({ length: 1100 }, (_, i) =>
    ex(
      String(i).padStart(4, "0"),
      `${words[i % 10]} ${words[(i * 7) % 10]} variation ${i}`,
      i % 2 ? "cable" : "dumbbell",
    ),
  );
  const stats = {
    exercises: Object.fromEntries(
      catalog.slice(0, 200).map((e, i) => [
        e.id,
        {
          times_done: i,
          last_done_at: `2026-12-${String(1 + (i % 28)).padStart(2, "0")}T00:00:00Z`,
        },
      ]),
    ),
  };
  const queries = ["c", "ca", "cab", "cable r", "pr", "e", "variation 9", "zz", "", "fly squat"];
  const runs = 100;
  const start = performance.now();
  for (let i = 0; i < runs; i++) {
    searchExercises(catalog, queries[i % queries.length] ?? "", { stats });
  }
  const average = (performance.now() - start) / runs;
  assert.ok(average < 16, `average ${average.toFixed(2)} ms per query`);
});
