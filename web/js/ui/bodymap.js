// The muscle map: a front and a back body drawn once, then recoloured by toggling classes.
// Rebuilding the SVG on every selection would be slow and would throw away the nodes; the
// polygons here live as long as the screen does (PLAN § Muscle map, CLAUDE.md priority 3).

import { describeLoad, muscleLoad } from "../core/muscles.js";
import { HEAT_STEPS } from "../core/progress.js";
import { REGION_IDS } from "../core/regions.js";
import { BODY } from "./body-data.js";
import { svg } from "./dom.js";

/** @typedef {import("../core/regions.js").Region} Region */
/** @typedef {ReadonlyMap<Region, "primary" | "secondary">} Load */

/** Polygons by region, so an update never searches the DOM. @type {WeakMap<Element, Map<Region, SVGPolygonElement[]>>} */
const polygonsByMap = new WeakMap();

/**
 * Fills `container` with the front and back views side by side. Call once per screen.
 * @param {HTMLElement} container
 */
export function renderBodyMap(container) {
  /** @type {Map<Region, SVGPolygonElement[]>} */
  const byRegion = new Map(REGION_IDS.map((id) => [id, []]));
  container.classList.add("bodymap");
  const views = /** @type {const} */ (["front", "back"]).map((view) => {
    const root = svg("svg", {
      viewBox: "0 0 1000 2000",
      class: `bodymap-view bodymap-${view}`,
      "aria-hidden": "true",
      focusable: "false",
    });
    for (const points of BODY.base[view]) {
      root.append(svg("polygon", { points, class: "bodymap-base" }));
    }
    for (const region of REGION_IDS) {
      for (const points of BODY[view][region] ?? []) {
        const polygon = /** @type {SVGPolygonElement} */ (
          svg("polygon", {
            points,
            class: "bodymap-muscle",
            "data-region": region,
            "data-view": view,
          })
        );
        byRegion.get(region)?.push(polygon);
        root.append(polygon);
      }
    }
    return root;
  });
  polygonsByMap.set(container, byRegion);
  container.replaceChildren(...views);
}

/**
 * Recolours the map. It only toggles `is-primary`, `is-secondary` and `is-preview` on the
 * existing polygons. `preview` is what the focused or hovered exercise would add, drawn as a
 * dashed outline on top of whatever is already lit.
 *
 * @param {HTMLElement} container a container passed to `renderBodyMap`
 * @param {Load} load
 * @param {Load} [preview]
 */
export function updateBodyMap(container, load, preview) {
  const byRegion = polygonsByMap.get(container);
  if (!byRegion) return;
  for (const [region, polygons] of byRegion) {
    const level = load.get(region);
    const previewed = preview?.has(region) ?? false;
    for (const polygon of polygons) {
      polygon.classList.toggle("is-primary", level === "primary");
      polygon.classList.toggle("is-secondary", level === "secondary");
      polygon.classList.toggle("is-preview", previewed);
    }
  }
}

/**
 * A map with its screen-reader label and a one-line caption. Every screen uses this, so the
 * words and the colours always say the same thing.
 * @returns {{el: HTMLElement, map: HTMLElement, say: (words: string) => void}}
 */
function captionedMap() {
  const map = document.createElement("div");
  map.setAttribute("role", "img");
  renderBodyMap(map);
  const caption = document.createElement("p");
  caption.className = "dim map-caption";
  const el = document.createElement("section");
  el.className = "map-panel";
  el.setAttribute("aria-label", "Muscles worked");
  el.append(map, caption);
  return {
    el,
    map,
    say(words) {
      map.setAttribute("aria-label", words);
      if (caption.textContent !== words) caption.textContent = words;
    },
  };
}

/**
 * The map of one workout: main muscles in one colour, the others in a second.
 * @param {{verb?: string}} [options] how the caption starts; see `describeLoad`
 * @returns {{el: HTMLElement, update: (load: Load, preview?: Load) => void}}
 */
export function createBodyMapPanel({ verb } = {}) {
  const { el, map, say } = captionedMap();
  return {
    el,
    update(load, preview) {
      updateBodyMap(map, load, preview);
      say(describeLoad(load, verb));
    },
  };
}

/**
 * The map of a workout that is over, for a screen that redraws: built the first time there is
 * something to light, then only recoloured.
 * @param {{byId: ReadonlyMap<string, import("../core/muscles.js").Worked>}} exercises read on every
 *   call, because `ctx.byId` is replaced when the person's own exercises change
 * @returns {(exerciseIds: Iterable<string>) => HTMLElement | null} null when there is nothing to light
 */
export function createWorkedMap(exercises) {
  let panel = /** @type {ReturnType<typeof createBodyMapPanel> | null} */ (null);
  return (exerciseIds) => {
    const load = muscleLoad(exerciseIds, exercises.byId);
    if (load.size === 0) return null;
    panel ??= createBodyMapPanel({ verb: "Worked" });
    panel.update(load);
    return panel.el;
  };
}

/**
 * The map of a week: the more sets, the stronger the colour.
 * @returns {{el: HTMLElement, update: (heat: ReadonlyMap<Region, number>, words: string) => void}}
 *   `heat` is a step from 1 to HEAT_STEPS for each muscle worked
 */
export function createHeatMapPanel() {
  const { el, map, say } = captionedMap();
  return {
    el,
    update(heat, words) {
      for (const [region, polygons] of polygonsByMap.get(map) ?? []) {
        for (const polygon of polygons) {
          for (let step = 1; step <= HEAT_STEPS; step++) {
            polygon.classList.toggle(`heat-${step}`, heat.get(region) === step);
          }
        }
      }
      say(words);
    },
  };
}
