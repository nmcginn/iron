// What a workout's summary looks like: headline, volume, comparison, muscle map, records and
// exercises. It knows nothing about saving, so any screen that has a SummaryView can draw it.
// The words come from core's summaryViewModel.

import { formatVolume } from "../core/format.js";
import { muscleLoad } from "../core/muscles.js";
import { countUpValue } from "../core/summary-view.js";
import { createBodyMapPanel } from "./bodymap.js";
import { h } from "./dom.js";

/** @typedef {import("../core/summary-view.js").SummaryView} SummaryView */

const COUNT_UP_MS = 900;

/** @returns {boolean} */
function prefersReducedMotion() {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** @param {string} title @param {Node[]} items @returns {HTMLElement} */
function section(title, items) {
  return h(
    "section",
    { class: "summary-section" },
    h("h2", null, title),
    h("ul", { class: "stat-list" }, items),
  );
}

/**
 * Make one per visit to a screen and call `update` as often as needed: the count-up runs once,
 * and the map's SVG is built once and then only recoloured.
 *
 * @param {{byId: ReadonlyMap<string, import("../core/muscles.js").Worked>}} exercises read on every
 *   `update`, because `ctx.byId` is replaced when the person's own exercises change
 * @param {import("../core/format.js").Unit} unit the one the view was made with
 * @returns {{el: HTMLElement, update: (view: SummaryView) => void, destroy: () => void}}
 */
export function createSummaryBody(exercises, unit) {
  const el = h("div", null);
  let shown = /** @type {SummaryView | null} */ (null);
  let map = /** @type {ReturnType<typeof createBodyMapPanel> | null} */ (null);
  let counted = false;
  let frame = /** @type {number | null} */ (null);

  function stopCounting() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  }

  /** Counts the volume up the first time; every later redraw shows the final number. */
  function countUp(/** @type {HTMLElement} */ volume, /** @type {number} */ volumeLb) {
    stopCounting();
    volume.textContent = formatVolume(volumeLb, unit);
    const animate = !counted && !prefersReducedMotion();
    counted = true;
    if (!animate) return;
    const start = performance.now();
    const tick = (/** @type {number} */ now) => {
      volume.textContent = formatVolume(countUpValue(volumeLb, now - start, COUNT_UP_MS), unit);
      frame = now - start < COUNT_UP_MS ? requestAnimationFrame(tick) : null;
    };
    volume.textContent = formatVolume(0, unit);
    frame = requestAnimationFrame(tick);
  }

  /** @param {SummaryView} v @returns {HTMLElement | null} null when there is nothing to light */
  function mapFor(v) {
    const load = muscleLoad(v.exerciseIds, exercises.byId);
    if (load.size === 0) return null;
    map ??= createBodyMapPanel({ verb: "Worked" });
    map.update(load);
    return map.el;
  }

  return {
    el,
    update(v) {
      if (v === shown) return;
      shown = v;
      const volume = h("p", { class: "volume" });
      countUp(volume, v.volumeLb);
      const content = [
        h("h2", { class: v.isRecord ? "headline headline-record" : "headline" }, v.headline),
        volume,
        h("p", { class: "dim" }, "total volume"),
        h("p", { class: "comparison" }, v.comparison),
        h(
          "p",
          { class: "totals" },
          h("span", null, v.totals.duration),
          h("span", null, v.totals.sets),
          h("span", null, v.totals.reps),
        ),
        v.fun ? h("p", { class: "fun" }, `That's ${v.fun}.`) : null,
        mapFor(v),
        v.records.length
          ? section(
              "Records",
              v.records.map((r) =>
                h(
                  "li",
                  { class: "stat-row" },
                  h("strong", null, r.label),
                  h("span", null, r.detail),
                ),
              ),
            )
          : null,
        v.firsts.length
          ? section(
              "First time",
              v.firsts.map((name) => h("li", { class: "stat-row" }, h("strong", null, name))),
            )
          : null,
        section(
          "Exercises",
          v.perExercise.map((e) =>
            h(
              "li",
              { class: "stat-row" },
              h("strong", null, e.name),
              h("span", null, `Top set ${e.topSet}`),
              h("span", { class: "dim" }, e.volume),
            ),
          ),
        ),
      ];
      el.replaceChildren(...content.filter((n) => n !== null));
    },
    destroy: stopCounting,
  };
}
