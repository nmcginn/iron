import { expect, noHorizontalScroll, startWithExercise, test } from "./fixtures.js";

/** @param {import("@playwright/test").Page} page @param {string} search @param {string} name */
async function addAnother(page, search, name) {
  await page.getByRole("link", { name: "Add exercise" }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill(search);
  await page.locator(".result", { hasText: name }).first().click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

test("adding a chest exercise lights chest on the front, then a row lights the upper back", async ({
  page,
}, info) => {
  await startWithExercise(page, "dumbbell bench press", "Dumbbell Bench Press");
  const front = page.locator(".bodymap-front");
  const back = page.locator(".bodymap-back");
  await expect(front.locator("[data-region=chest].is-primary").first()).toBeVisible();
  await expect(back.locator("[data-region=upper_back].is-primary")).toHaveCount(0);
  await expect(page.locator(".map-caption")).toContainText("Working: Chest");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `test-results/bodymap-chest-${info.project.name}.png` });

  await addAnother(page, "low seated row", "Cable Low Seated Row");
  await expect(back.locator("[data-region=upper_back].is-primary").first()).toBeVisible();
  // Still lit: adding an exercise never un-lights what was already worked.
  await expect(front.locator("[data-region=chest].is-primary").first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `test-results/bodymap-row-${info.project.name}.png` });

  // Both views fit in 360 px, and the page does not scroll sideways at 380 or 1280 px.
  const box = await page.locator(".bodymap").boundingBox();
  expect(box?.width).toBeLessThanOrEqual(360);
  await noHorizontalScroll(page);
});

test("removing the only exercise puts the map back to blank", async ({ page }) => {
  await startWithExercise(page, "dumbbell bench press", "Dumbbell Bench Press");
  await expect(page.locator("[data-region].is-primary").first()).toBeVisible();
  await page.getByRole("button", { name: "Remove Dumbbell Bench Press" }).click();
  await expect(page.locator("[data-region].is-primary")).toHaveCount(0);
  await expect(page.locator("[data-region].is-secondary")).toHaveCount(0);
  await expect(page.locator(".map-caption")).toHaveText("No muscles selected yet.");
});

test("the picker shows the workout's muscles and previews the one under the pointer", async ({
  page,
}, info) => {
  await startWithExercise(page, "dumbbell bench press", "Dumbbell Bench Press");
  await page.getByRole("link", { name: "Add exercise" }).click();
  await expect(page.locator("[data-region=chest].is-primary").first()).toBeVisible();
  // The click above left the pointer where a result may now be, and that result is rightly
  // previewed. Move it away, so this checks the map with nothing under the pointer.
  await page.mouse.move(0, 0);
  await expect(page.locator(".is-preview")).toHaveCount(0);

  await page.getByRole("searchbox", { name: "Search exercises" }).fill("barbell full squat");
  const squat = page.locator(".result", { hasText: "Barbell Full Squat" }).first();
  await squat.hover();
  await expect(page.locator("[data-region=quads].is-preview").first()).toBeVisible();
  // The preview is an outline only: the squat's regions are not lit as if already in the workout.
  await expect(page.locator("[data-region=quads].is-secondary")).toHaveCount(0);
  await expect(page.locator("[data-region=glutes].is-primary")).toHaveCount(0);
  await page.screenshot({ path: `test-results/bodymap-preview-${info.project.name}.png` });

  await page.mouse.move(0, 0);
  await expect(page.locator(".is-preview")).toHaveCount(0);
});

test("updating the map recolours the same polygons, in well under a frame", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    // A variable, so tsc doesn't try to resolve a served URL as a file.
    const url = "/js/ui/bodymap.js";
    const { renderBodyMap, updateBodyMap } = await import(url);
    const box = document.createElement("div");
    document.body.append(box);
    renderBodyMap(box);
    const before = [...box.querySelectorAll("polygon")];
    // Every attribute except `class`, per polygon.
    const attrs = () =>
      before.map((p) =>
        [...p.attributes]
          .filter((a) => a.name !== "class")
          .map((a) => `${a.name}=${a.value}`)
          .join(";"),
      );
    const attrsBefore = attrs();
    const start = performance.now();
    updateBodyMap(
      box,
      new Map([
        ["chest", "primary"],
        ["triceps", "secondary"],
      ]),
      new Map([["quads", "primary"]]),
    );
    const ms = performance.now() - start;
    const after = [...box.querySelectorAll("polygon")];
    return {
      sameNodes: before.length === after.length && before.every((p, i) => p === after[i]),
      attrsUnchanged: JSON.stringify(attrsBefore) === JSON.stringify(attrs()),
      count: before.length,
      primary: box.querySelectorAll(".is-primary").length,
      secondary: box.querySelectorAll(".is-secondary").length,
      preview: box.querySelectorAll(".is-preview").length,
      ms,
    };
  });
  expect(result.sameNodes).toBe(true);
  expect(result.attrsUnchanged).toBe(true);
  expect(result.count).toBeGreaterThan(40);
  expect(result.primary).toBeGreaterThan(0);
  expect(result.secondary).toBeGreaterThan(0);
  expect(result.preview).toBeGreaterThan(0);
  expect(result.ms).toBeLessThan(16);
});

test("the map is back after a reload mid-workout", async ({ page }) => {
  await startWithExercise(page, "dumbbell bench press", "Dumbbell Bench Press");
  await page.reload();
  await expect(page.locator("[data-region=chest].is-primary").first()).toBeVisible();
});
