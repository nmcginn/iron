import {
  checkButton,
  expect,
  noHorizontalScroll,
  startWithExercise,
  test,
  weightInput,
} from "./fixtures.js";

const NAME = "Cable Lateral Raise";

/**
 * One set of `weightLb` × 10 (the default reps), logged and finished. Each call is a new
 * workout, so the volume is weightLb × 10 and works out by hand.
 * @param {import("@playwright/test").Page} page
 * @param {number} weightLb
 */
async function logOneSet(page, weightLb) {
  await startWithExercise(page, "lateral raise", NAME);
  await weightInput(page, 1).fill(String(weightLb));
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
}

/** @param {import("@playwright/test").Page} page */
async function doneThenHome(page) {
  await page.getByRole("link", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
}

test.describe("with reduced motion, the summary is complete the moment it appears", () => {
  test.use({ reducedMotion: "reduce" });

  test("the first workout ever has no comparison, lists a first, and fits the screen", async ({
    page,
  }, info) => {
    await logOneSet(page, 20);
    // No waiting: reduced motion means no count-up, so the final number is already there.
    expect(await page.locator(".volume").textContent()).toBe("200 lb");
    await expect(page.locator(".headline")).toHaveText("Workout saved");
    await expect(page.locator(".comparison")).toContainText("Nothing to compare against yet");
    await expect(page.locator(".totals")).toContainText("1 set");
    await expect(page.locator(".totals")).toContainText("10 reps");
    // 200 lb / 70 lb = 2.86 → floor 2, and a bigger object does not fit once.
    await expect(page.locator(".fun")).toHaveText("That's about 2 golden retrievers.");
    await expect(page.getByRole("heading", { name: "First time" })).toBeVisible();
    await expect(page.locator(".stat-row", { hasText: NAME }).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Records" })).toHaveCount(0);
    await expect(page.locator(".stat-row", { hasText: "Top set 20 lb × 10" })).toBeVisible();
    await noHorizontalScroll(page);
    await page.screenshot({ path: `test-results/summary-first-${info.project.name}.png` });

    const done = await page.getByRole("link", { name: "Done" }).boundingBox();
    expect(done?.height).toBeGreaterThanOrEqual(48);
  });

  test("a second, heavier workout shows a volume record and a heaviest record", async ({
    page,
  }, info) => {
    await logOneSet(page, 20);
    await doneThenHome(page);
    await logOneSet(page, 30);
    // 30 × 10 = 300 lb against a previous best of 20 × 10 = 200 lb.
    await expect(page.locator(".headline")).toHaveText("New volume record!");
    await expect(page.locator(".comparison")).toHaveText("Previous best 200 lb");
    expect(await page.locator(".volume").textContent()).toBe("300 lb");
    // Epley(30, 10) = 30 × (1 + 10/30) = 40; Epley(20, 10) = 26.7.
    const records = page.locator(".stat-row", { hasText: NAME }).filter({ hasText: "prev" });
    await expect(records).toHaveCount(3);
    await expect(records.nth(0)).toContainText("Heaviest 30 lb (prev 20 lb)");
    await expect(records.nth(1)).toContainText("Est. 1RM 40 lb (prev 26.7 lb)");
    await expect(records.nth(2)).toContainText("Volume 300 lb (prev 200 lb)");
    await expect(page.getByRole("heading", { name: "First time" })).toHaveCount(0);
    await noHorizontalScroll(page);
    await page.screenshot({
      path: `test-results/summary-record-${info.project.name}.png`,
      fullPage: true,
    });
  });

  test("a lighter workout shows the percentage of your best and no records", async ({ page }) => {
    await logOneSet(page, 30);
    await doneThenHome(page);
    await logOneSet(page, 20);
    // 200 / 300 = 66.7%, shown rounded down.
    await expect(page.locator(".headline")).toHaveText("Workout saved");
    await expect(page.locator(".comparison")).toHaveText("66% of your best (300 lb)");
    await expect(page.getByRole("heading", { name: "Records" })).toHaveCount(0);
  });

  test("matching your best is a tie: no record, no celebration", async ({ page }) => {
    await logOneSet(page, 20);
    await doneThenHome(page);
    await logOneSet(page, 20);
    await expect(page.locator(".headline")).toHaveText("Workout saved");
    await expect(page.locator(".comparison")).toHaveText("Matched your best (200 lb)");
    await expect(page.getByRole("heading", { name: "Records" })).toHaveCount(0);
  });

  test("reloading shows the summary again from the session cache, with no request", async ({
    page,
  }) => {
    await logOneSet(page, 20);
    let gets = 0;
    await page.route("**/api/workouts/*", (route) => {
      gets += 1;
      return route.abort();
    });
    await page.reload();
    await expect(page.locator(".volume")).toHaveText("200 lb");
    await expect(page.locator(".comparison")).toBeVisible();
    expect(gets, "the cache made a request unnecessary").toBe(0);
  });

  test("with the cache gone, reloading fetches the stored summary from the server", async ({
    page,
  }) => {
    await logOneSet(page, 20);
    await doneThenHome(page);
    await logOneSet(page, 30);
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(page.locator(".headline")).toHaveText("New volume record!");
    await expect(page.locator(".comparison")).toHaveText("Previous best 200 lb");
  });

  test("with no cache and no connection, it says so instead of showing nothing", async ({
    page,
  }) => {
    await logOneSet(page, 20);
    await page.evaluate(() => sessionStorage.clear());
    // The page itself still loads (there is no service worker until M14); only the API is down.
    await page.route("**/api/workouts/*", (route) => route.abort());
    await page.reload();
    await expect(page.getByRole("heading", { name: "Couldn't load this workout." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Done" })).toBeVisible();
  });
});

test("without reduced motion the volume counts up and still lands on the exact total", async ({
  page,
}) => {
  await logOneSet(page, 20);
  await expect(page.locator(".volume")).toHaveText("200 lb");
  // Redraws after landing (the sync listener fires) never restart the animation.
  await page.waitForTimeout(100);
  await expect(page.locator(".volume")).toHaveText("200 lb");
});

test("the summary shows the server's numbers when this workout is the second person's first", async ({
  page,
  browser,
}) => {
  const someoneElse = `dev:summary-${Math.random().toString(36).slice(2, 10)}`;
  await logOneSet(page, 30);
  const other = await browser.newContext({ reducedMotion: "reduce" });
  const page2 = await other.newPage();
  await page2.route("**/config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export default { apiBase: "/api", auth: { mode: "dev", user: "${someoneElse}" } };`,
    }),
  );
  await logOneSet(page2, 10);
  // Their own first workout: nothing to compare to, whatever the first person lifted.
  await expect(page2.locator(".comparison")).toContainText("Nothing to compare against yet");
  await other.close();
});

test.describe("the muscle map on the summary", () => {
  test.use({ reducedMotion: "reduce" });

  /** @param {import("@playwright/test").Page} page */
  async function finishBenchPress(page) {
    await startWithExercise(page, "dumbbell bench press", "Dumbbell Bench Press");
    await weightInput(page, 1).fill("40");
    await checkButton(page, 1).click();
    await page.getByRole("button", { name: "Finish" }).click();
    await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  }

  /** @param {import("@playwright/test").Page} page */
  async function expectBenchPressMap(page) {
    await expect(page.locator(".bodymap-front [data-region=chest].is-primary")).not.toHaveCount(0);
    await expect(page.locator("[data-region=triceps].is-secondary")).not.toHaveCount(0);
    await expect(page.locator("[data-region=quads].is-primary")).toHaveCount(0);
    await expect(page.locator(".map-caption")).toHaveText(
      "Worked: Chest. Also: Front delts, Rear delts, Triceps.",
    );
  }

  test("a chest workout lights chest after the fun line, and a reload shows the same map", async ({
    page,
  }, info) => {
    await finishBenchPress(page);
    await expectBenchPressMap(page);
    await expect(page.locator(".fun + .map-panel")).toBeVisible();
    await noHorizontalScroll(page);
    await page.screenshot({
      path: `test-results/summary-map-${info.project.name}.png`,
      fullPage: true,
    });

    await page.reload();
    await expectBenchPressMap(page);

    // With nothing cached, the ids come from the server's copy instead.
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expectBenchPressMap(page);
  });

  test("the map fits a 320 px phone", async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await finishBenchPress(page);
    await expect(page.locator(".map-panel")).toBeVisible();
    await noHorizontalScroll(page);
    await page.screenshot({
      path: `test-results/summary-map-320-${info.project.name}.png`,
      fullPage: true,
    });
  });

  test("only exercises with a checked set are on the map", async ({ page }) => {
    await startWithExercise(page, "dumbbell bench press", "Dumbbell Bench Press");
    await weightInput(page, 1).fill("40");
    await checkButton(page, 1).click();
    await page.getByRole("link", { name: "Add exercise" }).click();
    await page.getByRole("searchbox", { name: "Search exercises" }).fill("barbell full squat");
    await page.locator(".result", { hasText: "Barbell Full Squat" }).first().click();
    await expect(page.locator("[data-region=glutes].is-primary")).not.toHaveCount(0);
    await page.getByRole("button", { name: "Finish" }).click();
    await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
    await expectBenchPressMap(page);
    await expect(page.locator("[data-region=glutes].is-primary")).toHaveCount(0);
  });

  test("a sync event while the summary is open keeps the same drawing", async ({ page }) => {
    await finishBenchPress(page);
    const svg = await page.locator(".bodymap-front").elementHandle();
    const saved = await page.locator(".saved").elementHandle();
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    // The "Saved" line is redrawn on every sync event, so once it is replaced, a redraw happened.
    await expect.poll(() => saved?.evaluate((el) => el.isConnected)).toBe(false);
    expect(await svg?.evaluate((el) => el === document.querySelector(".bodymap-front"))).toBe(true);
    await expect(page.locator(".bodymap-front")).toHaveCount(1);
    await expectBenchPressMap(page);
  });

  test("with no exercise in the catalog, the map is left out and the rest still shows", async ({
    page,
  }) => {
    await finishBenchPress(page);
    // What a workout of deleted custom exercises looks like.
    await page.route("**/api/workouts/*", async (route) => {
      const res = await route.fetch();
      await route.fulfill({
        response: res,
        body: (await res.text()).replaceAll('"0289"', '"c_gone"'),
      });
    });
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(page.locator(".stat-row", { hasText: "Unknown exercise" }).first()).toBeVisible();
    await expect(page.locator(".volume")).toHaveText("400 lb");
    await expect(page.locator(".map-panel")).toHaveCount(0);
  });
});

test("the count-up is not cut short by the sync events that follow a save", async ({ page }) => {
  await logOneSet(page, 20);
  const volume = await page.locator(".volume").elementHandle();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator(".volume")).toHaveText("200 lb");
  expect(await volume?.evaluate((el) => el.isConnected), "the same number, still counting").toBe(
    true,
  );
});
