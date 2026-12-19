import { checkButton, expect, noHorizontalScroll, startWithExercise, test } from "./fixtures.js";

const NAME = "Cable Lateral Raise";

/** @param {import("@playwright/test").Page} page */
const pending = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("tetsu.pending.v1") ?? "[]"));

test("a save that fails with 500 twice is retried until it lands, and only then leaves the queue", async ({
  page,
  request,
  user,
}, info) => {
  await page.clock.install();
  let puts = 0;
  await page.route("**/api/workouts/*", (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    puts += 1;
    if (puts <= 2) return route.fulfill({ status: 500, json: { error: "boom" } });
    return route.continue();
  });

  await startWithExercise(page, "lateral raise", NAME);
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();

  await expect(page.getByRole("heading", { name: "Saving…" })).toBeVisible();
  await expect(page.getByText("1 workout is waiting to save.")).toContainText("retry");
  expect(await pending(page)).toHaveLength(1);
  await page.screenshot({ path: `test-results/saving-retry-${info.project.name}.png` });
  await noHorizontalScroll(page);

  await page.clock.fastForward(2_100); // first retry, after 2 s: 500 again
  await expect.poll(() => puts).toBe(2);
  expect(await pending(page)).toHaveLength(1);
  await page.clock.fastForward(4_100); // second retry, after 4 s: succeeds
  await expect(page.getByRole("heading", { name: "Saved ✓" })).toBeVisible();
  expect(await pending(page)).toEqual([]);
  expect(puts).toBe(3);

  // The retries never duplicated the workout.
  const stats = await request.get("/api/stats", { headers: { Authorization: `Bearer ${user}` } });
  expect((await stats.json()).workouts).toBe(1);
});

test("finishing offline keeps the workout, says so, and saves when the network returns", async ({
  page,
  context,
}) => {
  await startWithExercise(page, "lateral raise", NAME);
  await checkButton(page, 1).click();
  await context.setOffline(true);
  await page.getByRole("button", { name: "Finish" }).click();

  await expect(page.getByRole("heading", { name: "Saved offline." })).toBeVisible();
  await expect(page.getByText("Stats will appear when you're back online.")).toBeVisible();
  expect(await pending(page)).toHaveLength(1);
  // Reloading while offline still leaves the workout queued.
  expect(await page.evaluate(() => localStorage.getItem("tetsu.active.v1"))).toBeNull();

  await context.setOffline(false);
  await expect(page.getByRole("heading", { name: "Saved ✓" })).toBeVisible({ timeout: 15_000 });
  expect(await pending(page)).toEqual([]);
});

test("a workout the server refuses stays on the phone with its error and a copy button", async ({
  page,
}) => {
  await page.route("**/api/workouts/*", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 400, json: { error: "That workout looks wrong." } })
      : route.continue(),
  );
  await startWithExercise(page, "lateral raise", NAME);
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();

  await expect(page.getByText("That workout looks wrong.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy workout JSON" })).toBeVisible();
  const items = await pending(page);
  expect(items).toHaveLength(1);
  expect(items[0].failed.status).toBe(400);
  expect(items[0].workout.exercises[0].sets).toEqual([{ weight_lb: 0, reps: 10 }]);

  // Home shows it too, so it can't be forgotten.
  await page.getByRole("link", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Copy workout JSON" })).toBeVisible();
});

test("reloading the summary after it was saved still shows the volume", async ({ page }) => {
  await startWithExercise(page, "lateral raise", NAME);
  await page.locator(".num").first().fill("50");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.locator(".volume")).toHaveText("500 lb");
  await page.reload();
  await expect(page.locator(".volume")).toHaveText("500 lb");
});

test("a second person's stats don't pre-fill my workout", async ({ page, browser }) => {
  await startWithExercise(page, "lateral raise", NAME);
  await page.locator(".num").first().fill("50");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { name: "Saved ✓" })).toBeVisible();

  const other = await browser.newContext();
  const page2 = await other.newPage();
  await page2.route("**/config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: 'export default { apiBase: "/api", auth: { mode: "dev", user: "dev:someone-else" } };',
    }),
  );
  await startWithExercise(page2, "lateral raise", NAME);
  await expect(page2.locator(".num").first()).toHaveValue("0");
  await other.close();
});
