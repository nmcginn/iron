// The How to button (M20): an exercise's steps, in the picker and on the workout card.

import { readFileSync } from "node:fs";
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
const PUSH_UP = "Push-Up";
const CUSTOM = "Titan Belt Squat";
const FAILED = "Couldn't load the steps. Check your connection, then try again.";

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").Locator} Locator */

/** @type {Record<string, string[]>} */
const INSTRUCTIONS = JSON.parse(readFileSync("web/data/instructions.json", "utf8"));
const STEPS = INSTRUCTIONS["0178"] ?? [];
const PUSH_UP_STEPS = INSTRUCTIONS["0662"] ?? [];

/** @param {Page | Locator} within @param {string} name */
const howTo = (within, name) => within.getByRole("button", { name: `How to do ${name}` });
/** @param {Page} page @param {string} name */
const card = (page, name) =>
  page.locator(".card", { has: page.getByRole("heading", { name, exact: true }) });
/** @param {Page} page */
const search = (page) => page.getByRole("searchbox", { name: "Search exercises" });
/** @param {Page} page */
const activeWorkout = (page) => page.evaluate(() => localStorage.getItem("tetsu.active.v1"));

/** Every request for the steps, in order. @param {Page} page */
function stepsRequests(page) {
  /** @type {string[]} */
  const urls = [];
  page.on("request", (r) => {
    if (r.url().includes("instructions.json")) urls.push(r.url());
  });
  return urls;
}

/** Keeps the steps from arriving until the returned function is called. @param {Page} page */
async function holdSteps(page) {
  let letIn = () => {};
  const arrival = new Promise((/** @type {(value?: undefined) => void} */ resolve) => {
    letIn = resolve;
  });
  await page.route("**/instructions.json", async (route) => {
    await arrival;
    await route.continue();
  });
  return () => letIn();
}

/** @param {Page} page */
async function openPicker(page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
}

/** From the workout screen. @param {Page} page @param {string} name */
async function addAnother(page, name) {
  await page.getByRole("link", { name: "Add exercise" }).click();
  await search(page).fill(name);
  // Until the search has run, the first match is a longer name in the A–Z list.
  await expect(page.locator(".result-name").first()).toHaveText(name);
  await page.locator(".result").first().click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

/** @param {Page} page */
const tooSmall = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main button, main a, main input")]
      .map((el) => ({ text: el.textContent || el.tagName, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.width < 44 || box.height < 44))
      .map(({ text }) => text),
  );

test("the picker shows an exercise's steps without adding it, and picking is still one tap", async ({
  page,
}, info) => {
  const requests = stepsRequests(page);
  await openPicker(page);
  await search(page).fill("cable lateral raise");
  await expect(page.locator(".result-name").first()).toHaveText(NAME);
  await page.waitForLoadState("networkidle");
  expect(requests, "nothing asks for the steps before a tap").toEqual([]);
  const before = await activeWorkout(page);

  await howTo(page, NAME).click();
  await expect(page.locator(".how-to li")).toHaveText(STEPS);
  await expect(howTo(page, NAME)).toHaveAttribute("aria-expanded", "true");
  expect(requests).toHaveLength(1);
  expect(await activeWorkout(page)).toBe(before);
  await expect(page).toHaveURL(/#\/workout\/add$/);
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/how-to-picker-${info.project.name}.png` });

  // A second tap closes them, and a third needs no second download.
  await howTo(page, NAME).click();
  await expect(page.locator(".how-to li").first()).toBeHidden();
  await howTo(page, NAME).click();
  await expect(page.locator(".how-to li").first()).toBeVisible();
  expect(requests).toHaveLength(1);

  await page.locator(".result", { hasText: NAME }).first().click();
  await expect(page.getByRole("heading", { name: NAME, exact: true })).toBeVisible();
});

test("the workout card shows the steps, and typing and ✓ still work with them open", async ({
  page,
}, info) => {
  const requests = stepsRequests(page);
  await startWithExercise(page, "lateral raise", NAME);
  await page.waitForLoadState("networkidle");
  expect(requests).toEqual([]);
  await howTo(page, NAME).click();
  await expect(card(page, NAME).locator(".how-to li")).toHaveText(STEPS);

  await weightInput(page, 1).fill("42.5");
  await repsInput(page, 1).fill("13");
  await checkButton(page, 1).click();
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(card(page, NAME).locator(".how-to li").first()).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({
    path: `test-results/how-to-card-${info.project.name}.png`,
    fullPage: true,
  });

  await page.reload();
  await expect(weightInput(page, 1)).toHaveValue("42.5");
  await expect(repsInput(page, 1)).toHaveValue("13");
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
});

test("steps arriving never disturb a number being typed", async ({ page }, info) => {
  const letIn = await holdSteps(page);
  await startWithExercise(page, "lateral raise", NAME);
  await howTo(page, NAME).click();
  await expect(page.getByText("Loading steps…")).toBeVisible();
  await page.screenshot({ path: `test-results/how-to-loading-${info.project.name}.png` });
  await weightInput(page, 1).click();
  await page.keyboard.type("10");
  letIn();
  await expect(card(page, NAME).locator(".how-to li")).toHaveText(STEPS);
  await expect(weightInput(page, 1)).toBeFocused();
  await page.keyboard.type("2.5");
  await expect(weightInput(page, 1)).toHaveValue("102.5");
  expect(await activeWorkout(page)).toContain('"weight_lb":102.5');
});

test("an open panel stays with its exercise when the cards are rebuilt, even mid-load", async ({
  page,
}) => {
  const letIn = await holdSteps(page);
  await startWithExercise(page, "lateral raise", NAME);
  await addAnother(page, PUSH_UP);
  await howTo(page, PUSH_UP).click();
  await expect(card(page, PUSH_UP).getByText("Loading steps…")).toBeVisible();

  // Both of these rebuild every card while the steps are still on their way.
  await card(page, PUSH_UP).getByRole("button", { name: "Add set" }).click();
  await page.getByRole("button", { name: `Move ${PUSH_UP} up` }).click();
  await expect(page.locator(".card h2")).toHaveText([PUSH_UP, NAME]);
  await expect(card(page, PUSH_UP).getByText("Loading steps…")).toBeVisible();
  letIn();
  await expect(card(page, PUSH_UP).locator(".how-to li")).toHaveText(PUSH_UP_STEPS);

  await page.getByRole("button", { name: `Move ${PUSH_UP} down` }).click();
  await expect(page.locator(".card h2")).toHaveText([NAME, PUSH_UP]);
  await expect(card(page, PUSH_UP).locator(".how-to li")).toHaveText(PUSH_UP_STEPS);
  await expect(howTo(page, PUSH_UP)).toHaveAttribute("aria-expanded", "true");
  await expect(card(page, NAME).locator(".how-to")).toBeHidden();

  // Closed stays closed too.
  await howTo(page, PUSH_UP).click();
  await card(page, PUSH_UP).getByRole("button", { name: "Add set" }).click();
  await expect(card(page, PUSH_UP).locator(".set")).toHaveCount(3);
  await expect(card(page, PUSH_UP).locator(".how-to")).toBeHidden();
});

test("two quick taps make one request, and leaving before it lands breaks nothing", async ({
  page,
}) => {
  const requests = stepsRequests(page);
  const letIn = await holdSteps(page);
  await openPicker(page);
  await search(page).fill("cable lateral raise");
  await expect(page.locator(".result-name").first()).toHaveText(NAME);
  await howTo(page, NAME).dblclick();
  await expect(page.locator(".how-to").first()).toBeHidden();
  await howTo(page, NAME).click();
  await page.locator(".result", { hasText: NAME }).first().click();
  await howTo(page, NAME).click(); // the card's own, while the picker's is still on its way
  letIn();
  await expect(card(page, NAME).locator(".how-to li")).toHaveText(STEPS);
  expect(requests).toHaveLength(1);
});

test("steps that won't load say so, and Try again gets them", async ({ page }, info) => {
  await startWithExercise(page, "lateral raise", NAME);
  await page.route("**/instructions.json", (route) => route.abort());
  await howTo(page, NAME).click();
  await expect(page.getByText(FAILED)).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/how-to-failed-${info.project.name}.png` });

  // Still no luck, this time from a server having a bad day.
  await page.unroute("**/instructions.json");
  await page.route("**/instructions.json", (route) => route.fulfill({ status: 500 }));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(FAILED)).toBeVisible();
  await expect(howTo(page, NAME)).toBeFocused(); // Try again was replaced; the keyboard has a place

  await page.unroute("**/instructions.json");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(card(page, NAME).locator(".how-to li")).toHaveText(STEPS);
  await expect(page.getByText(FAILED)).toBeHidden();
});

test("your own exercises and deleted ones have no How to button, in a past workout too", async ({
  page,
  request,
  user,
}) => {
  const headers = { Authorization: `Bearer ${user}` };
  /** Ids no other test uses. */
  const newId = () => `0193d2c4-7a10-7${crypto.randomUUID().slice(15)}`;
  const [workoutId, customId, deletedId] = [newId(), `c_${newId()}`, `c_${newId()}`];
  const custom = { id: customId, name: CUSTOM, equipment: "cable" };
  const put = await request.put(`/api/exercises/custom/${customId}`, {
    headers,
    data: { ...custom, primary: ["quads"], secondary: [] },
  });
  expect(put.ok(), await put.text()).toBe(true);
  const saved = await request.put(`/api/workouts/${workoutId}`, {
    headers,
    data: {
      id: workoutId,
      started_at: "2026-12-18T17:00:00Z",
      ended_at: "2026-12-18T17:45:00Z",
      notes: "",
      exercises: ["0178", customId, deletedId].map((exercise_id) => ({
        exercise_id,
        sets: [{ weight_lb: 100, reps: 10 }],
      })),
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);

  await page.goto(`/#/history/${workoutId}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.locator(".card h2")).toHaveText([NAME, CUSTOM, "Deleted exercise"]);
  await expect(page.getByRole("button", { name: /^How to do / })).toHaveCount(1);
  await howTo(card(page, NAME), NAME).click();
  await expect(card(page, NAME).locator(".how-to li")).toHaveText(STEPS);

  await page.getByRole("link", { name: "Add exercise" }).click();
  await search(page).fill(CUSTOM);
  await expect(page.getByRole("button", { name: `Edit ${CUSTOM}` })).toBeVisible();
  await expect(page.getByRole("button", { name: /^How to do / })).toHaveCount(0);
});

test("an open panel in the picker survives a redraw, and only the copy tapped is open", async ({
  page,
}) => {
  await startWithExercise(page, "lateral raise", NAME);
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  await openPicker(page);
  await page.getByRole("button", { name: "Cable", exact: true }).click();
  await expect(howTo(page, NAME)).toHaveCount(2); // under Recent, and in the list below

  await howTo(page, NAME).first().click();
  await expect(page.locator(".how-to:visible li")).toHaveText(STEPS);
  await page.getByRole("button", { name: /^Show \d+ more$/ }).click();
  await expect(page.locator(".result").nth(70)).toBeVisible();
  await expect(page.locator(".how-to:visible li")).toHaveText(STEPS);
  await expect(howTo(page, NAME).first()).toHaveAttribute("aria-expanded", "true");
  await expect(howTo(page, NAME).last()).toHaveAttribute("aria-expanded", "false");
});

test("an exercise the file has no steps for says so instead of opening on nothing", async ({
  page,
}) => {
  await page.route("**/instructions.json", (route) => route.fulfill({ json: {} }));
  await startWithExercise(page, "lateral raise", NAME);
  await howTo(page, NAME).click();
  await expect(page.getByText("There are no steps for this exercise.")).toBeVisible();
});

test("at 320 px both panels fit, with every control big enough to hit", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openPicker(page);
  // The longest name in the catalog.
  const long = "Dumbbell Seated One Arm Bicep Curl on Exercise Ball with Leg Raised";
  await search(page).fill(long);
  await howTo(page, long).click();
  await expect(page.locator(".how-to li").first()).toBeVisible();
  await noHorizontalScroll(page);
  expect(await tooSmall(page)).toEqual([]);
  await page.screenshot({ path: `test-results/how-to-320-picker-${info.project.name}.png` });

  await page.locator(".result").click();
  await addAnother(page, PUSH_UP);
  await howTo(page, long).click();
  await howTo(page, PUSH_UP).click();
  await expect(card(page, PUSH_UP).locator(".how-to li")).toHaveText(PUSH_UP_STEPS);
  await noHorizontalScroll(page);
  // The number fields have been too narrow at this width since M5; How to doesn't touch them.
  const small = (await tooSmall(page)).filter((text) => text !== "INPUT");
  expect(small).toEqual([]);
  await page.screenshot({
    path: `test-results/how-to-320-card-${info.project.name}.png`,
    fullPage: true,
  });
});
