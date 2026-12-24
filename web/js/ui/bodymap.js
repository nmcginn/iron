// The muscle map: a front and a back body drawn once, then recoloured by toggling classes.
// Rebuilding the SVG on every selection would be slow and would throw away the nodes; the
// polygons here live as long as the screen does (PLAN § Muscle map, CLAUDE.md priority 3).

import { describeLoad } from "../core/muscles.js";
import { REGION_IDS } from "../core/regions.js";
import { BODY } from "./body-data.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** @typedef {import("../core/regions.js").Region} Region */
/** @typedef {ReadonlyMap<Region, "primary" | "secondary">} Load */

/** Polygons by region, so an update never searches the DOM. @type {WeakMap<Element, Map<Region, SVGPolygonElement[]>>} */
const polygonsByMap = new WeakMap();

/**
 * @param {string} tag
 * @param {Record<string, string>} attrs
 * @returns {SVGElement}
 */
function svg(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}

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
 *
 * @param {{verb?: string}} [options] how the caption starts; see `describeLoad`
 * @returns {{el: HTMLElement, update: (load: Load, preview?: Load) => void}}
 */
export function createBodyMapPanel({ verb } = {}) {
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
    update(load, preview) {
      updateBodyMap(map, load, preview);
      const words = describeLoad(load, verb);
      map.setAttribute("aria-label", words);
      if (caption.textContent !== words) caption.textContent = words;
    },
  };
}
