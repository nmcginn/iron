// Exercise picker search (PLAN § Exercise catalog, "Picker ranking"). Pure and allocation-light
// because it runs on every keystroke over ~1,100 exercises and has a 16 ms budget.

/**
 * @typedef {{id: string, name: string, equipment: string}} CatalogExercise
 * @typedef {{times_done?: number, last_done_at?: string}} ExerciseStatsLike
 * @typedef {{exercises?: Record<string, ExerciseStatsLike>}} StatsLike
 */

export const RECENT_LIMIT = 10;

/** @param {string} a @param {string} b @returns {number} plain code-unit order; `localeCompare` is far too slow here */
function byText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** @param {string} ch @returns {boolean} */
function isWordChar(ch) {
  return (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9") || ch > "\u007f";
}

/**
 * @param {string} haystack lowercased name
 * @param {string} token lowercased
 * @returns {boolean} true if token occurs at the start of a word (after a space, hyphen, slash or bracket)
 */
function matchesWordStart(haystack, token) {
  let from = haystack.indexOf(token);
  while (from !== -1) {
    if (from === 0 || !isWordChar(haystack.charAt(from - 1))) return true;
    from = haystack.indexOf(token, from + 1);
  }
  return false;
}

/**
 * @param {CatalogExercise[]} catalog
 * @param {string} query
 * @param {{equipment?: string, stats?: StatsLike | null}} [options] `equipment` is a catalog
 *   equipment group; omit it, or pass "all", for no filter
 * @returns {{recent: CatalogExercise[], results: CatalogExercise[]}}
 *   An empty query returns `recent` (up to 10 exercises with history, newest first) and
 *   `results` as the whole filtered catalog A–Z. A query returns no `recent`, and `results`
 *   ranked: name starts with the first word typed, then a typed word starts a word of the
 *   name, then any substring match. Ties go to the more-done exercise, then name.
 */
export function searchExercises(catalog, query, options = {}) {
  const { equipment, stats } = options;
  const exerciseStats = stats?.exercises ?? {};
  const pool =
    !equipment || equipment === "all" ? catalog : catalog.filter((e) => e.equipment === equipment);
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);

  if (tokens.length === 0) {
    const recent = pool
      .filter((e) => exerciseStats[e.id]?.last_done_at)
      .sort((a, b) =>
        byText(exerciseStats[b.id]?.last_done_at ?? "", exerciseStats[a.id]?.last_done_at ?? ""),
      )
      .slice(0, RECENT_LIMIT);
    const results = [...pool].sort((a, b) => byText(a.name.toLowerCase(), b.name.toLowerCase()));
    return { recent, results };
  }

  const first = tokens[0] ?? "";
  /** @type {{exercise: CatalogExercise, lower: string, rank: number, done: number}[]} */
  const hits = [];
  for (const exercise of pool) {
    const lower = exercise.name.toLowerCase();
    if (!tokens.every((t) => lower.includes(t))) continue;
    const rank = lower.startsWith(first)
      ? 0
      : tokens.some((t) => matchesWordStart(lower, t))
        ? 1
        : 2;
    hits.push({ exercise, lower, rank, done: exerciseStats[exercise.id]?.times_done ?? 0 });
  }
  hits.sort((a, b) => a.rank - b.rank || b.done - a.done || byText(a.lower, b.lower));
  return { recent: [], results: hits.map((h) => h.exercise) };
}
