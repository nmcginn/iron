// #/progress: volume per week, sets per muscle for one week, and the exercises that have a chart of
// their own (PLAN § Progress).

import { exerciseName } from "../core/custom-exercises.js";
import { formatDay, formatNumber, formatVolume, formatWeek, volumeToUnit } from "../core/format.js";
import {
  addWeeks,
  CHART_WEEKS,
  describeSets,
  exercisesDone,
  PROGRESS_WEEKS,
  setsHeat,
  weeklySets,
  weeklyVolume,
  weekStart,
} from "../core/progress.js";
import { exercisePath } from "../core/routes.js";
import { count } from "../core/summary-view.js";
import { createHeatMapPanel } from "./bodymap.js";
import { barChart, rowBar } from "./chart.js";
import { h } from "./dom.js";
import { mountProgressPage } from "./progress-page.js";

/** @typedef {import("../core/progress.js").ProgressPoint} ProgressPoint */

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @returns {() => void} unmount
 */
export function mountProgress(root, ctx) {
  const { unit } = ctx.store.loadPrefs();
  // Coming back from an exercise puts you where you were, not at the top (Home forgets the place).
  const place = ctx.progressPlace;
  let weeksBack = place?.weeksBack ?? 0; // which week the muscles are for: 0 is this one

  const map = createHeatMapPanel(); // kept across redraws, which only recolour it

  const thisWeek = () => weekStart(ctx.now());
  /** @param {string} week */
  const weekText = (week) => (week === thisWeek() ? "This week" : formatWeek(week));

  /** @param {ProgressPoint[]} all @param {number} width */
  function volumeSection(all, width) {
    const weeks = weeklyVolume(all, { weeks: CHART_WEEKS, now: ctx.now() }).map((w) => ({
      value: volumeToUnit(w.volume_lb, unit),
      name: weekText(w.week),
      amount: formatVolume(w.volume_lb, unit),
    }));
    return h(
      "section",
      null,
      h("h2", null, "Volume per week"),
      // All bodyweight, or nothing lately: a chart of zeros would look like a broken one.
      weeks.some((w) => w.value > 0) &&
        barChart({
          bars: weeks.map((w) => ({ value: w.value, title: `${w.name}: ${w.amount}` })),
          width,
          number: formatNumber,
          from: weeks[0]?.name ?? "",
          to: weeks.at(-1)?.name ?? "",
        }),
      h(
        "ul",
        { class: "stat-list weeks" },
        weeks.map((w) => h("li", { class: "bar" }, h("span", null, w.name), w.amount)).reverse(),
      ),
    );
  }

  /** @param {ProgressPoint[]} all */
  function musclesSection(all) {
    const name = h("p", { role: "status" });
    const list = h("ul", { class: "stat-list" });
    /** @param {string} arrow @param {string} label @param {1 | -1} back */
    const step = (arrow, label, back) => {
      const onclick = () => {
        weeksBack += back;
        show();
      };
      return h(
        "button",
        { class: "icon-btn", type: "button", "aria-label": label, onclick },
        arrow,
      );
    };
    const previous = step("←", "Previous week", 1);
    const next = step("→", "Next week", -1);
    function show() {
      const week = addWeeks(thisWeek(), -weeksBack);
      const muscles = weeklySets(all, ctx.byId, { week });
      const most = muscles[0]?.sets ?? 0;
      name.textContent = weekText(week);
      previous.disabled = weeksBack >= PROGRESS_WEEKS - 1;
      next.disabled = weeksBack === 0;
      map.update(setsHeat(muscles), describeSets(muscles));
      list.hidden = muscles.length === 0;
      list.replaceChildren(
        ...muscles.map((m) =>
          h(
            "li",
            { class: "muscle" },
            h("span", null, m.label),
            rowBar(m.sets, most),
            h("span", null, count(m.sets, "set", "sets")),
          ),
        ),
      );
    }
    show();
    return h(
      "section",
      null,
      h("h2", null, "Sets per muscle"),
      h(
        "p",
        { class: "dim" },
        "Each set counts as 1 for the exercise's main muscles, and as a half for the others it works.",
      ),
      h("div", { class: "bar" }, previous, name, next),
      map.el,
      list,
    );
  }

  /** @param {ProgressPoint[]} all */
  function exercisesSection(all) {
    return h(
      "section",
      null,
      h("h2", null, "Exercises"),
      h(
        "p",
        { class: "dim" },
        "Everything you did in the last 52 weeks. Tap one to see its chart.",
      ),
      exercisesDone(all).map((e) =>
        h(
          "a",
          { class: "history-row", href: `#${exercisePath(e.exercise_id)}` },
          h("strong", null, exerciseName(e.exercise_id, ctx.byId)),
          h("span", { class: "dim" }, formatDay(e.started_at)),
        ),
      ),
    );
  }

  const unmount = mountProgressPage(root, ctx, {
    title: () => "Progress",
    back: { label: "Home", path: "/" },
    content: (points, { width }) =>
      points.length === 0
        ? [
            h(
              "p",
              { class: "dim" },
              "Nothing to show yet. Finish a workout and it will show up here.",
            ),
          ]
        : [volumeSection(points, width), musclesSection(points), exercisesSection(points)],
    onFirstDraw() {
      if (place) window.scrollTo(0, place.scrollY);
    },
  });
  return () => {
    ctx.progressPlace = { weeksBack, scrollY: window.scrollY };
    unmount();
  };
}
