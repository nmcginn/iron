// The rest timer and the Settings screen (M19). `page.clock` drives the time.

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

const NAME = "Cable Lateral Raise";

/** @typedef {import("@playwright/test").Page} Page */

/** @param {Page} page */
const bar = (page) => page.getByRole("region", { name: "Rest timer" });
/** @param {Page} page */
const countdown = (page) => page.locator(".rest-clock");
/** @param {Page} page @param {string} name */
const stored = (page, name) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), `tetsu.${name}.v1`);

/** Takes over the clock, and records what the phone is asked to do. @param {Page} page */
async function setUp(page) {
  await page.clock.install({ time: new Date("2026-12-24T17:00:00Z") });
  await page.addInitScript(() => {
    const buzzes = /** @type {any} */ (window);
    buzzes.buzzes = [];
    navigator.vibrate = (pattern) => buzzes.buzzes.push(pattern) > 0;
  });
}

/** From here only `runFor` moves the clock. It can't be stopped in the past, so it skips a minute,
 * more than any slow machine needs. @param {Page} page */
async function freeze(page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
}
/** @param {Page} page */
const buzzes = (page) => page.evaluate(() => /** @type {any} */ (window).buzzes.length);

/** One exercise with three sets, and a clock that has stopped. @param {Page} page */
async function threeSets(page) {
  await setUp(page);
  await startWithExercise(page, "lateral raise", NAME);
  await page.getByRole("button", { name: "Add set" }).click();
  await page.getByRole("button", { name: "Add set" }).click();
  await freeze(page);
}

test("ticking a set counts down 1:30, says when the rest is over, and buzzes once", async ({
  page,
}, info) => {
  await threeSets(page);
  await expect(bar(page)).toBeHidden();
  await checkButton(page, 1).click();
  await expect(countdown(page)).toHaveText("1:30");
  await page.clock.runFor(30_000);
  await expect(countdown(page)).toHaveText("1:00");
  await page.screenshot({ path: `test-results/rest-running-${info.project.name}.png` });

  await page.clock.runFor(59_000);
  await expect(countdown(page)).toHaveText("0:01");
  expect(await buzzes(page)).toBe(0);
  await page.clock.runFor(1_000);
  await expect(bar(page)).toContainText("Rest over");
  await expect(countdown(page)).toHaveText("0:00 ago");
  await page.clock.runFor(75_000);
  await expect(countdown(page)).toHaveText("1:15 ago");
  expect(await buzzes(page)).toBe(1);
  await page.screenshot({ path: `test-results/rest-over-${info.project.name}.png` });

  // Ten minutes on, it stops asking.
  await page.clock.runFor(525_000);
  await expect(bar(page)).toBeHidden();
});

test("+30 s adds to the rest, or starts 30 s more once it is over, and Skip ends it", async ({
  page,
}) => {
  await threeSets(page);
  await checkButton(page, 1).click();
  await page.clock.runFor(10_000);
  await page.getByRole("button", { name: "+30 s" }).click();
  await expect(countdown(page)).toHaveText("1:50");
  await page.clock.runFor(120_000);
  await expect(countdown(page)).toHaveText("0:10 ago");
  await page.getByRole("button", { name: "+30 s" }).click();
  await expect(countdown(page)).toHaveText("0:30");
  await expect(bar(page)).not.toContainText("Rest over");
  await page.clock.runFor(30_000);
  expect(await buzzes(page)).toBe(2);

  await page.getByRole("button", { name: "Skip" }).click();
  await expect(bar(page)).toBeHidden();
  expect(await stored(page, "rest")).toBeNull();
  await page.reload();
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(bar(page)).toBeHidden();
});

test("the next ✓ starts the rest again from the full length, and unticking ends it", async ({
  page,
}) => {
  await threeSets(page);
  await checkButton(page, 1).click();
  await page.clock.runFor(100_000);
  await expect(countdown(page)).toHaveText("0:10 ago");
  await checkButton(page, 2).click();
  await expect(countdown(page)).toHaveText("1:30");
  await checkButton(page, 2).click();
  await expect(checkButton(page, 2)).toHaveAttribute("aria-pressed", "false");
  await expect(bar(page)).toBeHidden();
  expect(await stored(page, "rest")).toBeNull();
});

test("a reload mid-rest carries on at the right second, with every row and ✓ as it was", async ({
  page,
}) => {
  await threeSets(page);
  await weightInput(page, 2).fill("102.5");
  await repsInput(page, 2).fill("13");
  await checkButton(page, 2).click();
  await page.clock.runFor(20_000);
  const before = await stored(page, "active");
  await page.reload();
  await expect(countdown(page)).toHaveText("1:10");
  expect(await stored(page, "active")).toEqual(before);
  await expect(page.locator(".set")).toHaveCount(3);
  await expect(weightInput(page, 2)).toHaveValue("102.5");
  await expect(repsInput(page, 2)).toHaveValue("13");
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "false");
  await expect(checkButton(page, 2)).toHaveAttribute("aria-pressed", "true");
  await expect(checkButton(page, 3)).toHaveAttribute("aria-pressed", "false");

  // It ends once and buzzes once, and coming back to it later doesn't buzz again.
  await page.clock.runFor(70_500);
  await expect(bar(page)).toContainText("Rest over");
  expect(await buzzes(page)).toBe(1);
  await page.reload();
  await expect(countdown(page)).toHaveText("0:00 ago");
  await page.clock.runFor(5_000);
  await expect(countdown(page)).toHaveText("0:05 ago");
  expect(await buzzes(page)).toBe(0); // counted afresh since the reload
});

test("a phone that was locked when the rest ended shows how long ago, and doesn't buzz", async ({
  page,
}) => {
  await threeSets(page);
  await checkButton(page, 1).click();
  await page.clock.runFor(5_000);
  // Asleep: time passes with no timer running, then everything due fires once.
  await page.clock.fastForward(145_000);
  await expect(countdown(page)).toHaveText("1:00 ago");
  expect(await buzzes(page)).toBe(0);
});

test("the rest carries on from the picker, and nothing is left ticking elsewhere", async ({
  page,
}) => {
  await setUp(page);
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.ticking = new Set();
    const { setInterval: start, clearInterval: stop } = window;
    w.setInterval = (/** @type {any[]} */ ...args) => {
      const id = start.apply(window, /** @type {any} */ (args));
      w.ticking.add(id);
      return id;
    };
    w.clearInterval = (/** @type {any} */ id) => {
      w.ticking.delete(id);
      stop.call(window, id);
    };
  });
  const ticking = () => page.evaluate(() => /** @type {any} */ (window).ticking.size);
  await startWithExercise(page, "lateral raise", NAME);
  await freeze(page);
  await checkButton(page, 1).click();
  expect(await ticking()).toBe(2); // the workout's clock and the rest
  await page.getByRole("button", { name: "+30 s" }).click();
  expect(await ticking()).toBe(2);
  await page.getByRole("link", { name: "Add exercise" }).click();
  await expect(page.getByRole("searchbox", { name: "Search exercises" })).toBeVisible();
  expect(await ticking()).toBe(0);
  await page.clock.runFor(40_000);
  await page.goBack();
  await expect(countdown(page)).toHaveText("1:20");
});

test("Finish and Discard end the rest", async ({ page }) => {
  await threeSets(page);
  await checkButton(page, 1).click();
  expect(await stored(page, "rest")).toMatchObject({ rest_s: 90 });
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  expect(await stored(page, "rest")).toBeNull();

  await startWithExercise(page, "lateral raise", NAME);
  await expect(bar(page)).toBeHidden();
  await checkButton(page, 1).click();
  await expect(bar(page)).toBeVisible();
  await page.getByRole("button", { name: "Discard workout" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard workout" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  expect(await stored(page, "rest")).toBeNull();
});

test("no rest while editing a past workout, and one in progress is left alone", async ({
  page,
}) => {
  await threeSets(page);
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  const id = page.url().split("/").at(-1);
  await startWithExercise(page, "lateral raise", NAME);
  await checkButton(page, 1).click();
  const rest = await stored(page, "rest");

  await page.goto(`/#/history/${id}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Edit workout" })).toBeVisible();
  await checkButton(page, 1).click();
  await checkButton(page, 1).click();
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(bar(page)).toHaveCount(0);
  expect(await stored(page, "rest")).toEqual(rest);
});

test("the bar moves nothing when it comes or goes, even at the very bottom of the page", async ({
  page,
}) => {
  await threeSets(page);
  const places = () =>
    page.evaluate(() => ({
      checks: [...document.querySelectorAll(".check")].map((el) => el.getBoundingClientRect().top),
      scrollY: window.scrollY,
      pageHeight: document.documentElement.scrollHeight,
    }));
  // Ticked in place, because Playwright's own click may scroll first.
  const tick = () =>
    page.evaluate(() => document.querySelector(".check")?.dispatchEvent(new MouseEvent("click")));
  for (const end of [false, true]) {
    await page.evaluate((e) => window.scrollTo(0, e ? document.body.scrollHeight : 0), end);
    const before = await places();
    await tick();
    await expect(bar(page)).toBeVisible();
    expect(await places()).toEqual(before);
    await tick();
    await expect(bar(page)).toBeHidden();
    expect(await places()).toEqual(before);
  }
});

test("scrolled to the end, the bar covers neither Finish nor anything else", async ({ page }) => {
  for (const width of [320, 380, 1280]) {
    await page.setViewportSize({ width, height: 640 });
    if (width === 320) await threeSets(page);
    else await checkButton(page, 1).click(); // untick, to tick again below
    await checkButton(page, 1).click();
    await expect(bar(page)).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const { lowest, top } = await page.evaluate(() => {
      const rest = document.querySelector(".rest");
      const others = [...document.querySelectorAll("main button, main a, main textarea")].filter(
        (el) => !rest?.contains(el),
      );
      return {
        lowest: Math.max(...others.map((el) => el.getBoundingClientRect().bottom)),
        top: rest?.getBoundingClientRect().top ?? 0,
      };
    });
    expect(lowest).toBeLessThanOrEqual(top);
  }
});

test("a tick of the timer doesn't interrupt typing a weight", async ({ page }) => {
  await threeSets(page);
  await checkButton(page, 1).click();
  await weightInput(page, 2).click();
  await page.keyboard.type("10");
  await page.clock.runFor(3_000);
  await page.keyboard.type("2.");
  await page.clock.runFor(90_000); // over zero as well
  await page.keyboard.type("5");
  await expect(weightInput(page, 2)).toBeFocused();
  await expect(weightInput(page, 2)).toHaveValue("102.5");
  await expect(bar(page)).toContainText("Rest over");
  expect((await stored(page, "active")).exercises[0].sets[1].weight_lb).toBe(102.5);
});

/** Makes every write to one key fail, as a full phone would. @param {Page} page @param {string} key */
const breakWrites = (page, key) =>
  page.evaluate((broken) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === broken) throw new DOMException("full", "QuotaExceededError");
      write.call(this, k, v);
    };
  }, key);

test("a rest that can't be stored still counts, and the set is saved with no error", async ({
  page,
}) => {
  await threeSets(page);
  await breakWrites(page, "tetsu.rest.v1");
  await checkButton(page, 1).click();
  await expect(countdown(page)).toHaveText("1:30");
  await expect(page.getByRole("alert")).toBeHidden();
  expect((await stored(page, "active")).exercises[0].sets[0].done).toBe(true);
  expect(await stored(page, "rest")).toBeNull();
});

test("a set that didn't reach the disk warns, and starts no rest", async ({ page }) => {
  await threeSets(page);
  await breakWrites(page, "tetsu.active.v1");
  await checkButton(page, 1).click();
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("alert")).toContainText("Couldn't save on this phone.");
  await expect(bar(page)).toBeHidden();
  expect(await stored(page, "rest")).toBeNull();
});

test("Settings changes the length for the next set, survives a reload, and can turn it off", async ({
  page,
}, info) => {
  await threeSets(page);
  await page.goto("/#/");
  await openMenu(page);
  await page.getByRole("link", { name: "Settings" }).click();
  /** @param {string} name */
  const chip = (name) => page.getByRole("button", { name, exact: true });
  await expect(chip("1:30")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: `test-results/settings-${info.project.name}.png` });
  await chip("3:00").click();
  await expect(chip("3:00")).toHaveAttribute("aria-pressed", "true");
  await expect(chip("1:30")).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(chip("3:00")).toHaveAttribute("aria-pressed", "true");
  await page.goto("/#/workout");
  await checkButton(page, 1).click();
  await expect(countdown(page)).toHaveText("3:00");

  await page.goto("/#/settings");
  await chip("Off").click();
  await page.goto("/#/workout");
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(bar(page)).toBeHidden();
  await checkButton(page, 2).click();
  await expect(checkButton(page, 2)).toHaveAttribute("aria-pressed", "true");
  await expect(bar(page)).toBeHidden();
});

test("a choice that can't be stored says so and stays as it was", async ({ page }) => {
  await page.goto("/#/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await breakWrites(page, "tetsu.prefs.v1");
  await page.getByRole("button", { name: "Off" }).click();
  await expect(page.getByRole("alert")).toContainText("Couldn't save that.");
  await expect(page.getByRole("button", { name: "Off" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "1:30" })).toHaveAttribute("aria-pressed", "true");
});

test("the bar and Settings are easy to hit and fit 320 px", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await threeSets(page);
  await checkButton(page, 1).click();
  await page.clock.runFor(90_000 + 599_000); // the longest words the bar ever shows
  await expect(countdown(page)).toHaveText("9:59 ago");
  await noHorizontalScroll(page);
  const words = await countdown(page).boundingBox();
  const extend = await bar(page).getByRole("button", { name: "+30 s" }).boundingBox();
  if (!words || !extend) throw new Error("the bar isn't on screen");
  expect(words.x + words.width, "the time is clear of the buttons").toBeLessThanOrEqual(extend.x);
  const sizes = await bar(page).evaluate((el) => ({
    heights: [...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect().height),
    tops: new Set([...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect().top))
      .size,
    widths: [...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect().width),
    font: Number.parseFloat(getComputedStyle(el.querySelector(".rest-clock") ?? el).fontSize),
  }));
  expect(Math.min(...sizes.heights)).toBeGreaterThanOrEqual(48);
  expect(Math.min(...sizes.widths)).toBeGreaterThanOrEqual(44);
  expect(sizes.tops, "both buttons on one line").toBe(1);
  expect(sizes.font).toBeGreaterThanOrEqual(20);
  await page.screenshot({ path: `test-results/rest-320-${info.project.name}.png` });

  await page.goto("/#/");
  await openMenu(page);
  const link = await page.getByRole("link", { name: "Settings" }).boundingBox();
  expect(link?.height).toBeGreaterThanOrEqual(44);
  expect(link?.width).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: `test-results/home-settings-link-320-${info.project.name}.png` });
  await page.getByRole("link", { name: "Settings" }).click();
  await noHorizontalScroll(page);
  for (const chip of await page.locator(".chip").all()) {
    const box = await chip.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: `test-results/settings-320-${info.project.name}.png` });
});
