// Loads the generated exercise catalog (web/data/exercises.json, PLAN § Exercise catalog).

/**
 * @typedef {import("../core/regions.js").Region} Region
 * @typedef {{id: string, name: string, equipment: string, equipment_detail: string,
 *   target: string, primary: Region[], secondary: Region[]}} Exercise
 * @typedef {{ok: true, catalog: Exercise[], byId: Map<string, Exercise>} | {ok: false, message: string}} CatalogResult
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
    return { ok: true, catalog, byId: new Map(catalog.map((e) => [e.id, e])) };
  } catch {
    return {
      ok: false,
      message:
        "Couldn't load the exercise list. Check your connection and reload. Any workout in progress is safe on this phone.",
    };
  }
}
