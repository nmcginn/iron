import { test as base, expect } from "@playwright/test";

/**
 * Every test gets its own dev user, so the shared in-memory server never leaks stats from
 * one test into the next. `config.js` is the one file that says who we are (web/config.js).
 */
export const test = /** @type {import("@playwright/test").TestType<
  import("@playwright/test").PlaywrightTestArgs &
    import("@playwright/test").PlaywrightTestOptions & { user: string },
  import("@playwright/test").PlaywrightWorkerArgs & import("@playwright/test").PlaywrightWorkerOptions
>} */ (
  base.extend({
    // Playwright needs a destructured first argument even when it uses none of the fixtures.
    user: async ({ baseURL: _baseURL }, use) => {
      await use(`dev:e2e-${Math.random().toString(36).slice(2, 10)}`);
    },
    page: async ({ page, user }, use) => {
      await page.route("**/config.js", (route) =>
        route.fulfill({
          contentType: "text/javascript",
          body: `export default { apiBase: "/api", auth: { mode: "dev", user: "${user}" } };`,
        }),
      );
      /** @type {string[]} */
      const problems = [];
      page.on("pageerror", (err) => problems.push(err.message));
      await use(page);
      expect(problems, "uncaught errors in the page").toEqual([]);
    },
  })
);

export { expect };

/** @param {import("@playwright/test").Page} page */
export async function noHorizontalScroll(page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * Start a workout from Home and add one catalog exercise by searching for it.
 * @param {import("@playwright/test").Page} page
 * @param {string} search
 * @param {string} name
 */
export async function startWithExercise(page, search, name) {
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill(search);
  await page.locator(".result", { hasText: name }).first().click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

/**
 * @param {import("@playwright/test").Page} page
 * @param {number} setNo 1-based
 * @param {"pounds" | "kilograms"} [unit] what the person chose in Settings
 */
export function weightInput(page, setNo, unit = "pounds") {
  return page.getByRole("textbox", { name: `Weight in ${unit}, set ${setNo}` });
}

/** @param {import("@playwright/test").Page} page @param {number} setNo 1-based */
export function repsInput(page, setNo) {
  return page.getByRole("textbox", { name: `Reps, set ${setNo}` });
}

/** @param {import("@playwright/test").Page} page @param {number} setNo 1-based */
export function checkButton(page, setNo) {
  return page.getByRole("button", { name: `Set ${setNo} done` });
}

/** Open the menu on Home. @param {import("@playwright/test").Page} page */
export async function openMenu(page) {
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(page.getByRole("navigation", { name: "Menu" })).toBeVisible();
}
