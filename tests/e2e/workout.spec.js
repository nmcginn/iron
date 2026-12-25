import {
  checkButton,
  expect,
  noHorizontalScroll,
  repsInput,
  startWithExercise,
  test,
  weightInput,
} from "./fixtures.js";

const NAME = "Cable Lateral Raise";

/**
 * Weight 21 × 10 reps × 2 sets = 420 lb, worked by hand from PLAN § Units.
 * @param {import("@playwright/test").Page} page
 */
async function logTwoSets(page) {
  await page.getByRole("button", { name: "Add set" }).click();
  await weightInput(page, 1).fill("20");
  await page.getByRole("button", { name: "Increase weight, set 1" }).click();
  await expect(weightInput(page, 1)).toHaveValue("21");
  // Row 2 still had row 1's old weight and was unchecked, so it followed (D12).
  await expect(weightInput(page, 2)).toHaveValue("21");
  await checkButton(page, 1).click();
  await checkButton(page, 2).click();
}

test("start, pick by search, log two sets, finish: the summary says Saved with the volume", async ({
  page,
}, info) => {
  await startWithExercise(page, "lateral raise", NAME);
  await page.screenshot({ path: `test-results/workout-empty-${info.project.name}.png` });
  await logTwoSets(page);
  await page.screenshot({ path: `test-results/workout-logged-${info.project.name}.png` });
  await noHorizontalScroll(page);

  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  await expect(page.locator(".volume")).toHaveText("420 lb");
  await expect(page).toHaveURL(/#\/summary\/[0-9a-f-]{36}$/);
  await page.screenshot({ path: `test-results/summary-${info.project.name}.png` });
  expect(await page.evaluate(() => localStorage.getItem("tetsu.pending.v1"))).toBe("[]");
  expect(await page.evaluate(() => localStorage.getItem("tetsu.active.v1"))).toBeNull();

  await page.getByRole("link", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await expect(page.getByText("1 workout logged")).toBeVisible();
});

test("the next workout starts with last time's sets already filled in", async ({ page }) => {
  await startWithExercise(page, "lateral raise", NAME);
  await logTwoSets(page);
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Done" }).click();

  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill("lateral raise");
  await page.locator(".result", { hasText: NAME }).first().click();

  await expect(weightInput(page, 1)).toHaveValue("21");
  await expect(repsInput(page, 1)).toHaveValue("10");
  await expect(weightInput(page, 2)).toHaveValue("21");
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "false");
  // One tap logs a pre-filled set.
  await checkButton(page, 1).click();
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
});

test("the Recent section lists exercises you have done, newest first", async ({ page }) => {
  await startWithExercise(page, "lateral raise", NAME);
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Done" }).click();
  await page.getByRole("button", { name: "Start workout" }).click();
  await expect(page.getByRole("heading", { name: "Recent" })).toBeVisible();
  await expect(page.locator(".result").first()).toContainText(NAME);
});

test("reload mid-workout restores every row, value and check", async ({ page }) => {
  await startWithExercise(page, "lateral raise", NAME);
  await page.getByRole("button", { name: "Add set" }).click();
  await page.getByRole("button", { name: "Add set" }).click();
  await weightInput(page, 2).fill("32.5");
  await repsInput(page, 2).fill("8");
  await checkButton(page, 2).click();
  await page.getByRole("textbox", { name: "Notes" }).fill("felt strong");
  await expect(checkButton(page, 2)).toHaveAttribute("aria-pressed", "true");

  await page.reload();

  await expect(page.getByRole("heading", { name: NAME, exact: true })).toBeVisible();
  await expect(page.locator(".set")).toHaveCount(3);
  await expect(weightInput(page, 2)).toHaveValue("32.5");
  await expect(repsInput(page, 2)).toHaveValue("8");
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "false");
  await expect(checkButton(page, 2)).toHaveAttribute("aria-pressed", "true");
  await expect(checkButton(page, 3)).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("felt strong");

  // And from Home, Resume workout comes back to the same place.
  await page.goto("/#/");
  await page.getByRole("link", { name: "Resume workout" }).click();
  await expect(checkButton(page, 2)).toHaveAttribute("aria-pressed", "true");
});

test("a value typed and then reloaded straight away is already saved", async ({ page }) => {
  await startWithExercise(page, "lateral raise", NAME);
  // No blur, no tap elsewhere: the keystroke itself must reach localStorage.
  await weightInput(page, 1).click();
  await page.keyboard.type("45");
  await page.reload();
  await expect(weightInput(page, 1)).toHaveValue("45");
});

test("typing a weight leaves a later set alone when it only matches part of the number", async ({
  page,
}) => {
  await startWithExercise(page, "lateral raise", NAME);
  await page.getByRole("button", { name: "Add set" }).click();
  await page.getByRole("button", { name: "Add set" }).click();
  await weightInput(page, 3).fill("10"); // a lighter last set
  await weightInput(page, 1).click();
  await page.keyboard.type("102.5"); // is 10 for a moment on the way
  await expect(weightInput(page, 2)).toHaveValue("102.5"); // had row 1's old weight (D12)
  await expect(weightInput(page, 3)).toHaveValue("10");

  // Coming back to the field starts again from the weights as they are now.
  await weightInput(page, 3).click();
  await page.keyboard.type("102.5");
  await weightInput(page, 1).click();
  await page.keyboard.type("95");
  await expect(weightInput(page, 2)).toHaveValue("95");
  await expect(weightInput(page, 3)).toHaveValue("95");
  await page.reload();
  await expect(weightInput(page, 3)).toHaveValue("95");
});

test("corrupt saved workout JSON doesn't break the app, and is kept aside", async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("tetsu.active.v1"))
      localStorage.setItem("tetsu.active.v1", '{"id":"x","exerc');
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("tetsu.active-corrupt.v1"))).toBe(
    '{"id":"x","exerc',
  );
});

test("finishing with nothing checked offers to discard instead of saving nothing", async ({
  page,
}) => {
  await startWithExercise(page, "lateral raise", NAME);
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Nothing to save.")).toBeVisible();
  await page.getByRole("button", { name: "Keep logging" }).click();
  await expect(page.getByText("Nothing to save.")).toBeHidden();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard workout" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("tetsu.active.v1"))).toBeNull();
});

test("an exercise already in the workout isn't added twice", async ({ page }) => {
  await startWithExercise(page, "lateral raise", NAME);
  await page.getByRole("link", { name: "Add exercise" }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill("lateral raise");
  await expect(page.locator(".result", { hasText: NAME }).first()).toContainText("In workout");
  await page.locator(".result", { hasText: NAME }).first().click();
  await expect(page.getByRole("heading", { name: NAME, exact: true })).toHaveCount(1);
});

test("exercises can be moved and removed, and sets removed only while unchecked", async ({
  page,
}) => {
  await startWithExercise(page, "lateral raise", NAME);
  await page.getByRole("link", { name: "Add exercise" }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill("push-up");
  await page.locator(".result").first().click();
  const names = page.locator(".card h2");
  await expect(names).toHaveCount(2);
  const second = await names.nth(1).textContent();
  await page.getByRole("button", { name: `Move ${second} up` }).click();
  await expect(names.first()).toHaveText(second ?? "");

  await page.getByRole("button", { name: "Add set" }).first().click();
  await checkButton(page, 1).first().click();
  const firstCard = page.locator(".card").first();
  await expect(firstCard.locator(".set").first().locator(".icon-btn")).toBeHidden();
  await firstCard.getByRole("button", { name: "Remove set 2" }).click();
  await expect(firstCard.locator(".set")).toHaveCount(1);
  await page.getByRole("button", { name: `Remove ${second}` }).click();
  await expect(names).toHaveCount(1);
});

test("the workout screen has big touch targets, big numbers and no sideways scroll", async ({
  page,
}) => {
  await startWithExercise(page, "lateral raise", NAME);
  await page.getByRole("button", { name: "Add set" }).click();
  await noHorizontalScroll(page);

  const tooSmall = await page.evaluate(() => {
    /** @type {string[]} */
    const problems = [];
    for (const el of document.querySelectorAll("main button, main a, main input, main textarea")) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue; // hidden
      const label = el.getAttribute("aria-label") ?? el.textContent?.trim() ?? el.tagName;
      if (box.width < 44 || box.height < 44) problems.push(`${label}: ${box.width}×${box.height}`);
      const tall = el.classList.contains("step") || el.classList.contains("check");
      if (tall && box.height < 48) problems.push(`${label} is under 48 px tall`);
      if (el.classList.contains("num") && Number.parseFloat(getComputedStyle(el).fontSize) < 20) {
        problems.push(`${label} font is under 20 px`);
      }
    }
    return problems;
  });
  expect(tooSmall).toEqual([]);
});

test("the picker fits the screen and filters by equipment chip", async ({ page }, info) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  await noHorizontalScroll(page);
  await page.getByRole("button", { name: "Kettlebell", exact: true }).click();
  await expect(page.getByRole("button", { name: "Kettlebell", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const equipment = await page.locator(".result .dim").allTextContents();
  expect(equipment.length).toBeGreaterThan(0);
  expect(equipment.every((t) => t.startsWith("kettlebell"))).toBe(true);
  await page.screenshot({ path: `test-results/picker-${info.project.name}.png` });
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill("zzzzqq");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
});

test("the workout view works at 320 px wide", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await startWithExercise(page, "lateral raise", NAME);
  await page.getByRole("button", { name: "Add set" }).click();
  await weightInput(page, 1).fill("1000");
  await noHorizontalScroll(page);
});

test("Start on a Home left open in another tab goes to the workout in progress, not over it", async ({
  page,
  context,
}) => {
  await page.goto("/");
  const start = page.getByRole("button", { name: "Start workout" });
  await expect(start).toBeVisible();
  const other = await context.newPage();
  await startWithExercise(other, "lateral raise", NAME);
  await checkButton(other, 1).click();

  await start.click();
  await expect(page).toHaveURL(/#\/workout$/);
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
});

test("a workout open in two tabs shows what the other tab logged, and doesn't undo it", async ({
  page,
  context,
}) => {
  await startWithExercise(page, "lateral raise", NAME);
  const other = await context.newPage();
  await other.goto("/#/workout");
  await checkButton(other, 1).click();

  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("textbox", { name: "Notes" }).fill("felt good");
  await expect(other.getByRole("textbox", { name: "Notes" })).toHaveValue("felt good");
  await expect(checkButton(other, 1)).toHaveAttribute("aria-pressed", "true");

  await other.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
});
