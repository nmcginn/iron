// The Progress screen of one exercise (M24): from Progress and from a workout, its line and its
// list, and what it says when there is nothing to draw or this phone's records are old.

import {
  checkButton,
  expect,
  noHorizontalScroll,
  openMenu,
  startWithExercise,
  test,
  weightInput,
} from "./fixtures.js";
import {
  BENCH,
  DEADLIFT,
  MINE,
  NOW,
  PUSH_UP,
  RAISE,
  seed,
  shoot,
  TIME_ZONE,
  texts,
  workout,
} from "./progress-fixtures.js";

/** @typedef {import("@playwright/test").Page} Page */

test.use({ timezoneId: TIME_ZONE });

const BENCH_NAME = "Dumbbell Bench Press";
const PUSH_UP_NAME = "Push-Up";
const LONG_NAME = "Unbreakablylongexercisenamethatgoesonandonandonwithoutaspace"; // 60 letters
const LONG = "c_0193d2c4-7a10-7000-8000-00000000000b";

/** The example worked by hand in the pull request. */
const EXAMPLE = [
  // Before the year, so only in the records: 150 × 1 is an estimated 1RM of 150.
  workout("2025-06-02T16:00:00Z", [[BENCH, [[150, 1]]]]),
  workout("2026-01-12T17:00:00Z", [[BENCH, [[100, 10]]]]), // 100 × 40/30 = 133.3
  workout("2026-06-15T16:00:00Z", [[BENCH, [[60, 13]]]]), // too many reps for an estimate
  workout("2026-06-22T16:00:00Z", [[BENCH, [[110, 8]]]]), // 110 × 38/30 = 139.3
  workout("2026-12-21T17:00:00Z", [[BENCH, [[120, 5]]], [PUSH_UP, [[0, 12]]]]), // biome-ignore format: 120 × 35/30 = 140
  // 95 × 42/30 = 133, and the record volume: 95 × 12 = 1,140
  workout("2026-12-23T17:00:00Z", [[BENCH, [[95, 12]]], [MINE, [[20, 15]]]]), // biome-ignore format: ″
];

/** @param {Page} page */
const values = (page) => page.locator("section", { hasText: ", by workout" }).locator("li");
/** @param {Page} page */
const records = (page) => page.locator("section", { hasText: "All-time records" }).locator("li");
/** @param {Page} page @param {string} name */
const title = (page, name) => page.getByRole("heading", { level: 1, name, exact: true });

/** Where the dots are: along, from the first to the last, and up, from the bottom to the top.
 * @param {Page} page */
const dots = (page) =>
  page.locator(".chart circle.chart-bar").evaluateAll((all) =>
    all.map((c) => {
      const line = /** @type {any} */ (document.querySelector(".chart .chart-line")).getBBox();
      const chart = /** @type {any} */ (c.closest("svg")).viewBox.baseVal;
      const room = chart.width - line.x - 16;
      return [
        Math.round((Number(c.getAttribute("cx")) / room) * 1000) / 1000,
        Math.round((1 - Number(c.getAttribute("cy")) / 150) * 100) / 100,
      ];
    }),
  );

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
});

test("from Progress: the numbers worked out by hand, placed by date, and back to the same place", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, EXAMPLE);
  await page.goto("/#/progress");
  const rows = page.locator(".history-row");
  await expect(rows).toHaveCount(3);
  expect(await texts(rows)).toEqual([
    `${BENCH_NAME} Wed, Dec 23, 2026`,
    "Deleted exercise Wed, Dec 23, 2026",
    `${PUSH_UP_NAME} Mon, Dec 21, 2026`,
  ]);
  await page.getByRole("button", { name: "Previous week" }).click();
  await rows.first().scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);
  await rows.first().click();

  await expect(title(page, BENCH_NAME)).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([
    "Estimated 1RM",
    "All-time records",
    "Estimated 1RM, by workout",
  ]);
  await expect(page.getByText("Not shown: 1 workout with no such set.")).toBeVisible();
  expect(await texts(values(page))).toEqual([
    "Wed, Dec 23, 2026 133 lb",
    "Mon, Dec 21, 2026 140 lb",
    "Mon, Jun 22, 2026 139.3 lb",
    "Mon, Jan 12, 2026 133.3 lb",
  ]);
  expect(await texts(records(page))).toEqual([
    "Estimated 1RM 150 lb",
    "Heaviest weight 150 lb",
    "Volume in one workout 1,140 lb",
  ]);
  // 161 and 343 of the 345 days along. Up: from 132 to 140.
  await expect(page.locator(".chart-text")).toHaveText([
    ...["132", "134", "136", "138", "140"],
    ...["Mon, Jan 12, 2026", "Wed, Dec 23, 2026"],
  ]);
  expect(await dots(page)).toEqual([[0, 0.16], [0.467, 0.91], [0.994, 1], [1, 0.13]]); // biome-ignore format: a dot each
  await expect(page.locator(".chart title").last()).toHaveText("Wed, Dec 23, 2026: 133 lb");

  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.locator("main .bar [role=status]")).toHaveText(/^Dec 14\s–\s20$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrolled);
  await page.getByRole("link", { name: "Home" }).click();
  await openMenu(page);
  await page.getByRole("link", { name: "Progress" }).click();
  await expect(page.locator("main .bar [role=status]")).toHaveText("This week");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await rows.first().click();
  await expect(title(page, BENCH_NAME)).toBeVisible();
  await shoot(page, "exercise", info);
});

test("in kilograms the line, its axis, the list and the records are in kilograms", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, EXAMPLE);
  await page.goto("/#/settings");
  await page.getByRole("button", { name: "Kilograms" }).click();
  await page.goto(`/#/progress/${BENCH}`);
  await expect(values(page).first()).toContainText("60.3 kg");
  await expect(values(page).last()).toContainText("60.5 kg");
  expect(await texts(records(page))).toEqual([
    "Estimated 1RM 68 kg",
    "Heaviest weight 68 kg",
    "Volume in one workout 517 kg",
  ]);
  await expect(page.locator(".chart-text")).toContainText(["60", "61", "62", "63", "64"]);
  await expect(page.locator("main")).not.toContainText("lb");
  await shoot(page, "exercise-kg", info);
});

test("from a workout: every name leads to its exercise, and Back leads to that workout", async ({
  page,
  request,
  user,
}, info) => {
  const headers = { Authorization: `Bearer ${user}` };
  const made = await request.put(`/api/exercises/custom/${LONG}`, {
    headers,
    data: { id: LONG, name: LONG_NAME, equipment: "cable", primary: ["quads"], secondary: [] },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const w = workout("2026-12-23T17:00:00Z", [
    [BENCH, [[95, 12]]],
    [MINE, [[20, 15]]],
    [LONG, [[1000, 100]]],
  ]);
  await seed(request, user, [w]);
  await page.goto(`/#/history/${w.id}`);
  const links = page.locator(".detail-card h2 a");
  await expect(links).toHaveText([BENCH_NAME, "Deleted exercise", LONG_NAME]);
  const size = page.viewportSize() ?? { width: 380, height: 800 };
  for (const width of [320, size.width]) {
    await page.setViewportSize({ width, height: size.height });
    await noHorizontalScroll(page);
    for (const link of await links.all()) {
      const box = await link.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(await link.evaluate((a) => a.scrollWidth <= a.clientWidth)).toBe(true);
    }
    const label = width === 320 ? "320-" : "";
    const path = `test-results/exercise-from-history-${label}${info.project.name}.png`;
    await page.screenshot({ path, fullPage: true });
  }

  await links.nth(1).click();
  await expect(title(page, "Deleted exercise")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Heaviest weight", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page).toHaveURL(new RegExp(`#/history/${w.id}$`));
  await links.nth(2).click();
  await expect(title(page, LONG_NAME)).toBeVisible();
  await expect(values(page)).toHaveText("Wed, Dec 23, 20261,000 lb");
  await shoot(page, "exercise-long-name", info);
  // Nothing remembers the way here any more after a reload.
  await page.getByRole("link", { name: "Back" }).click();
  await expect(title(page, "Progress")).toBeVisible();
  await shoot(page, "exercise-in-progress-list", info);
});

test("one workout is a dot in the middle, and two on one day are two dots above each other", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, [workout("2026-12-22T14:00:00Z", [[PUSH_UP, [[0, 12]]]])]);
  await page.goto(`/#/progress/${PUSH_UP}`);
  await expect(page.getByRole("heading", { name: "Most reps", exact: true })).toBeVisible();
  await expect(values(page)).toHaveText("Tue, Dec 22, 202612 reps");
  await expect(page.locator(".chart-text")).toHaveText(["0", "5", "10", "15", "Tue, Dec 22, 2026"]);
  expect(await dots(page)).toEqual([[0.5, 0.8]]);
  expect(await texts(records(page))).toEqual(["Most reps without weight 12 reps"]);
  await shoot(page, "exercise-one", info);

  await seed(request, user, [workout("2026-12-22T23:00:00Z", [[PUSH_UP, [[0, 14]]]])]);
  await page.reload();
  await expect(values(page)).toHaveText(["Tue, Dec 22, 202614 reps", "Tue, Dec 22, 202612 reps"]);
  await expect(page.locator(".chart-text")).toHaveText(["12", "13", "14", "Tue, Dec 22, 2026"]);
  expect(await dots(page)).toEqual([[0.5, 0], [0.5, 1]]); // biome-ignore format: a dot each
  await shoot(page, "exercise-one-day", info);
});

test("done only at 13 reps or more, it shows the heaviest weight and says why", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, [
    workout("2026-11-03T17:00:00Z", [[DEADLIFT, [[102.3, 13]]]]),
    workout("2026-11-10T17:00:00Z", [[DEADLIFT, [[0, 20]]]]),
    workout("2026-11-17T17:00:00Z", [[DEADLIFT, [[110, 15]]]]),
  ]);
  await page.goto(`/#/progress/${DEADLIFT}`);
  await expect(page.getByText("An estimated 1RM needs 12 reps or fewer")).toBeVisible();
  await expect(page.getByText("Not shown: 1 workout with no weight.")).toBeVisible();
  expect(await texts(values(page))).toEqual([
    "Tue, Nov 17, 2026 110 lb",
    "Tue, Nov 3, 2026 102.3 lb",
  ]);
  await shoot(page, "exercise-heaviest", info);
});

test("a year of training three times a week is a line that can be read", async ({
  page,
  request,
  user,
}, info) => {
  test.slow(); // 156 saves
  const DAY_MS = 24 * 60 * 60 * 1000;
  const first = Date.parse("2025-12-29T17:00:00Z"); // the Monday the year starts on
  const year = Array.from({ length: 52 }, (_, week) =>
    [0, 2, 4].map((day, i) => {
      const at = new Date(first + (week * 7 + day) * DAY_MS).toISOString();
      return workout(at, [[BENCH, [[900 + week + [0, 6, 2][i], 10]]]]); // biome-ignore format: ″
    }),
  )
    .flat()
    .filter((w) => w.started_at < NOW);
  await seed(request, user, year);
  await page.goto(`/#/progress/${BENCH}`);
  await expect(values(page)).toHaveCount(year.length);
  await expect(values(page).last()).toHaveText("Mon, Dec 29, 20251,200 lb");
  await shoot(page, "exercise-year", info);
});

test("an exercise never done says so, and so does one that doesn't exist", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, EXAMPLE);
  await page.goto(`/#/progress/${RAISE}`);
  await expect(title(page, "Cable Lateral Raise")).toBeVisible();
  const nothing = page.getByText("Nothing to show yet. Finish a workout with this exercise");
  await expect(nothing).toBeVisible();
  await expect(page.locator(".chart")).toHaveCount(0);
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/exercise-never-${info.project.name}.png` });
  for (const id of ["9999", "__proto__", "a%2Fb%20%25"]) {
    await page.goto(`/#/progress/${id}`);
    await expect(title(page, "Unknown exercise")).toBeVisible();
    await expect(nothing).toBeVisible();
  }
});

test("an exercise last done before this year still has its records", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, [workout("2025-06-02T16:00:00Z", [[BENCH, [[150, 1]]]])]);
  await page.goto(`/#/progress/${BENCH}`);
  await expect(
    page.getByText(
      "Nothing to chart from the last 52 weeks. You last did this on Mon, Jun 2, 2025.",
    ),
  ).toBeVisible();
  await expect(records(page).first()).toHaveText("Estimated 1RM150 lb");
  await page.screenshot({ path: `test-results/exercise-old-${info.project.name}.png` });
});

test("a new phone that can't get the records says so, and Try again gets them", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, EXAMPLE);
  let down = true;
  await page.route("**/api/stats", (route) =>
    down ? route.fulfill({ status: 500, json: { error: "x" } }) : route.continue(),
  );
  await page.goto(`/#/progress/${BENCH}`);
  await expect(page.getByText("Couldn't load your records.")).toBeVisible();
  await expect(values(page)).toHaveCount(4);
  await page.screenshot({
    path: `test-results/exercise-no-records-${info.project.name}.png`,
    fullPage: true,
  });
  await page.goto(`/#/progress/${RAISE}`);
  await expect(page.getByText("Nothing to chart from the last 52 weeks.")).toBeVisible();
  await expect(page.getByText("Couldn't load your records.")).toBeVisible();
  await page.goto(`/#/progress/${BENCH}`);
  await expect(values(page)).toHaveCount(4);
  down = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(records(page).first()).toHaveText("Estimated 1RM150 lb");
});

test("a workout from another phone brings its records with it, and never one below the line", async ({
  page,
  request,
  user,
}) => {
  await seed(request, user, EXAMPLE);
  await page.goto("/");
  const kept = () => page.evaluate(() => localStorage.getItem("tetsu.stats.v1"));
  await expect.poll(kept).toContain('"workouts":6');
  // Elsewhere: 180 × 1, an estimate of 180, and 200 × 10 of volume.
  await seed(request, user, [
    workout("2026-12-24T12:00:00Z", [[BENCH, [[180, 1], [100, 20]]]]), // biome-ignore format: ″
  ]);
  let down = true;
  await page.route("**/api/stats", (route) => (down ? route.abort() : route.continue()));
  await page.goto(`/#/progress/${BENCH}`);
  await expect(values(page).first()).toContainText("180 lb");
  expect(await texts(records(page))).toEqual([
    "Estimated 1RM 180 lb",
    "Heaviest weight 180 lb",
    "Volume in one workout 1,140 lb", // the points don't have this one
  ]);
  down = false;
  await page.goto("/#/progress");
  await page.goto(`/#/progress/${BENCH}`);
  await expect(records(page).last()).toHaveText("Volume in one workout2,180 lb");
});

test("a workout still waiting isn't in the chart, the screen says so, and then it is", async ({
  page,
}, info) => {
  let down = true;
  await page.route("**/api/workouts/*", (route) =>
    down && route.request().method() === "PUT"
      ? route.fulfill({ status: 500, json: { error: "x" } })
      : route.continue(),
  );
  await startWithExercise(page, "lateral raise", "Cable Lateral Raise");
  await weightInput(page, 1).fill("20");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.goto(`/#/progress/${RAISE}`);
  const note = page.getByText("What isn't saved yet isn't counted here.");
  await expect(note).toBeVisible();
  await expect(page.locator(".chart")).toHaveCount(0);
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/exercise-waiting-${info.project.name}.png` });
  down = false;
  await expect(values(page).first()).toContainText("26.7 lb", { timeout: 10_000 });
  await expect(records(page).first()).toHaveText("Estimated 1RM26.7 lb");
  await expect(note).toBeHidden();
});

test("offline says so, and Try again works once back", async ({ page, request, user }) => {
  await seed(request, user, EXAMPLE);
  await page.goto("/");
  await expect(page.locator(".history-row")).toHaveCount(3);
  await page.context().setOffline(true);
  await page.goto(`/#/progress/${BENCH}`);
  await expect(
    page.getByText("Couldn't load this. You're offline. Try again when you're connected."),
  ).toBeVisible();
  await expect(title(page, BENCH_NAME)).toBeVisible();
  await page.context().setOffline(false);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(values(page)).toHaveCount(4);
});

test("a shared workout and the summary have no link to anyone's progress", async ({
  page,
  request,
  user,
}) => {
  const w = workout("2026-12-23T17:00:00Z", [[BENCH, [[95, 12]]]]);
  await seed(request, user, [w]);
  const headers = { Authorization: `Bearer ${user}` };
  expect((await request.put(`/api/workouts/${w.id}/share`, { headers })).status()).toBe(204);
  for (const screen of ["share", "summary"]) {
    await page.goto(`/#/${screen}/${w.id}`);
    await expect(page.locator(".stat-row", { hasText: BENCH_NAME }).last()).toBeVisible();
    await expect(page.locator('a[href*="progress"]')).toHaveCount(0);
  }
});
