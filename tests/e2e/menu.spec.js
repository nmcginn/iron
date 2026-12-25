// The ☰ menu on Home: what is in it, every way to close it, and that it never starts a workout.

import { expect, noHorizontalScroll, openMenu, test } from "./fixtures.js";

/** @param {import("@playwright/test").Page} page */
const menu = (page) => page.getByRole("navigation", { name: "Menu" });

test("the menu is on screen without scrolling, with links that fit a thumb, and the build", async ({
  page,
}, info) => {
  for (const width of [320, page.viewportSize()?.width ?? 380]) {
    await page.setViewportSize({ width, height: 640 });
    await page.goto("/");
    const button = page.getByRole("button", { name: "Menu" });
    await expect(button).toBeInViewport({ ratio: 1 });
    await expect(menu(page)).toBeHidden();
    await openMenu(page);
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(menu(page)).toBeInViewport({ ratio: 1 });
    await noHorizontalScroll(page);
    for (const target of [button, ...(await menu(page).locator("a, button").all())]) {
      const box = await target.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
    }
    await expect(menu(page).getByRole("link")).toHaveText(["Progress", "Settings"]);
    await expect(menu(page).getByRole("button")).toHaveCount(0); // no Sign out without sign-in
    await expect(menu(page)).toContainText("Version dev");
    await page.screenshot({ path: `test-results/menu-${width}-${info.project.name}.png` });
    await page.reload();
  }
});

test("a deployed app shows the date and commit it was built from", async ({ page }) => {
  await page.route("**/js/core/version.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: 'export const APP_VERSION = "2026-12-25-71e110e0c1b2a39485766554433221100ffeedda";',
    }),
  );
  // This version isn't "dev", so the app would install itself too.
  await page.route("**/sw.js", (route) => route.abort());
  await page.goto("/");
  await openMenu(page);
  await expect(menu(page)).toContainText("Version 2026-12-25 · 71e110e");
});

test("a tap beside the menu closes it and presses nothing under it", async ({ page }) => {
  await page.goto("/");
  const start = await page.getByRole("button", { name: "Start workout" }).boundingBox();
  if (!start) throw new Error("Start isn't on screen");
  await openMenu(page);
  await page.mouse.click(start.x + 10, start.y + start.height / 2);
  await expect(menu(page)).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("tetsu.active.v1"))).toBeNull();

  // And the button that opened it.
  await openMenu(page);
  const button = await page.getByRole("button", { name: "Menu" }).boundingBox();
  if (!button) throw new Error("the button isn't on screen");
  await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  await expect(menu(page)).toBeHidden();
});

test("by keyboard: Enter opens, Tab goes through it and out, Escape closes and stays put", async ({
  page,
}) => {
  await page.goto("/");
  const button = page.getByRole("button", { name: "Menu" });
  await button.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(menu(page).getByRole("link", { name: "Progress" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(button).toBeFocused();

  await page.keyboard.press("Enter");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Start workout" })).toBeFocused();
  await expect(menu(page)).toBeHidden();
});
