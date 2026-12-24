// #/progress: volume per week, and sets per muscle for one week (PLAN § Progress).

import { formatNumber, formatVolume, formatWeek, volumeToUnit } from "../core/format.js";
import {
  addWeeks,
  CHART_WEEKS,
  PROGRESS_WEEKS,
  weeklySets,
  weeklyVolume,
  weekStart,
} from "../core/progress.js";
import { count } from "../core/summary-view.js";
import { barChart, rowBar } from "./chart.js";
import { h } from "./dom.js";
import { loadFailed } from "./history-row.js";
import { pendingBanner } from "./pending.js";

/** @typedef {import("../core/progress.js").ProgressPoint} ProgressPoint */

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @returns {() => void} unmount
 */
export function mountProgress(root, ctx) {
  const { unit } = ctx.store.loadPrefs();
  const banner = pendingBanner(ctx);
  const uncounted = h("p", { class: "dim" }, "What isn't saved yet isn't counted here.");
  const body = h("div", null);
  let unmounted = false;
  let points = /** @type {ProgressPoint[] | null} */ (null);
  let error = /** @type {import("../io/api.js").ApiError | null} */ (null);
  let weeksBack = 0; // which week the muscles are for: 0 is this one

  const thisWeek = () => weekStart(ctx.now());
  /** @param {string} week */
  const weekText = (week) => (week === thisWeek() ? "This week" : formatWeek(week));

  /** @param {ProgressPoint[]} all */
  function volumeSection(all) {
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
          width: body.clientWidth,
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
    const list = h("div", null);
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
      list.replaceChildren(
        muscles.length === 0
          ? h("p", { class: "dim" }, "No sets to count in this week.")
          : h(
              "ul",
              { class: "stat-list" },
              muscles.map((m) =>
                h(
                  "li",
                  { class: "muscle" },
                  h("span", null, m.label),
                  rowBar(m.sets, most),
                  h("span", null, count(m.sets, "set", "sets")),
                ),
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
      list,
    );
  }

  function draw() {
    uncounted.hidden = ctx.store.loadPending().length === 0;
    if (error) body.replaceChildren(loadFailed(error, () => void load()));
    else if (!points) body.replaceChildren(h("p", { class: "dim", role: "status" }, "Loading…"));
    else if (points.length === 0) {
      body.replaceChildren(
        h("p", { class: "dim" }, "Nothing to show yet. Finish a workout and it will show up here."),
      );
    } else body.replaceChildren(volumeSection(points), musclesSection(points));
  }

  /** What is on screen stays until the new numbers are here. */
  async function load() {
    error = null;
    if (!points) draw();
    const res = await ctx.progress.load();
    if (unmounted) return;
    points = res.ok ? res.value : null;
    error = res.ok ? null : res.error;
    draw();
  }

  root.replaceChildren(
    h(
      "header",
      { class: "bar" },
      h("h1", null, "Progress"),
      h("a", { class: "btn btn-secondary", href: "#/" }, "Home"),
    ),
    banner.el,
    uncounted,
    body,
  );
  void load();
  const offSaved = ctx.sync.onSaved(() => void load());
  const offExercises = ctx.customExercises.subscribe(draw);
  return () => {
    unmounted = true;
    offSaved();
    offExercises();
    banner.destroy();
  };
}
