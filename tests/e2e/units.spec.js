// Weights in kilograms (M21): what is shown and typed, and that pounds are what is kept.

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
const BENCH = "Dumbbell Bench Press";
const BENCH_ID = "0289";

/** @typedef {import("@playwright/test").Page} Page */

/** @param {Page} page @param {"Pounds" | "Kilograms"} name */
async function choose(page, name) {
  await page.goto("/#/settings");
  const chip = page.getByRole("button", { name, exact: true });
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
}

/** @param {Page} page @param {string} name */
const stored = (page, name) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), `tetsu.${name}.v1`);

/** Pictures of the screen as it is and at 320 px, neither of which may scroll sideways.
 * @param {Page} page @param {string} name @param {import("@playwright/test").TestInfo} info */
async function shoot(page, name, info) {
  const size = page.viewportSize() ?? { width: 380, height: 800 };
  for (const [width, label] of /** @type {const} */ ([
    [320, "320-"],
    [size.width, ""],
  ])) {
    await page.setViewportSize({ width, height: size.height });
    await noHorizontalScroll(page);
    const path = `test-results/${name}-kg-${label}${info.project.name}.png`;
    await page.screenshot({ path, fullPage: true });
  }
}

/** Finishes or saves, and returns the sets of the first exercise as the server received them.
 * @param {Page} page @param {"Finish" | "Save"} button */
async function sentSets(page, button) {
  const request = page.waitForRequest((r) => r.method() === "PUT" && /workouts/.test(r.url()));
  await page.getByRole("button", { name: button, exact: true }).click();
  return (await request).postDataJSON().exercises[0].sets;
}

/** One finished workout, already on the server.
 * @param {import("@playwright/test").APIRequestContext} request @param {string} user
 * @param {number[]} weightsLb sets of 5 */
async function seed(request, user, weightsLb) {
  const id = `0193d2c4-7a10-7${crypto.randomUUID().slice(15)}`;
  const res = await request.put(`/api/workouts/${id}`, {
    headers: { Authorization: `Bearer ${user}` },
    data: {
      id,
      started_at: "2026-12-18T17:00:00Z",
      ended_at: "2026-12-18T17:45:00Z",
      notes: "",
      exercises: [
        { exercise_id: BENCH_ID, sets: weightsLb.map((weight_lb) => ({ weight_lb, reps: 5 })) },
      ],
    },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return id;
}

/**
 * Every number box at its longest, and what is wrong with it. The text is measured apart from the
 * input, which would just clip it.
 * @param {Page} page
 */
const numberProblems = (page) =>
  page.evaluate(() => {
    /** @type {string[]} */
    const problems = [];
    for (const input of document.querySelectorAll("input")) {
      const style = getComputedStyle(input);
      const text = document.createElement("span");
      text.textContent = input.value;
      text.style.position = "absolute";
      // One by one: `style.font` is empty when the digits are tabular.
      text.style.fontFamily = style.fontFamily;
      text.style.fontSize = style.fontSize;
      text.style.fontVariantNumeric = style.fontVariantNumeric;
      document.body.append(text);
      const needs = text.getBoundingClientRect().width;
      text.remove();
      const room =
        input.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight);
      const label = `${input.getAttribute("aria-label")} "${input.value}"`;
      if (needs > room) problems.push(`${label} needs ${needs} px and has ${room}`);
      if (Number.parseFloat(style.fontSize) < 20) problems.push(`${label} is under 20 px`);
    }
    for (const button of document.querySelectorAll(".step, .check")) {
      const { width, height } = button.getBoundingClientRect();
      if (width < 44 || height < 48) problems.push(`${button.className}: ${width}×${height}`);
    }
    return problems;
  });

/** Where every control on the screen is. @param {Page} page */
const places = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".step, .num, .unit, .check, .btn")].map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y, width, height];
    }),
  );

for (const [unit, name] of /** @type {const} */ ([
  ["pounds", "Pounds"],
  ["kilograms", "Kilograms"],
])) {
  test(`the longest numbers in ${unit} are readable at every width, and ticking moves nothing`, async ({
    page,
  }, info) => {
    if (name === "Kilograms") await choose(page, name);
    await startWithExercise(page, "lateral raise", NAME);
    const longest = unit === "pounds" ? ["102.5", "1000", "42.5"] : ["102.5", "453.5", "453.6"];
    for (const [i, value] of longest.entries()) {
      if (i > 0) await page.getByRole("button", { name: "Add set" }).click();
      await weightInput(page, i + 1, unit).fill(value);
      await repsInput(page, i + 1).fill("100");
    }
    await page.getByRole("textbox", { name: "Notes" }).focus();
    for (const [i, value] of longest.entries()) {
      await expect(weightInput(page, i + 1, unit)).toHaveValue(value);
    }
    // 520 is where the wide layout starts, and so where its boxes are narrowest.
    for (const width of [320, 360, 380, 519, 520, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await numberProblems(page), `at ${width} px`).toEqual([]);
      await noHorizontalScroll(page);
      const before = await places(page);
      await checkButton(page, 1).click();
      await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
      expect(await places(page), `at ${width} px`).toEqual(before);
      await page.locator(".card").screenshot({
        path: `test-results/longest-${unit}-${width}-${info.project.name}.png`,
      });
      await checkButton(page, 1).click();
    }
  });
}

test("in kilograms, a set typed at 100 kg is sent as 220.5 lb and shown as 100 kg everywhere", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await choose(page, "Kilograms");
  await shoot(page, "settings", info);
  await startWithExercise(page, "dumbbell bench press", BENCH);
  await weightInput(page, 1, "kilograms").fill("100");
  await checkButton(page, 1).click();
  expect(await sentSets(page, "Finish")).toEqual([{ weight_lb: 220.5, reps: 10 }]);
  await expect(page.locator(".volume")).toHaveText("1,000 kg");
  await page.getByRole("link", { name: "Done" }).click();

  // Next time: pre-filled with 100 kg, one step up. Worked by hand in summary-view.test.js.
  await startWithExercise(page, "dumbbell bench press", BENCH);
  await expect(weightInput(page, 1, "kilograms")).toHaveValue("100");
  await page.getByRole("button", { name: "Increase weight, set 1" }).click();
  await expect(weightInput(page, 1, "kilograms")).toHaveValue("102.5");
  await checkButton(page, 1).click();
  await shoot(page, "workout", info);
  expect(await sentSets(page, "Finish")).toEqual([{ weight_lb: 226, reps: 10 }]);
  await expect(page.locator(".volume")).toHaveText("1,025 kg");
  await expect(page.locator(".comparison")).toHaveText("Previous best 1,000 kg");
  await expect(page.locator(".fun")).toHaveText("That's about 2 polar bears.");
  const main = page.locator("main");
  await expect(main).toContainText("Heaviest 102.5 kg (prev 100 kg)");
  await expect(main).toContainText("Est. 1RM 136.7 kg (prev 133.4 kg)");
  await expect(main).toContainText("Volume 1,025 kg (prev 1,000 kg)");
  await expect(main).toContainText("Top set 102.5 kg × 10");
  await expect(main).not.toContainText("lb");
  await shoot(page, "summary", info);
  const id = page.url().split("/").at(-1);

  await page.getByRole("link", { name: "Done" }).click();
  await expect(page.locator(".history-volume")).toHaveText(["1,025 kg", "1,000 kg"]);
  await shoot(page, "home", info);
  await page.goto("/#/history");
  await expect(page.locator(".history-volume")).toHaveText(["1,025 kg", "1,000 kg"]);
  await page.goto(`/#/history/${id}`);
  await expect(page.locator(".volume")).toHaveText("1,025 kg");
  await expect(page.locator(".detail-sets li")).toHaveText(["102.5 kg × 10"]);
  await expect(page.locator(".badge").nth(1)).toHaveText("Heaviest 102.5 kg (prev 100 kg)");
  await expect(main).not.toContainText("lb");
  await shoot(page, "history-detail", info);

  // Back in pounds, the same workout is what was stored.
  await choose(page, "Pounds");
  await page.goto(`/#/history/${id}`);
  await expect(page.locator(".volume")).toHaveText("2,260 lb");
  await expect(page.locator(".detail-sets li")).toHaveText(["226 lb × 10"]);
});

test("looking at a weight in kilograms never changes its pounds, while logging or editing", async ({
  page,
  request,
  user,
}) => {
  // None of these is a whole number of tenths of a kilogram, and 0.1 lb reads as 0 kg.
  const pounds = [225, 102.3, 0.1, 1000];
  const same = pounds.map((weight_lb) => ({ weight_lb, reps: 5 }));
  const id = await seed(request, user, pounds);
  await choose(page, "Kilograms");
  /** Into and out of every field, and tick what isn't ticked. */
  const lookAtAll = async () => {
    for (const [i, kg] of ["102.1", "46.4", "0", "453.6"].entries()) {
      const input = weightInput(page, i + 1, "kilograms");
      await input.click();
      await expect(input).toHaveValue(kg);
      await repsInput(page, i + 1).click();
      await page.keyboard.press("Tab");
      await expect(input).toHaveValue(kg);
      const check = checkButton(page, i + 1);
      if ((await check.getAttribute("aria-pressed")) === "false") await check.click();
    }
  };
  await startWithExercise(page, "dumbbell bench press", BENCH);
  await lookAtAll();
  await page.reload();
  await expect(weightInput(page, 1, "kilograms")).toHaveValue("102.1");
  expect(await sentSets(page, "Finish")).toEqual(same);

  await page.goto(`/#/history/${id}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await lookAtAll();
  // One field typed in: only it changes. Repeating the number shown counts as typing.
  await weightInput(page, 2, "kilograms").fill("50,5");
  expect(await sentSets(page, "Save")).toEqual([
    same[0],
    { weight_lb: 111.3, reps: 5 },
    same[2],
    same[3],
  ]);
});

test("changing the unit mid-workout keeps every row and ✓, there and back", async ({ page }) => {
  await startWithExercise(page, "lateral raise", NAME);
  await page.getByRole("button", { name: "Add set" }).click();
  await page.getByRole("button", { name: "Add set" }).click();
  await weightInput(page, 1).fill("102.3");
  await checkButton(page, 1).click();
  await weightInput(page, 2).fill("225");
  await repsInput(page, 3).fill("13");
  const before = await stored(page, "active");
  expect(before.exercises[0].sets.map((/** @type {any} */ s) => s.weight_lb)).toEqual([
    102.3, 225, 225,
  ]);

  await choose(page, "Kilograms");
  await page.goto("/#/workout");
  await expect(weightInput(page, 1, "kilograms")).toHaveValue("46.4");
  await expect(weightInput(page, 2, "kilograms")).toHaveValue("102.1");
  await expect(repsInput(page, 3)).toHaveValue("13");
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(checkButton(page, 2)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".unit")).toHaveText(["kg", "reps", "kg", "reps", "kg", "reps"]);
  expect(await stored(page, "active")).toEqual(before);

  await choose(page, "Pounds");
  await page.goto("/#/workout");
  await expect(weightInput(page, 1)).toHaveValue("102.3");
  await expect(weightInput(page, 2)).toHaveValue("225");
  expect(await stored(page, "active")).toEqual(before);
});

test("steps are 0.5 kg for cable and 2.5 kg for the rest, and later rows follow", async ({
  page,
}) => {
  await choose(page, "Kilograms");
  await startWithExercise(page, "lateral raise", NAME);
  await page.getByRole("button", { name: "Add set" }).click();
  const up = page.getByRole("button", { name: "Increase weight, set 1" });
  await up.click();
  await up.click();
  await up.click();
  await expect(weightInput(page, 1, "kilograms")).toHaveValue("1.5");
  await expect(weightInput(page, 2, "kilograms")).toHaveValue("1.5");
  await page.getByRole("button", { name: "Decrease weight, set 1" }).click();
  await expect(weightInput(page, 2, "kilograms")).toHaveValue("1");
  // Too much is held to 1,000 lb, and the field says so once it is left.
  await weightInput(page, 1, "kilograms").fill("1000");
  await repsInput(page, 1).click();
  await expect(weightInput(page, 1, "kilograms")).toHaveValue("453.6");
  expect((await stored(page, "active")).exercises[0].sets[0].weight_lb).toBe(1000);
  await page.reload();
  await expect(weightInput(page, 1, "kilograms")).toHaveValue("453.6");
});

test("a workout finished offline in kilograms waits in pounds, and shows kilograms once saved", async ({
  page,
}) => {
  await choose(page, "Kilograms");
  await startWithExercise(page, "lateral raise", NAME);
  await weightInput(page, 1, "kilograms").fill("46.5");
  await checkButton(page, 1).click();
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Saved offline.")).toBeVisible();
  const [waiting] = await stored(page, "pending");
  expect(waiting.workout.exercises[0].sets).toEqual([{ weight_lb: 102.5, reps: 10 }]);
  await page.context().setOffline(false);
  await expect(page.locator(".volume")).toHaveText("465 kg"); // 1,025 lb is 464.9
});

test("a summary seen in pounds comes back in kilograms after the unit changes", async ({
  page,
}) => {
  await startWithExercise(page, "lateral raise", NAME);
  await weightInput(page, 1).fill("20");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.locator(".volume")).toHaveText("200 lb");
  const summary = page.url();
  await choose(page, "Kilograms");
  await page.reload(); // so nothing is left but the cached text
  await page.goto(summary);
  await expect(page.locator(".volume")).toHaveText("91 kg");
  await expect(page.locator("main")).toContainText("Top set 9.1 kg × 10");
  await expect(page.locator("main")).not.toContainText("lb");
});

test("a shared workout is shown in the visitor's own unit, which it never changes", async ({
  page,
  browser,
  request,
  user,
}, info) => {
  const id = await seed(request, user, [220.5]);
  const share = await request.put(`/api/workouts/${id}/share`, {
    headers: { Authorization: `Bearer ${user}` },
  });
  expect(share.status()).toBe(204);

  // Someone who uses Tetsu in kilograms, whatever the owner uses.
  await choose(page, "Kilograms");
  const storage = () =>
    page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  const before = await storage();
  await page.goto(`/?from=chat#/share/${id}`);
  await expect(page.locator(".volume")).toHaveText("500 kg");
  await expect(page.locator("main")).toContainText("Top set 100 kg × 5");
  await expect(page.locator("main")).not.toContainText("lb");
  expect(await storage()).toBe(before);
  await shoot(page, "share", info);

  // Someone who has never opened it sees pounds, and nothing is left on their phone.
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(`/#/share/${id}`);
  await expect(stranger.locator(".volume")).toHaveText("1,102.5 lb");
  expect(await stranger.evaluate(() => localStorage.length)).toBe(0);
  await stranger.context().close();
});
