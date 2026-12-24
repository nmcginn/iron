// What the two Progress specs share: workouts on fixed dates, and checking a chart's layout.

import { expect, noHorizontalScroll } from "./fixtures.js";

/** @typedef {import("@playwright/test").Page} Page */

export const NOW = "2026-12-24T18:00:00Z"; // a Thursday
export const BENCH = "0289"; // Chest. Also: front delts, rear delts, triceps.
export const PUSH_UP = "0662"; // Chest. Also: front delts, rear delts, triceps, abs, obliques.
export const RAISE = "0178"; // Front delts, rear delts. Also: triceps, traps.
export const DEADLIFT = "0032"; // Glutes. Also: lower back, hamstrings.
export const MINE = "c_0193d2c4-7a10-7000-8000-00000000000a"; // deleted, or never on this phone

/** @typedef {import("@playwright/test").APIRequestContext} Request */

/** 11 pm on a Sunday is still that Sunday here, and already Monday in UTC. */
export const TIME_ZONE = "America/New_York";

/**
 * @param {string} startedAt
 * @param {[exercise: string, sets: [weightLb: number, reps: number][]][]} exercises
 */
export function workout(startedAt, exercises) {
  const ms = Date.parse(startedAt);
  const id = ms.toString(16).padStart(12, "0");
  return {
    id: `${id.slice(0, 8)}-${id.slice(8)}-7${crypto.randomUUID().slice(15)}`,
    started_at: startedAt,
    ended_at: new Date(ms + 3_600_000).toISOString(),
    notes: "",
    exercises: exercises.map(([exercise_id, sets]) => ({
      exercise_id,
      sets: sets.map(([weight_lb, reps]) => ({ weight_lb, reps })),
    })),
  };
}

/** @param {Request} request @param {string} user @param {ReturnType<typeof workout>[]} workouts */
export async function seed(request, user, workouts) {
  for (const data of workouts) {
    const headers = { Authorization: `Bearer ${user}` };
    const res = await request.put(`/api/workouts/${data.id}`, { headers, data });
    expect(res.ok(), await res.text()).toBe(true);
  }
}

/** Texts with the spaces some formatters put round a dash made plain.
 * @param {import("@playwright/test").Locator} rows */
export const texts = async (rows) =>
  (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, " "));

/** The chart's own words, and what is wrong with where they are. @param {Page} page */
const chartProblems = (page) =>
  page.evaluate(() => {
    /** @type {string[]} */
    const problems = [];
    const chart = document.querySelector(".chart")?.getBoundingClientRect();
    const words = [...document.querySelectorAll(".chart-text")].map((el) => ({
      text: el.textContent,
      box: el.getBoundingClientRect(),
    }));
    if (!chart || words.length < 3) return ["there is no chart"];
    words.forEach(({ text, box }, i) => {
      if (box.left < chart.left - 0.5 || box.right > chart.right + 0.5)
        problems.push(`"${text}" is cut off`);
      if (box.top < chart.top - 0.5 || box.bottom > chart.bottom + 0.5)
        problems.push(`"${text}" is cut off above or below`);
      for (const other of words.slice(i + 1)) {
        const apart =
          box.right <= other.box.left ||
          other.box.right <= box.left ||
          box.bottom <= other.box.top + 2 ||
          other.box.bottom <= box.top + 2;
        if (!apart) problems.push(`"${text}" is on "${other.text}"`);
      }
    });
    for (const bar of document.querySelectorAll(".chart .chart-bar")) {
      const { left, right } = bar.getBoundingClientRect();
      if (left < chart.left || right > chart.right) problems.push("a bar is cut off");
    }
    for (const button of document.querySelectorAll("main button, main a")) {
      const { width, height } = button.getBoundingClientRect();
      if (width < 44 || height < 44) problems.push(`${button.textContent}: ${width}×${height}`);
    }
    for (const row of document.querySelectorAll(".muscle, .weeks li")) {
      if (row.getBoundingClientRect().height > 30) problems.push(`"${row.textContent}" wraps`);
    }
    return problems;
  });

/** Pictures at 320 px and at this project's width, checking both.
 * @param {Page} page @param {string} name @param {import("@playwright/test").TestInfo} info */
export async function shoot(page, name, info) {
  const size = page.viewportSize() ?? { width: 380, height: 800 };
  for (const [width, label] of /** @type {const} */ ([
    [320, "320-"],
    [size.width, ""],
  ])) {
    await page.setViewportSize({ width, height: size.height });
    await page.reload(); // the chart is drawn for the width it starts at
    await expect(page.locator(".chart")).toBeVisible();
    await noHorizontalScroll(page);
    expect(await chartProblems(page), `at ${width} px`).toEqual([]);
    const path = `test-results/${name}-${label}${info.project.name}.png`;
    await page.screenshot({ path, fullPage: true });
  }
}
