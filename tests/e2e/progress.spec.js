// The Progress screen (M23): the numbers of a year worked out by hand, and what it does when the
// server can't be reached or is behind this phone.

import {
  checkButton,
  expect,
  noHorizontalScroll,
  openMenu,
  repsInput,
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

/** The example worked by hand in the pull request. */
const EXAMPLE = [
  // This week. 3 × 60 × 10 = 1,800 and nothing for the push-ups.
  workout("2026-12-22T17:00:00Z", [
    [BENCH, [[60, 10], [60, 10], [60, 10]]], // biome-ignore format: one exercise a line
    [PUSH_UP, [[0, 13], [0, 12]]], // biome-ignore format: one exercise a line
  ]),
  // 15 × 12 + 17.5 × 10 = 355
  workout("2026-12-24T16:00:00Z", [[RAISE, [[15, 12], [17.5, 10]]]]), // biome-ignore format: ″
  // 11 pm on Sunday the 20th, so last week. 225 × 5 + 100 × 1 = 1,225
  workout("2026-12-21T04:00:00Z", [
    [DEADLIFT, [[225, 5]]],
    [MINE, [[100, 1]]],
  ]),
  // The first of the 12 weeks. 102.3 × 5 = 511.5
  workout("2026-10-05T16:00:00Z", [[RAISE, [[102.3, 5]]]]),
  // The Sunday before it, which only the muscles go back to.
  workout("2026-10-04T16:00:00Z", [[DEADLIFT, [[500, 10]]]]),
];

/** @param {Page} page */
const weeks = (page) => page.locator(".weeks li");
/** @param {Page} page */
const muscles = (page) => page.locator(".muscle");

/** How strongly each muscle is lit on the map. @param {Page} page @returns {Promise<Record<string, number>>} */
const heat = (page) =>
  page
    .locator(".bodymap-muscle[class*=heat]")
    .evaluateAll((lit) =>
      Object.fromEntries(
        lit.map((el) => [
          el.getAttribute("data-region"),
          Number(el.getAttribute("class")?.match(/heat-(\d)/)?.[1]),
        ]),
      ),
    );

/** @param {Page} page counts what is asked of the server */
function countRequests(page) {
  /** @type {string[]} */
  const asked = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/progress")) asked.push(r.url());
  });
  return asked;
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
});

test("the numbers are the ones worked out by hand, all of them as text", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, EXAMPLE);
  await page.goto("/");
  await openMenu(page);
  await page.getByRole("link", { name: "Progress" }).click();
  await expect(page.getByRole("heading", { name: "Volume per week" })).toBeVisible();
  const zeros = ["Dec 7 – 13", "Nov 30 – Dec 6", "Nov 23 – 29", "Nov 16 – 22", "Nov 9 – 15"];
  const older = ["Nov 2 – 8", "Oct 26 – Nov 1", "Oct 19 – 25", "Oct 12 – 18"];
  expect(await texts(weeks(page))).toEqual([
    "This week 2,155 lb",
    "Dec 14 – 20 1,225 lb",
    ...[...zeros, ...older].map((w) => `${w} 0 lb`),
    "Oct 5 – 11 511.5 lb",
  ]);
  // The chart: 12 columns, an empty week's with nothing in it, and an axis in round numbers.
  const heights = await page
    .locator(".chart .chart-bar")
    .evaluateAll((bars) => bars.map((b) => /** @type {any} */ (b).getBBox().height));
  expect(heights.map(Math.round)).toEqual([26, 0, 0, 0, 0, 0, 0, 0, 0, 0, 61, 108]);
  await expect(page.locator(".chart-text")).toHaveText([
    ...["0", "1,000", "2,000", "3,000"],
    ...[/^Oct 5\s–\s11$/, "This week"],
  ]);
  await expect(page.locator(".chart title").last()).toHaveText("This week: 2,155 lb");

  expect(await texts(muscles(page))).toEqual([
    "Chest 5 sets",
    "Front delts 4.5 sets",
    "Rear delts 4.5 sets",
    "Triceps 3.5 sets",
    "Abs 1 set",
    "Obliques 1 set",
    "Traps 1 set",
  ]);
  await expect(page.getByText("as a half for the others")).toBeVisible();
  // The map: quarters of the 5 sets the chest did.
  expect(await heat(page)).toEqual({
    ...{ chest: 4, front_delts: 4, rear_delts: 4, triceps: 3 },
    ...{ abs: 1, obliques: 1, traps: 1 },
  });
  const map = page.getByRole("img", { name: /^Most sets/ });
  await expect(map).toHaveAccessibleName("Most sets: Chest. A stronger shade means more sets.");
  await shoot(page, "progress", info);

  // Back a week: the custom exercise nobody knows any more is in the volume, and in no muscle.
  const status = page.locator("main .bar [role=status]");
  await expect(page.getByRole("button", { name: "Next week" })).toBeDisabled();
  const svg = await page.locator(".bodymap-front").elementHandle();
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(status).toHaveText(/^Dec 14\s–\s20$/);
  expect(await texts(muscles(page))).toEqual(["Glutes 1 set", "Lower back 0.5 sets", "Hamstrings 0.5 sets"]); // biome-ignore format: ″
  expect(await heat(page)).toEqual({ glutes: 4, lower_back: 2, hamstrings: 2 });
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(status).toHaveText(/^Dec 7\s–\s13$/);
  await expect(page.getByText("No sets to count in this week.")).toBeVisible();
  expect(await heat(page)).toEqual({});
  await expect(page.locator(".bodymap")).toBeVisible();
  expect(await svg?.evaluate((el) => el === document.querySelector(".bodymap-front"))).toBe(true);
  for (let i = 0; i < 9; i++) await page.getByRole("button", { name: "Previous week" }).click();
  await expect(status).toHaveText(/^Oct 5\s–\s11$/);
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(status).toHaveText(/^Sep 28\s–\sOct 4$/); // before the chart starts
  await expect(muscles(page).first()).toContainText("Glutes");
  for (let i = 0; i < 39; i++) await page.getByRole("button", { name: "Previous week" }).click();
  await expect(page.getByRole("button", { name: "Previous week" })).toBeDisabled();
  await expect(status).toHaveText(/^Dec 29, 2025\s–\sJan 4, 2026$/); // 52 weeks with this one
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(status).toHaveText(/^Jan 5\s–\s11$/);
});

test("in kilograms every volume and the axis are in kilograms", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, EXAMPLE);
  await page.goto("/#/settings");
  await page.getByRole("button", { name: "Kilograms" }).click();
  await page.goto("/#/progress");
  // 2,155 lb is 977.49 kg, 1,225 is 555.65 and 511.5 is 232.01.
  await expect(weeks(page).first()).toHaveText("This week977 kg");
  await expect(weeks(page).nth(1)).toContainText("556 kg");
  await expect(weeks(page).last()).toContainText("232 kg");
  await expect(page.locator(".chart-text")).toContainText(["0", "500", "1,000"]);
  await expect(page.locator("main")).not.toContainText("lb");
  await shoot(page, "progress-kg", info);
});

test("the longest numbers and names fit at every width", async ({ page, request, user }, info) => {
  /** @type {[number, number][]} */
  const heavy = Array.from({ length: 30 }, () => [1000, 100]);
  const oneLess = heavy.slice(1); // so that the others have a half: (120 + 119) / 2
  await seed(
    request,
    user,
    [1, 2, 3, 4].map((n) =>
      workout(`2026-12-22T1${n}:00:00Z`, [
        [PUSH_UP, heavy],
        [BENCH, n === 1 ? oneLess : heavy],
      ]),
    ),
  );
  await page.goto("/#/progress");
  await expect(weeks(page).first()).toContainText("23,900,000 lb");
  await expect(muscles(page).nth(1)).toContainText("119.5 sets");
  await shoot(page, "progress-longest", info);
});

test("an account with no workouts says so, and a new workout shows as soon as it is saved", async ({
  page,
}, info) => {
  await page.goto("/#/progress");
  await expect(page.getByText("Nothing to show yet.")).toBeVisible();
  await expect(page.locator(".chart")).toHaveCount(0);
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/progress-empty-${info.project.name}.png` });

  await startWithExercise(page, "lateral raise", "Cable Lateral Raise");
  await weightInput(page, 1).fill("20");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.locator(".volume")).toHaveText("200 lb");
  await page.goto("/#/progress");
  await expect(weeks(page).first()).toContainText("200 lb");
  await expect(muscles(page).first()).toContainText("Front delts1 set");
});

test("weeks of bodyweight work are 0 lb and still count their sets", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, [workout("2026-12-22T17:00:00Z", [[PUSH_UP, [[0, 13]]]])]);
  await page.goto("/#/progress");
  await expect(weeks(page).first()).toHaveText("This week0 lb");
  await expect(weeks(page)).toHaveCount(12);
  await expect(page.locator(".chart")).toHaveCount(0); // rather than an empty one
  await expect(muscles(page).first()).toContainText("Chest1 set");
  await page.screenshot({
    path: `test-results/progress-bodyweight-${info.project.name}.png`,
    fullPage: true,
  });
});

test("moving around asks once; an edit, a delete and 10 minutes each ask again", async ({
  page,
  request,
  user,
}) => {
  const w = workout("2026-12-22T17:00:00Z", [[BENCH, [[50, 10]]]]);
  await seed(request, user, [w, workout("2026-12-15T17:00:00Z", [[BENCH, [[40, 10]]]])]);
  const asked = countRequests(page);
  await page.goto("/#/progress");
  await expect(weeks(page).first()).toContainText("500 lb");
  expect(asked).toHaveLength(1);
  // A day before Monday, 29 December 2025.
  expect(new URL(asked[0] ?? "").searchParams.get("since")).toBe("2025-12-28T00:00:00.000Z");
  for (const path of ["/", "/progress", "/settings", "/progress"]) {
    await page.goto(`/#${path}`);
    await expect(page.locator("h1")).not.toHaveText("");
  }
  await expect(weeks(page).first()).toContainText("500 lb");
  expect(asked).toHaveLength(1);

  // A save from another screen.
  await page.goto(`/#/history/${w.id}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await repsInput(page, 1).fill("8");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".volume")).toHaveText("400 lb");
  await page.clock.setFixedTime("2026-12-24T18:01:00Z");
  await page.goto("/#/progress");
  await expect(weeks(page).first()).toContainText("400 lb");
  expect(asked).toHaveLength(2);

  await page.goto(`/#/history/${w.id}`);
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete workout" }).click();
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
  await page.clock.setFixedTime("2026-12-24T18:02:00Z");
  await page.goto("/#/progress");
  await expect(weeks(page).first()).toHaveText("This week0 lb");
  await expect(weeks(page).nth(1)).toContainText("400 lb");
  expect(asked).toHaveLength(3);

  // Changed on another phone: only time brings it here.
  await seed(request, user, [workout("2026-12-23T17:00:00Z", [[BENCH, [[70, 10]]]])]);
  await page.goto("/#/");
  await page.clock.setFixedTime("2026-12-24T18:11:59Z");
  await page.goto("/#/progress");
  await expect(weeks(page).first()).toHaveText("This week0 lb");
  await page.goto("/#/");
  await page.clock.setFixedTime("2026-12-24T18:12:00Z");
  await page.goto("/#/progress");
  await expect(weeks(page).first()).toContainText("700 lb");
  expect(asked).toHaveLength(4);
});

test("a workout still in the queue isn't counted, the screen says so, and then it is", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, EXAMPLE);
  let down = true;
  await page.route("**/api/workouts/*", (route) =>
    down && route.request().method() === "PUT"
      ? route.fulfill({ status: 500, json: { error: "x" } })
      : route.continue(),
  );
  await startWithExercise(page, "lateral raise", "Cable Lateral Raise");
  await weightInput(page, 1).fill("20");
  await repsInput(page, 1).fill("10");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  const note = page.getByText("What isn't saved yet isn't counted here.");
  await page.goto("/#/progress");
  await expect(weeks(page).first()).toContainText("2,155 lb");
  await expect(note).toBeVisible();
  await expect(page.getByText("1 workout is waiting to save.")).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/progress-waiting-${info.project.name}.png` });

  // It saves by itself, and the numbers follow with the screen still open.
  await page.getByRole("button", { name: "Previous week" }).click();
  down = false;
  await expect(weeks(page).first()).toContainText("2,355 lb", { timeout: 10_000 });
  await expect(note).toBeHidden();
  await expect(muscles(page).first()).toContainText("Glutes"); // still on last week
});

test("offline says so and Try again works once back; what was already loaded still shows", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, EXAMPLE);
  await page.goto("/");
  await expect(page.locator(".history-row")).toHaveCount(3);
  await page.context().setOffline(true);
  await openMenu(page);
  await page.getByRole("link", { name: "Progress" }).click();
  await expect(
    page.getByText("Couldn't load this. You're offline. Try again when you're connected."),
  ).toBeVisible();
  await expect(page.locator(".chart")).toHaveCount(0);
  await page.screenshot({ path: `test-results/progress-offline-${info.project.name}.png` });
  await page.context().setOffline(false);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(weeks(page).first()).toContainText("2,155 lb");

  await page.context().setOffline(true);
  await page.getByRole("link", { name: "Home" }).click();
  await openMenu(page);
  await page.getByRole("link", { name: "Progress" }).click();
  await expect(weeks(page).first()).toContainText("2,155 lb");
  await page.context().setOffline(false);
});

test("a 500 says so and Try again loads the numbers", async ({ page, request, user }) => {
  await seed(request, user, EXAMPLE);
  let failures = 1;
  await page.route("**/api/progress*", (route) =>
    failures-- > 0 ? route.fulfill({ status: 500, json: { error: "x" } }) : route.continue(),
  );
  await page.goto("/#/progress");
  await expect(
    page.getByText("Couldn't load this. The server had a problem. Try again in a moment."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(weeks(page).first()).toContainText("2,155 lb");
});
