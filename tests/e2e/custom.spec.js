// Exercises people make themselves (M15).

import {
  checkButton,
  expect,
  noHorizontalScroll,
  startWithExercise,
  test,
  weightInput,
} from "./fixtures.js";

const NAME = "Titan Belt Squat";

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} Request */

/** Ids no other test uses. */
const newWorkoutId = () => `0193d2c4-7a10-7${crypto.randomUUID().slice(15)}`;
const newExerciseId = () => `c_${newWorkoutId()}`;

/** A cable exercise for the quads that also works the glutes.
 * @param {string} id @param {string} name */
const squat = (id, name) => ({
  id,
  name,
  equipment: "cable",
  primary: ["quads"],
  secondary: ["glutes"],
});

/** @param {Request} request @param {string} user @param {ReturnType<typeof squat>} data */
async function seedExercise(request, user, data) {
  const headers = { Authorization: `Bearer ${user}` };
  const res = await request.put(`/api/exercises/custom/${data.id}`, { headers, data });
  expect(res.ok(), await res.text()).toBe(true);
}

/** @param {Request} request @param {string} user @param {string} id @param {string} exerciseId */
async function seedWorkout(request, user, id, exerciseId) {
  const headers = { Authorization: `Bearer ${user}` };
  const data = {
    id,
    started_at: "2026-12-18T17:00:00Z",
    ended_at: "2026-12-18T17:45:00Z",
    notes: "",
    exercises: [{ exercise_id: exerciseId, sets: [{ weight_lb: 100, reps: 10 }] }],
  };
  const res = await request.put(`/api/workouts/${id}`, { headers, data });
  expect(res.ok(), await res.text()).toBe(true);
}

/** @param {Request} request @param {string} user @returns {Promise<{id: string, name: string}[]>} */
async function onServer(request, user) {
  const headers = { Authorization: `Bearer ${user}` };
  return (await (await request.get("/api/exercises/custom", { headers })).json()).items;
}

/** @param {Page} page */
const search = (page) => page.getByRole("searchbox", { name: "Search exercises" });
/** @param {Page} page @param {string} label */
const muscle = (page, label) =>
  page.getByRole("group", { name: "Muscles" }).getByRole("button", { name: label, exact: true });
/** @param {Page} page */
const saveButton = (page) => page.getByRole("button", { name: "Save", exact: true });

/** From an open picker: make an exercise for the quads and come back to the results.
 * @param {Page} page @param {string} name */
async function make(page, name) {
  await page.getByRole("button", { name: "New exercise" }).click();
  await page.getByLabel("Name").fill(name);
  await muscle(page, "Quads").click();
  await saveButton(page).click();
  await expect(page.locator(".result", { hasText: name })).toBeVisible();
}

/** @param {Page} page */
async function openPicker(page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Start workout" }).click();
}

/** Keeps the exercise list from arriving until the returned function is called.
 * @param {Page} page @returns {Promise<() => void>} */
async function holdList(page) {
  let letIn = () => {};
  const arrival = new Promise((/** @type {(value?: undefined) => void} */ resolve) => {
    letIn = resolve;
  });
  await page.route("**/api/exercises/custom", async (route) => {
    await arrival;
    await route.continue();
  });
  return () => letIn();
}

/** @param {Page} page */
const tooSmall = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main button, main a, main input")]
      .map((el) => ({ text: el.textContent || el.tagName, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.width < 44 || box.height < 44))
      .map(({ text }) => text),
  );

test("a made-up exercise is found, lights its muscles, is logged, and shows to a visitor of the shared link", async ({
  page,
  browser,
  request,
  user,
}, info) => {
  await seedExercise(request, user, squat(newExerciseId(), "Secret Zebra Curl"));
  await openPicker(page);
  await search(page).fill("titan belt squat");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await page.screenshot({ path: `test-results/custom-no-results-${info.project.name}.png` });
  await page.getByRole("button", { name: "New exercise" }).click();

  // What was searched for is already the name, and cable is already chosen.
  await expect(page.getByLabel("Name")).toHaveValue("titan belt squat");
  await expect(page.getByRole("button", { name: "Cable", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByLabel("Name").fill(NAME);
  // On the body itself: once for main, twice for also worked.
  await page.locator(".bodymap-front [data-region=quads]").first().click();
  const glute = page.locator(".bodymap-back [data-region=glutes]").first();
  await glute.click();
  await glute.click();
  await expect(page.getByText("Main: Quads. Also: Glutes.")).toBeVisible();
  await expect(muscle(page, "Quads")).toHaveAttribute("aria-pressed", "true");
  await expect(muscle(page, "Glutes")).toHaveAttribute("aria-pressed", "mixed");
  await noHorizontalScroll(page);
  await page.screenshot({
    path: `test-results/custom-form-${info.project.name}.png`,
    fullPage: true,
  });
  await saveButton(page).click();

  await expect(search(page)).toHaveValue(NAME);
  await expect(page.locator(".result")).toHaveCount(1);
  await expect(page.locator(".result .dim")).toHaveText("cable · Quads");
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `test-results/custom-found-${info.project.name}.png` });
  await page.locator(".result", { hasText: NAME }).click();
  await expect(page.getByRole("heading", { name: NAME, exact: true })).toBeVisible();
  await expect(page.locator("[data-region=quads].is-primary").first()).toBeVisible();
  await expect(page.locator(".map-caption")).toHaveText("Working: Quads. Also: Glutes.");

  // A cable exercise steps by 1 lb, like any other.
  await weightInput(page, 1).fill("100");
  await page.getByRole("button", { name: "Increase weight, set 1" }).click();
  await expect(weightInput(page, 1)).toHaveValue("101");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  await expect(page.locator(".stat-row", { hasText: NAME })).toHaveCount(2); // first time, exercises
  await expect(page.locator("[data-region=quads].is-primary").first()).toBeVisible();
  await page.screenshot({
    path: `test-results/custom-summary-${info.project.name}.png`,
    fullPage: true,
  });

  await page.getByRole("button", { name: "Share", exact: true }).click();
  const link = (await page.locator(".share-link").textContent()) ?? "";
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const guest = await context.newPage();
  // Signed out: no tokens, and sign-in switched on.
  await guest.route("**/config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export default { apiBase: "/api", auth: { mode: "cognito", domain: "auth.test.example.com", clientId: "c", redirectUri: "http://127.0.0.1:4173/" } };`,
    }),
  );
  const reply = guest.waitForResponse("**/api/shared/*");
  await guest.goto(link);
  await expect(guest.locator(".stat-row", { hasText: NAME })).toHaveCount(2);
  await expect(guest.locator("[data-region=quads].is-primary").first()).toBeVisible();
  const shared = await (await reply).json();
  expect(shared.custom_exercises.map((/** @type {{name: string}} */ e) => e.name)).toEqual([NAME]);
  // Someone else's exercise never joins the visitor's own.
  expect(await guest.evaluate(() => JSON.stringify({ ...localStorage }))).toBe("{}");
  await guest.screenshot({
    path: `test-results/custom-visitor-${info.project.name}.png`,
    fullPage: true,
  });
  await context.close();
  expect(await (await request.get(link)).text()).toContain('content="Quads: 1,010 lb"');
});

test("made offline, an exercise is logged, survives a reload, and is saved when the network returns", async ({
  page,
  request,
  user,
}) => {
  await openPicker(page);
  await page.route("**/api/**", (route) => route.abort());
  await make(page, NAME);
  await page.locator(".result", { hasText: NAME }).click();
  await weightInput(page, 1).fill("90");
  await checkButton(page, 1).click();

  await page.reload();
  await expect(page.getByRole("heading", { name: NAME, exact: true })).toBeVisible();
  await expect(weightInput(page, 1)).toHaveValue("90");
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-region=quads].is-primary").first()).toBeVisible();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { name: "Saved offline." })).toBeVisible();
  expect(await onServer(request, user)).toEqual([]);

  await page.unroute("**/api/**");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  await expect(page.locator(".stat-row", { hasText: NAME }).first()).toBeVisible();
  await expect.poll(async () => (await onServer(request, user)).map((e) => e.name)).toEqual([NAME]);
});

test("the form says what is missing, and Back changes nothing", async ({ page, request, user }) => {
  await openPicker(page);
  await page.getByRole("button", { name: "New exercise" }).click();
  await saveButton(page).click();
  await expect(page.getByRole("alert")).toHaveText("Give the exercise a name.");
  await page.getByLabel("Name").fill(NAME);
  await saveButton(page).click();
  await expect(page.getByRole("alert")).toContainText("Pick at least one main muscle");
  await expect(page.getByRole("alert")).toBeInViewport();
  await page.getByRole("link", { name: "Back" }).click();
  await search(page).fill(NAME);
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  expect(await onServer(request, user)).toEqual([]);
});

test("an exercise can be renamed and re-aimed, and the workout using it follows", async ({
  page,
  request,
  user,
}, info) => {
  await openPicker(page);
  await make(page, "Titn Belt Squat");
  await page.locator(".result").click();
  await page.getByRole("link", { name: "Add exercise" }).click();
  await search(page).fill("titn");
  await page.getByRole("button", { name: "Edit Titn Belt Squat" }).click();
  await expect(page.getByRole("heading", { name: "Edit exercise" })).toBeVisible();
  await page.getByLabel("Name").fill(NAME);
  await muscle(page, "Quads").click(); // main to also
  await muscle(page, "Glutes").click();
  await page.screenshot({
    path: `test-results/custom-edit-${info.project.name}.png`,
    fullPage: true,
  });
  await saveButton(page).click();
  await expect(page.locator(".result")).toHaveCount(1);
  await expect(page.locator(".result .result-name")).toHaveText(NAME);
  // The phone's own Back goes to the picker's earlier self, never to a used form.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Add exercise" })).toBeVisible();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: NAME, exact: true })).toBeVisible();
  await expect(page.locator(".map-caption")).toHaveText("Working: Glutes. Also: Quads.");
  await expect.poll(async () => (await onServer(request, user)).map((e) => e.name)).toEqual([NAME]);
});

test("deleting asks first; past workouts keep their sets and say Deleted exercise", async ({
  page,
  request,
  user,
}, info) => {
  const id = newExerciseId();
  const workoutId = newWorkoutId();
  await seedExercise(request, user, squat(id, NAME));
  await seedWorkout(request, user, workoutId, id);
  await page.goto(`/#/history/${workoutId}`);
  await expect(page.getByRole("heading", { name: NAME })).toBeVisible();

  await openPicker(page);
  await search(page).fill("belt squat");
  await page.getByRole("button", { name: `Edit ${NAME}` }).click();
  await page.getByRole("button", { name: "Delete exercise" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(await onServer(request, user)).toHaveLength(1);

  // With no signal it says so, and the exercise stays.
  await page.route("**/api/exercises/custom/*", (route) => route.abort());
  await page.getByRole("button", { name: "Delete exercise" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete exercise" }).click();
  await expect(page.getByRole("alert")).toContainText("Couldn't delete it. You're offline.");
  await page.unroute("**/api/exercises/custom/*");

  await page.getByRole("button", { name: "Delete exercise" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete exercise" }).click();
  await expect(page.getByRole("heading", { name: "Add exercise" })).toBeVisible();
  await search(page).fill("belt squat");
  await expect(page.locator(".result", { hasText: NAME })).toHaveCount(0);
  expect(await onServer(request, user)).toEqual([]);

  await page.goto(`/#/history/${workoutId}`);
  await expect(page.getByRole("heading", { name: "Deleted exercise" })).toBeVisible();
  await expect(page.getByText("100 lb × 10")).toBeVisible();
  await page.screenshot({ path: `test-results/custom-deleted-${info.project.name}.png` });
});

test("on another phone the exercise is there by name, even on the first screen opened", async ({
  page,
  request,
  user,
}) => {
  const id = newExerciseId();
  const workoutId = newWorkoutId();
  await seedExercise(request, user, squat(id, NAME));
  await seedWorkout(request, user, workoutId, id);
  // The list arrives after the workout does.
  const letIn = await holdList(page);
  await page.goto(`/#/summary/${workoutId}`);
  await expect(page.locator(".volume")).toHaveText("1,000 lb");
  await expect(page.locator(".stat-row", { hasText: NAME })).toHaveCount(0);
  letIn();
  await expect(page.locator(".stat-row", { hasText: NAME })).toHaveCount(2);
  await expect(page.locator("[data-region=quads].is-primary").first()).toBeVisible();
  await openPicker(page);
  await expect(page.getByRole("heading", { name: "Recent" })).toBeVisible();
  await expect(page.locator(".result-name").first()).toHaveText(NAME);
});

test("the exercise list arriving mid-workout never clobbers a number being typed", async ({
  page,
  request,
  user,
}) => {
  await startWithExercise(page, "lateral raise", "Cable Lateral Raise");
  await seedExercise(request, user, squat(newExerciseId(), NAME)); // made on another phone
  const letIn = await holdList(page);
  await page.reload();
  await weightInput(page, 1).focus();
  const arrived = page.waitForResponse("**/api/exercises/custom");
  letIn();
  await arrived;
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("tetsu.settings.v1") ?? ""))
    .toContain(NAME);
  await expect(weightInput(page, 1)).toBeFocused();
});

test("an exercise can be made while editing a past workout, and lands in that workout", async ({
  page,
  request,
  user,
}) => {
  const workoutId = newWorkoutId();
  await seedWorkout(request, user, workoutId, "0178");
  await page.goto(`/#/history/${workoutId}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("link", { name: "Add exercise" }).click();
  await make(page, NAME);
  await page.locator(".result", { hasText: NAME }).click();
  await expect(page).toHaveURL(new RegExp(`/history/${workoutId}/edit$`));
  await expect(page.getByRole("heading", { name: NAME, exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("tetsu.active.v1"))).toBeNull();
});

test("one person's exercises are never another's", async ({ page, request }) => {
  await seedExercise(request, "dev:e2e-stranger", squat(newExerciseId(), "Stranger Squat"));
  await openPicker(page);
  await search(page).fill("stranger");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
});

test("a link to an exercise that is gone, or to a form with no workout, doesn't strand anyone", async ({
  page,
}) => {
  await page.goto("/#/workout/add/new");
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await openPicker(page);
  await page.goto(`/#/workout/add/${newExerciseId()}`);
  await expect(page.getByText("This exercise isn't on this phone.")).toBeVisible();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(search(page)).toBeVisible();
});

test("the form and a long name fit 320 px with every control big enough to hit", async ({
  page,
  request,
  user,
}, info) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const long = "Wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww";
  expect(long).toHaveLength(60);
  const id = newExerciseId();
  await seedExercise(request, user, squat(id, long));
  await openPicker(page);
  await search(page).fill("wwww");
  await expect(page.locator(".result")).toHaveCount(1);
  await noHorizontalScroll(page);
  expect(await tooSmall(page)).toEqual([]);
  await page.screenshot({ path: `test-results/custom-320-picker-${info.project.name}.png` });
  await page.getByRole("button", { name: `Edit ${long}` }).click();
  await expect(page.getByLabel("Name")).toHaveValue(long);
  await noHorizontalScroll(page);
  expect(await tooSmall(page)).toEqual([]);
  await page.screenshot({
    path: `test-results/custom-320-form-${info.project.name}.png`,
    fullPage: true,
  });
  await page.goto("/#/workout/add");
  await search(page).fill("wwww");
  await page.locator(".result").click();
  await expect(page.locator(".card")).toHaveCount(1);
  await noHorizontalScroll(page);
});
