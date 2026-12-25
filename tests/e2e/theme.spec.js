// The light theme (M26, PLAN § Look and feel): every screen in it, with its text checked for
// contrast where it really sits, and a phone that changes its mind in the middle of a workout.

import { contrast, THEMES } from "../js/theme-colors.js";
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
import { BENCH, DEADLIFT, NOW, PUSH_UP, RAISE, seed, workout } from "./progress-fixtures.js";

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} Request */
/** @typedef {import("../js/theme-colors.js").Scheme} Scheme */

test.use({ colorScheme: "light", reducedMotion: "reduce" });

const NAME = "Cable Lateral Raise";
const SQUAT = "Titan Belt Squat";

/** Ids no other test uses. */
const newId = () => `0193d2c4-7a10-7${crypto.randomUUID().slice(15)}`;

/** @param {string} rgb as computed, "rgb(1, 2, 3)" @returns {string} "#010203", or as it was if see-through */
const hex = (rgb) => {
  const parts = rgb.match(/^rgb\((\d+), (\d+), (\d+)\)$/)?.slice(1);
  return parts ? `#${parts.map((p) => Number(p).toString(16).padStart(2, "0")).join("")}` : rgb;
};

/** Every piece of text on the screen, its colour and the colour under it. A disabled ‹ or › is left
 * out: it is faint on purpose. @param {Page} page */
const textOnScreen = (page) =>
  page.evaluate(() => {
    /** @param {Element | null} el @returns {string} */
    const under = (el) => {
      if (!el) return "nothing";
      const colour = getComputedStyle(el).backgroundColor;
      return colour === "rgba(0, 0, 0, 0)" ? under(el.parentElement) : colour;
    };
    /** @type {{words: string, colour: string, on: string, isHint?: boolean}[]} */
    const found = [];
    for (const el of document.body.querySelectorAll("*")) {
      if (!el.checkVisibility({ visibilityProperty: true }) || el.matches(".icon-btn:disabled"))
        continue;
      const style = getComputedStyle(el);
      /** @param {string} words @param {string} colour */
      const add = (words, colour) => found.push({ words, colour, on: under(el) });
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (el.value) add(el.value, style.color);
        const colour = getComputedStyle(el, "::placeholder").color;
        if (el.placeholder && !el.value)
          found.push({ words: el.placeholder, colour, on: under(el), isHint: true });
      }
      const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE);
      const words = own.map((n) => n.textContent ?? "").join("");
      if (words.trim()) add(words, el instanceof SVGElement ? style.fill : style.color);
    }
    return found;
  });

/** Text too faint for the theme, or in a colour that isn't one of its tokens.
 * @param {Page} page @param {Scheme} scheme */
async function textProblems(page, scheme) {
  const ours = new Set(Object.values(THEMES[scheme]));
  const all = await textOnScreen(page);
  expect(all.length).toBeGreaterThan(0);
  return all.flatMap(({ words, colour, on, isHint }) => {
    if (isHint && !THEMES[scheme].hint) return []; // the browser's own grey (app.css)
    const [text, surface] = [hex(colour), hex(on)];
    const where = `"${words.trim().slice(0, 40)}" is ${text} on ${surface}`;
    if (!ours.has(text) || !ours.has(surface)) return [`${where}, which the theme doesn't have`];
    const ratio = contrast(text, surface);
    return ratio < 4.5 ? [`${where}: ${ratio.toFixed(2)}:1`] : [];
  });
}

/** Checks the screen in both themes, and takes light pictures of it: at this project's width, and
 * on the phone at 320 px too. @param {Page} page @param {string} name */
async function look(page, name) {
  const size = page.viewportSize() ?? { width: 380, height: 800 };
  const { project } = test.info();
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await textProblems(page, "dark"), `${name}, dark`).toEqual([]);
  await page.emulateMedia({ colorScheme: "light" });
  expect(await textProblems(page, "light"), `${name}, light`).toEqual([]);
  for (const width of project.name === "mobile" ? [320, size.width] : [size.width]) {
    await page.setViewportSize({ width, height: size.height });
    await noHorizontalScroll(page);
    const path = `test-results/light-${name}-${width}.png`;
    await page.screenshot({ path, fullPage: true });
  }
}

/** @param {Request} request @param {string} user @param {string} path @param {any} data */
async function put(request, user, path, data) {
  const headers = { Authorization: `Bearer ${user}` };
  const res = await request.put(`/api${path}`, { headers, data });
  expect(res.ok(), await res.text()).toBe(true);
}

/** @param {Request} request @param {string} user @param {string} name @param {string[]} exerciseIds */
async function seedRoutine(request, user, name, exerciseIds) {
  const id = newId();
  await put(request, user, `/routines/${id}`, { id, name, exercise_ids: exerciseIds });
}

/** From here nothing can be stored, as on a full phone. @param {Page} page */
const fillStorage = (page) =>
  page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });

/** Signed out, with sign-in on. @param {Page} page */
const signedOut = (page) =>
  page.route("**/config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export default { apiBase: "/api", auth: { mode: "cognito", domain: "auth.test.example.com", clientId: "c", redirectUri: "http://127.0.0.1:4173/" } };`,
    }),
  );

/** @param {Page} page @param {string} name */
const tap = (page, name) => page.getByRole("button", { name, exact: true }).click();

test("Home: the first time, and with routines, a workout under way and an unsaved edit", async ({
  page,
  request,
  user,
}) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await look(page, "home-first");

  const past = workout("2026-12-22T17:00:00Z", [[RAISE, [[22, 12]]]]);
  await seed(request, user, [past, workout("2026-12-20T17:00:00Z", [[BENCH, [[60, 10]]]])]);
  await seedRoutine(request, user, "Push day", [BENCH, RAISE]);
  await seedRoutine(request, user, "Legs", [DEADLIFT]);
  await startWithExercise(page, "lateral raise", NAME);
  await page.goto(`/#/history/${past.id}`);
  await tap(page, "Edit");
  await weightInput(page, 1).fill("25");
  await page.goto("/#/");
  await expect(page.locator(".history-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Start Push day" }).click();
  await expect(page.getByRole("button", { name: "Replace it" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Resume workout" })).toBeVisible();
  await expect(page.getByText("aren't saved yet")).toBeVisible();
  await look(page, "home-busy");
  await openMenu(page);
  await look(page, "home-menu");
});

test("the workout: ticked and unticked sets, How to, the rest bar, and its warnings", async ({
  page,
}) => {
  await page.clock.install({ time: new Date(NOW) });
  await startWithExercise(page, "lateral raise", NAME);
  await weightInput(page, 1).fill("102.5");
  await tap(page, "Add set");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: `How to do ${NAME}` }).click();
  await expect(page.locator(".how-to li").first()).toBeVisible();
  await expect(page.locator(".rest-clock")).toBeVisible();
  await look(page, "workout-rest");

  await page.clock.fastForward(100_000);
  await expect(page.getByRole("region", { name: "Rest timer" })).toContainText("Rest over");
  await tap(page, "Discard workout");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await fillStorage(page);
  await checkButton(page, 2).click();
  await expect(page.getByRole("alert").filter({ hasText: "storage is full" })).toBeVisible();
  await look(page, "workout-warnings");
});

test("the picker and the exercise form", async ({ page, request, user }) => {
  const id = `c_${newId()}`;
  await put(request, user, `/exercises/custom/${id}`, {
    ...{ id, name: SQUAT, equipment: "cable" },
    ...{ primary: ["quads"], secondary: ["glutes"] },
  });
  await seed(request, user, [workout("2026-12-22T17:00:00Z", [[PUSH_UP, [[0, 12]]]])]);
  await startWithExercise(page, "dumbbell bench press", "Dumbbell Bench Press");
  await page.getByRole("link", { name: "Add exercise" }).click();
  const search = page.getByRole("searchbox", { name: "Search exercises" });
  await search.fill("dumbbell bench press");
  await expect(page.locator(".tag").first()).toHaveText("In workout");
  await page
    .getByRole("button", { name: /^How to do/ })
    .first()
    .click();
  await expect(page.locator(".how-to li").first()).toBeVisible();
  await page.locator(".result").nth(1).focus(); // previews it on the map
  await look(page, "picker");
  await search.fill("");
  await expect(page.getByRole("heading", { name: "Recent" })).toBeVisible();
  await tap(page, "Cable");
  await look(page, "picker-all");
  await tap(page, "All");
  await search.fill("zzzz");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await look(page, "picker-nothing");

  await search.fill(SQUAT);
  await page.getByRole("button", { name: `Edit ${SQUAT}` }).click();
  await page.getByLabel("Name").fill("");
  await tap(page, "Save");
  await expect(page.getByRole("alert").first()).toBeVisible();
  await tap(page, "Delete exercise");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await look(page, "exercise-form");
});

test("the summary: records, the share link, retrying, offline and refused", async ({
  page,
  request,
  user,
  context,
}) => {
  await seed(request, user, [
    workout("2026-12-22T17:00:00Z", [[RAISE, [[20, 10]]], [PUSH_UP, [[0, 12]]]]), // biome-ignore format: one workout a line
  ]);
  /** @type {number | null} what the server answers a save with, if not the truth */
  let answer = null;
  await page.route("**/api/workouts/*", (route) =>
    answer !== null && route.request().method() === "PUT"
      ? route.fulfill({ status: answer, json: { error: "That workout looks wrong." } })
      : route.continue(),
  );
  const finish = async () => {
    await startWithExercise(page, "lateral raise", NAME);
    await weightInput(page, 1).fill("40");
    await checkButton(page, 1).click();
    await tap(page, "Finish");
  };
  await finish();
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Records" })).toBeVisible();
  await tap(page, "Share");
  await expect(page.locator(".share-link")).toBeVisible();
  await look(page, "summary-records");

  answer = 500;
  await finish();
  await expect(page.getByText("The server had a problem.")).toBeVisible();
  await look(page, "summary-retrying");

  answer = 400;
  await page.reload();
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("refused"));
  });
  await tap(page, "Copy workout JSON");
  await expect(page.locator(".json")).toBeVisible();
  await look(page, "summary-refused");

  answer = null;
  await startWithExercise(page, "lateral raise", NAME);
  await checkButton(page, 1).click();
  await context.setOffline(true);
  await tap(page, "Finish");
  await expect(page.getByRole("heading", { name: "Saved offline." })).toBeVisible();
  await look(page, "summary-offline");
});

test("History, a past workout, editing it, and when they can't be loaded", async ({
  page,
  request,
  user,
}) => {
  const last = workout("2026-12-22T17:00:00Z", [
    [BENCH, [[62.5, 10], [65, 8]]], // biome-ignore format: one exercise a line
    [PUSH_UP, [[0, 13]]],
  ]);
  last.notes = "felt strong, left shoulder a bit tight on the last set";
  await seed(request, user, [workout("2026-12-18T17:00:00Z", [[BENCH, [[60, 10]]]]), last]);
  await put(request, user, `/workouts/${last.id}/share`, undefined);
  await page.goto("/#/history");
  await expect(page.locator(".history-row")).toHaveCount(2);
  await look(page, "history");

  await page.locator(".history-row").first().click();
  await expect(page.locator(".badge", { hasText: "Volume record" })).toBeVisible();
  await expect(page.locator(".badge", { hasText: "Shared" })).toBeVisible();
  await tap(page, "Delete");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await look(page, "history-detail");

  await tap(page, "Edit");
  await expect(page.getByRole("heading", { name: "Edit workout" })).toBeVisible();
  await page.getByRole("button", { name: "Add set" }).first().click(); // an unticked row
  await look(page, "history-edit");

  await page.route("**/api/workouts?*", (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto("/#/history");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await look(page, "history-failed");
});

test("a shared workout as a stranger sees it, from the link to a dead one", async ({
  browser,
  request,
  user,
}) => {
  const shared = workout("2026-12-22T17:00:00Z", [[BENCH, [[60, 10]]], [DEADLIFT, [[135, 5]]]]); // biome-ignore format: short
  await seed(request, user, [shared]);
  await put(request, user, `/workouts/${shared.id}/share`, undefined);
  const context = await browser.newContext({ colorScheme: "light", reducedMotion: "reduce" });
  const guest = await context.newPage();
  await signedOut(guest);
  await guest.goto(`/s/${shared.id}`);
  await expect(guest.locator(".volume")).toHaveText("1,275 lb"); // 60 × 10 + 135 × 5
  await look(guest, "share");
  await guest.goto(`/#/share/${newId()}`);
  await expect(guest.getByRole("alert")).toContainText("This link doesn't work.");
  await look(guest, "share-dead");
  await context.close();

  // The page the link opens first is only up until its script runs, so look at it without one.
  const still = await browser.newContext({ colorScheme: "light", javaScriptEnabled: false });
  const first = await still.newPage();
  await first.goto(`/s/${shared.id}`);
  for (const scheme of /** @type {const} */ (["light", "dark"])) {
    await first.emulateMedia({ colorScheme: scheme });
    await expect(first.locator("body")).toHaveCSS("background-color", rgb(THEMES[scheme].bg));
    await expect(first.getByRole("link")).toHaveCSS("color", rgb(THEMES[scheme].text));
  }
  await still.close();
});

test("Settings, with the export ready and a choice that couldn't be saved", async ({
  page,
  request,
  user,
}) => {
  await seed(request, user, [workout("2026-12-22T17:00:00Z", [[BENCH, [[60, 10]]]])]);
  await page.goto("/#/settings");
  await tap(page, "Export data");
  await expect(page.getByText("1 workout ready.")).toBeVisible();
  await fillStorage(page);
  await tap(page, "Kilograms");
  await expect(page.getByRole("alert").first()).toContainText("Couldn't save that.");
  await look(page, "settings");
});

test("a routine: new and empty, and with exercises", async ({ page, request, user }) => {
  await page.goto("/");
  await tap(page, "New routine");
  await expect(page.getByText("No exercises yet. Add one.")).toBeVisible();
  await look(page, "routine-new");
  await seedRoutine(request, user, "Push day", [BENCH, RAISE]);
  await page.goto("/#/");
  await page.reload();
  await page.getByRole("link", { name: "Edit Push day" }).click();
  await expect(page.locator(".card")).toHaveCount(2);
  await tap(page, "Delete routine");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await look(page, "routine");
});

test("Progress, and one exercise's", async ({ page, request, user }) => {
  await page.clock.setFixedTime(NOW);
  await seed(request, user, [
    workout("2026-11-10T17:00:00Z", [[BENCH, [[50, 10], [50, 9]]]]), // biome-ignore format: one workout a line
    workout("2026-12-02T17:00:00Z", [[BENCH, [[55, 10]]], [DEADLIFT, [[135, 5]]]]), // biome-ignore format: ″
    workout("2026-12-23T17:00:00Z", [[BENCH, [[60, 10], [60, 8]]], [RAISE, [[20, 12]]]]), // biome-ignore format: ″
  ]);
  await page.goto("/#/progress");
  await expect(page.locator(".muscle").first()).toBeVisible();
  await look(page, "progress");
  await page.goto(`/#/progress/${BENCH}`);
  await expect(page.locator(".chart circle.chart-bar")).toHaveCount(3);
  await look(page, "progress-exercise");
});

test("signing in, an app that can't start, and an update on offer", async ({ page }) => {
  // The banner needs a second release (offline.spec.js); how it looks doesn't.
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await page.locator(".update").evaluate((el) => el.removeAttribute("hidden"));
  await look(page, "update");

  await signedOut(page);
  await page.goto(
    "/?error=invalid_request&error_description=PreSignUp+failed+with+error+This+Tetsu+is+invite-only.+Ask+the+owner+to+add+your+email..",
  );
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  await expect(page.getByRole("alert")).toBeVisible();
  await look(page, "login");

  await page.route("**/data/exercises.json", (route) => route.fulfill({ status: 500 }));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
  await look(page, "cannot-start");
});

/** @param {string} [colour] "#rrggbb" @returns {string} the way a browser reports it */
const rgb = (colour = "") =>
  `rgb(${[1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16)).join(", ")})`;

test("the phone changes theme mid-workout: the app follows at once, and not a byte of the workout moves", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await startWithExercise(page, "lateral raise", NAME);
  await weightInput(page, 1).fill("102.5");
  await repsInput(page, 1).fill("13");
  await checkButton(page, 1).click();
  await tap(page, "Add set");
  await weightInput(page, 2).fill("4"); // half-typed
  const stored = () => page.evaluate(() => localStorage.getItem("tetsu.active.v1"));
  const before = await stored();
  expect(before).toContain("102.5");
  await page.evaluate(() => {
    document.body.dataset.samePage = "yes";
  });
  /** @returns {Promise<string[]>} the bar colours the browser is offered now */
  const barColours = () =>
    page.locator('meta[name="theme-color"]').evaluateAll((all) =>
      all
        .map((el) => /** @type {HTMLMetaElement} */ (el))
        .filter((el) => matchMedia(el.media).matches)
        .map((el) => el.content),
    );

  for (const scheme of /** @type {const} */ (["dark", "light", "dark"])) {
    await page.emulateMedia({ colorScheme: scheme });
    const { bg, ok, surface } = THEMES[scheme];
    await expect(page.locator("body")).toHaveCSS("background-color", rgb(bg));
    await expect(page.locator(".card")).toHaveCSS("background-color", rgb(surface));
    await expect(checkButton(page, 1)).toHaveCSS("background-color", rgb(ok));
    expect(await barColours()).toEqual([bg]);
    expect(await textProblems(page, scheme)).toEqual([]);

    await expect(page.locator("body")).toHaveAttribute("data-same-page", "yes");
    await expect(weightInput(page, 2)).toBeFocused();
    await expect(weightInput(page, 2)).toHaveValue("4");
    await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
    expect(await stored()).toBe(before);
  }
});
