// #/progress/<exercise id>: one exercise over the last year (PLAN § Progress).

import { exerciseName } from "../core/custom-exercises.js";
import { formatDay, formatNumber, formatVolume, formatWeight, lbToUnit } from "../core/format.js";
import { allTimeRecords, exerciseSeries, statsBehind } from "../core/progress.js";
import { parseRoute } from "../core/routes.js";
import { count, repsText } from "../core/summary-view.js";
import { lineChart } from "./chart.js";
import { btn, h } from "./dom.js";
import { mountProgressPage } from "./progress-page.js";

/** @typedef {import("../core/progress.js").Measure} Measure */

/** `without` is what a workout that isn't in the chart lacks. */
const MEASURES = {
  e1rm: {
    title: "Estimated 1RM",
    about: "The best of each workout, from sets of 1 to 12 reps with weight.",
    without: "no such set",
  },
  heaviest: {
    title: "Heaviest weight",
    about:
      "The heaviest set of each workout. An estimated 1RM needs 12 reps or fewer, and there were none.",
    without: "no weight",
  },
  reps: {
    title: "Most reps",
    about: "The most reps in one set of each workout. None of them had any weight.",
    without: "no such set",
  },
};

const RECORDS = {
  e1rm: "Estimated 1RM",
  heaviest: "Heaviest weight",
  volume: "Volume in one workout",
  reps: "Most reps without weight",
};

/** @param {string} name @param {string} value */
const row = (name, value) => h("li", { class: "bar" }, h("span", null, name), value);

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {string} exerciseId
 * @returns {() => void} unmount
 */
export function mountProgressExercise(root, ctx, exerciseId) {
  const { unit } = ctx.store.loadPrefs();
  const fromWorkout = parseRoute(ctx.cameFrom).screen === "history-detail";

  /** @param {keyof typeof RECORDS} kind @param {number} value */
  function valueText(kind, value) {
    if (kind === "reps") return repsText(value);
    return kind === "volume" ? formatVolume(value, unit) : formatWeight(value, unit);
  }

  /**
   * The records go between the chart and the list, because a year's list is a long way to scroll.
   * @param {ReturnType<typeof exerciseSeries>} series
   * @param {number} width
   * @param {Node} records
   */
  function yearSections({ measure, points, leftOut }, width, records) {
    const { title, about, without } = MEASURES[measure];
    const rows = points.map((p) => ({
      day: p.day,
      value: measure === "reps" ? p.value : lbToUnit(p.value, unit),
      date: formatDay(p.started_at),
      text: valueText(measure, p.value),
    }));
    const missing = `Not shown: ${count(leftOut, "workout", "workouts")} with ${without}.`;
    return [
      h(
        "section",
        null,
        h("h2", null, title),
        h("p", { class: "dim" }, about),
        leftOut > 0 && h("p", { class: "dim" }, missing),
        lineChart({
          points: rows.map((r) => ({ x: r.day, y: r.value, title: `${r.date}: ${r.text}` })),
          width,
          number: formatNumber,
          from: rows[0]?.date ?? "",
          to: rows.at(-1)?.date ?? "",
        }),
      ),
      records,
      h(
        "section",
        null,
        h("h2", null, `${title}, by workout`),
        h("ul", { class: "stat-list weeks" }, rows.map((r) => row(r.date, r.text)).reverse()),
      ),
    ];
  }

  /** @param {ReturnType<typeof allTimeRecords>} records @param {() => void} reload */
  function recordsSection(records, reload) {
    return h(
      "section",
      null,
      h("h2", null, "All-time records"),
      records
        ? h(
            "ul",
            { class: "stat-list weeks" },
            records.map((r) => row(RECORDS[r.kind], valueText(r.kind, r.value))),
          )
        : h("p", { class: "dim" }, "Couldn't load your records."),
      !records && btn("btn-secondary", "Try again", reload),
    );
  }

  return mountProgressPage(root, ctx, {
    title: () => exerciseName(exerciseId, ctx.byId),
    back: { label: "Back", path: fromWorkout ? ctx.cameFrom : "/progress" },

    async prepare(points) {
      // While a save is waiting, sync fetches them itself afterwards. A second fetch could finish
      // last with older numbers, and the next workout would be pre-filled from those.
      const waiting = ctx.store.loadPending().some((i) => !i.failed);
      if (!waiting && statsBehind(ctx.store.loadStats(), points, exerciseId)) {
        await ctx.sync.refreshStats();
      }
    },

    content(points, { width, reload }) {
      const stats = ctx.store.loadStats();
      const series = exerciseSeries(points, exerciseId);
      const records = allTimeRecords(stats, points, exerciseId);
      const last = stats?.exercises?.[exerciseId]?.last_done_at;
      if (series.points.length === 0 && records && !last) {
        const text =
          "Nothing to show yet. Finish a workout with this exercise and it will show up here.";
        return [h("p", { class: "dim" }, text)];
      }
      const recordsEl = recordsSection(records, reload);
      if (series.points.length > 0) return yearSections(series, width, recordsEl);
      const text = "Nothing to chart from the last 52 weeks.";
      const before = last ? ` You last did this on ${formatDay(last)}.` : "";
      return [h("p", null, text, before), recordsEl];
    },
  });
}
