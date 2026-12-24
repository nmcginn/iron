// Loads the generated files in web/data/: the exercise catalog, and the steps for doing each
// exercise (PLAN § Exercise catalog, § Exercise instructions).

/**
 * @typedef {import("../core/regions.js").Region} Region
 * @typedef {{id: string, name: string, equipment: string, primary: Region[], secondary: Region[]}} Exercise
 *   what the app uses of an exercise. The file has a little more, and a custom exercise has
 *   exactly this.
 * @typedef {{ok: true, catalog: Exercise[]} | {ok: false, message: string}} CatalogResult
 * @typedef {{ok: true, value: Record<string, string[]>} | {ok: false, message: string}} InstructionsResult
 *   steps by exercise id
 */

/** @returns {Promise<CatalogResult>} */
export async function loadCatalog() {
  try {
    const res = await fetch("data/exercises.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    /** @type {Exercise[]} */
    const catalog = body.exercises;
    if (!Array.isArray(catalog)) throw new Error("no exercises list");
    return { ok: true, catalog };
  } catch {
    return {
      ok: false,
      message:
        "Couldn't load the exercise list. Check your connection and reload. Any workout in progress is safe on this phone.",
    };
  }
}

/** Past this a weak signal isn't going to deliver, and Try again is better than waiting on. */
const INSTRUCTIONS_WAIT_MS = 20_000;

/** @type {Promise<InstructionsResult> | null} */
let instructions = null;

/**
 * The steps for every exercise. The file is about 500 KB, so nothing asks for it before someone
 * taps How to. Fetched once per visit: two quick taps share one request, a success is kept, and
 * a failure never is, so asking again tries again.
 * @returns {Promise<InstructionsResult>}
 */
export function loadInstructions() {
  instructions ??= fetchInstructions().then((result) => {
    if (!result.ok) instructions = null;
    return result;
  });
  return instructions;
}

/** @returns {Promise<InstructionsResult>} */
async function fetchInstructions() {
  try {
    const signal = AbortSignal.timeout(INSTRUCTIONS_WAIT_MS);
    const res = await fetch("data/instructions.json", { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const value = await res.json();
    if (!isInstructions(value)) throw new Error("not steps by exercise id");
    return { ok: true, value };
  } catch {
    return {
      ok: false,
      message: "Couldn't load the steps. Check your connection, then try again.",
    };
  }
}

/** @param {unknown} value @returns {value is Record<string, string[]>} */
const isInstructions = (value) =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every(
    (steps) => Array.isArray(steps) && steps.every((step) => typeof step === "string"),
  );
