// Named routines (M22, PLAN § Routines).

import {
  checkButton,
  expect,
  noHorizontalScroll,
  repsInput,
  startWithExercise,
  test,
  weightInput,
} from "./fixtures.js";

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} Request */

const RAISE = "0178";
const RAISE_NAME = "Cable Lateral Raise";
const PUSH_UP = "0662";

/** Ids no other test uses. */
const newId = () => `0193d2c4-7a10-7${crypto.randomUUID().slice(15)}`;

/** @param {Request} request @param {string} user @param {string} path @param {unknown} data */
async function put(request, user, path, data) {
  const headers = { Authorization: `Bearer ${user}` };
  const res = await request.put(`/api${path}`, { headers, data });
  expect(res.ok(), await res.text()).toBe(true);
}

/** @param {Request} request @param {string} user @param {string} name @param {string[]} exerciseIds */
async function seedRoutine(request, user, name, exerciseIds) {
  const id = newId();
  await put(request, user, `/routines/${id}`, { id, name, exercise_ids: exerciseIds });
  return id;
}

/** A finished workout: push-ups 13 and 12, then raises at 22 lb.
 * @param {Request} request @param {string} user */
async function seedWorkout(request, user) {
  const id = newId();
  const sets = [
    { weight_lb: 0, reps: 13 },
    { weight_lb: 0, reps: 12 },
  ];
  await put(request, user, `/workouts/${id}`, {
    id,
    started_at: "2026-12-18T17:00:00Z",
    ended_at: "2026-12-18T17:45:00Z",
    notes: "",
    exercises: [
      { exercise_id: PUSH_UP, sets },
      { exercise_id: RAISE, sets: [{ weight_lb: 22, reps: 12 }] },
    ],
  });
  return id;
}

/** @param {Request} request @param {string} user
 * @returns {Promise<{id: string, name: string, exercise_ids: string[]}[]>} */
async function onServer(request, user) {
  const headers = { Authorization: `Bearer ${user}` };
  return (await (await request.get("/api/routines", { headers })).json()).items;
}

/** @param {Page} page @param {string} name @returns {Promise<any>} a `tetsu.<name>.v1` value */
const stored = (page, name) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), `tetsu.${name}.v1`);

/** @param {Page} page @param {string} name */
const startButton = (page, name) =>
  page.getByRole("button", { name: `Start ${name}`, exact: true });
/** @param {Page} page */
const routineNames = (page) => page.locator(".routine .result-name");
/** @param {Page} page */
const saveButton = (page) => page.getByRole("button", { name: "Save", exact: true });

/** From the form: find an exercise in the picker and come back.
 * @param {Page} page @param {string} search @param {string} id */
async function add(page, search, id) {
  await page.getByRole("link", { name: "Add exercise" }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill(search);
  await page.locator(`.result[data-id="${id}"]`).first().click();
  await expect(page.locator(`.card[data-exercise-id="${id}"]`)).toBeVisible();
}

/** @param {Page} page */
const tooSmall = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main button, main a, main input")]
      .map((el) => ({ text: el.textContent || el.tagName, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.width < 44 || box.height < 44))
      .map(({ text }) => text),
  );

test("a routine is made, and starting it pre-fills the last sets in its order, two taps from Home to the first ✓", async ({
  page,
  request,
  user,
}, info) => {
  await seedWorkout(request, user);
  await page.goto("/");
  await page.getByRole("button", { name: "New routine" }).click();
  await expect(page.getByRole("heading", { name: "New routine" })).toBeVisible();
  await page.getByLabel("Name").fill("Push day");
  // Not the order of the workout.
  await add(page, "lateral raise", RAISE);
  await add(page, "push-up", PUSH_UP);
  // The picker says what is already in it, in words that fit.
  await page.getByRole("link", { name: "Add exercise" }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill("push-up");
  await expect(page.locator(`.result[data-id="${PUSH_UP}"] .tag`)).toHaveText("In routine");
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByLabel("Name")).toHaveValue("Push day");
  await expect(page.locator(".card h2")).toHaveText([RAISE_NAME, "Push-Up"]);
  await noHorizontalScroll(page);
  await page.screenshot({
    path: `test-results/routine-form-${info.project.name}.png`,
    fullPage: true,
  });
  expect(await stored(page, "routines"), "nothing is saved before Save").toBeNull();
  await saveButton(page).click();

  await expect(startButton(page, "Push day")).toBeVisible();
  await expect(page.locator(".routine .dim")).toHaveText("2 exercises");
  await expect(page.locator(".history-row")).toHaveCount(1);
  await page.screenshot({ path: `test-results/routine-home-${info.project.name}.png` });
  expect(await stored(page, "active"), "making a routine starts nothing").toBeNull();

  await startButton(page, "Push day").click(); // one
  await checkButton(page, 1).first().click(); // two
  await expect(page.locator(".card h2")).toHaveText([RAISE_NAME, "Push-Up"]);
  await expect(weightInput(page, 1).first()).toHaveValue("22");
  await expect(repsInput(page, 1).first()).toHaveValue("12");
  await expect(repsInput(page, 1).nth(1)).toHaveValue("13");
  await expect(repsInput(page, 2)).toHaveValue("12");
  await expect(checkButton(page, 1).first()).toHaveAttribute("aria-pressed", "true");
  await expect(checkButton(page, 1).nth(1)).toHaveAttribute("aria-pressed", "false");
  const active = await stored(page, "active");
  expect(active.exercises[0].sets).toEqual([{ weight_lb: 22, reps: 12, done: true }]);
  // A workout of its own: finishing it never touches the routine.
  const [saved] = await onServer(request, user);
  expect(active.id).not.toBe(saved?.id);
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  expect(await onServer(request, user)).toEqual([saved]);
});

test("a finished workout is saved as a routine, which is then renamed, reordered and deleted", async ({
  page,
  request,
  user,
}, info) => {
  const workoutId = await seedWorkout(request, user);
  await page.goto(`/#/history/${workoutId}`);
  await page.getByRole("button", { name: "Save as routine" }).scrollIntoViewIfNeeded();
  await page.screenshot({
    path: `test-results/routine-from-history-${info.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "Save as routine" }).click();
  await expect(page.locator(".card h2")).toHaveText(["Push-Up", RAISE_NAME]);
  await saveButton(page).click();
  await expect(page.getByRole("alert")).toHaveText("Give the routine a name.");
  await page.getByLabel("Name").fill("Psuh day");
  await saveButton(page).click();
  await expect(routineNames(page)).toHaveText(["Psuh day"]);
  // The phone's own Back never reopens the used form.
  await page.goBack();
  await expect(page.locator(".volume")).toBeVisible();

  await page.goto("/#/");
  await page.getByRole("link", { name: "Edit Psuh day" }).click();
  await expect(page.getByRole("heading", { name: "Edit routine" })).toBeVisible();
  await page.getByLabel("Name").fill("Push day");
  await page.getByRole("button", { name: `Move ${RAISE_NAME} up` }).click();
  await expect(page.locator(".card h2")).toHaveText([RAISE_NAME, "Push-Up"]);
  await add(page, "cable seated row", "0861");
  await page.getByRole("button", { name: "Remove Push-Up" }).click();
  await saveButton(page).click();
  await expect(routineNames(page)).toHaveText(["Push day"]);
  await expect
    .poll(async () => (await onServer(request, user)).map((r) => [r.name, ...r.exercise_ids]))
    .toEqual([["Push day", RAISE, "0861"]]);
  // The workout it came from is as it was.
  const headers = { Authorization: `Bearer ${user}` };
  const res = await (await request.get(`/api/workouts/${workoutId}`, { headers })).json();
  expect(res.workout.exercises).toHaveLength(2);

  await page.getByRole("link", { name: "Edit Push day" }).click();
  const dialog = page.getByRole("alertdialog");
  await page.getByRole("button", { name: "Delete routine" }).click();
  await page.screenshot({
    path: `test-results/routine-delete-${info.project.name}.png`,
    fullPage: true,
  });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await onServer(request, user)).toHaveLength(1);
  // With no signal it says so, and the routine stays.
  await page.route("**/api/routines/*", (route) => route.abort());
  await page.getByRole("button", { name: "Delete routine" }).click();
  await dialog.getByRole("button", { name: "Delete routine" }).click();
  await expect(page.getByRole("alert")).toContainText("Couldn't delete it. You're offline.");
  await page.unroute("**/api/routines/*");
  await page.getByRole("button", { name: "Delete routine" }).click();
  await dialog.getByRole("button", { name: "Delete routine" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await expect(routineNames(page)).toHaveCount(0);
  expect(await onServer(request, user)).toEqual([]);
});

test("a workout finished with no signal can be saved as a routine from its summary", async ({
  page,
}, info) => {
  await startWithExercise(page, "lateral raise", RAISE_NAME);
  await checkButton(page, 1).click();
  await page.route("**/api/**", (route) => route.abort());
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { name: "Saved offline." })).toBeVisible();
  await page.screenshot({ path: `test-results/routine-summary-${info.project.name}.png` });
  await page.getByRole("button", { name: "Save as routine" }).click();
  await expect(page.locator(".card h2")).toHaveText([RAISE_NAME]);
  // Nothing typed, so Back has nothing to ask about, and it goes where they came from.
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Saved offline." })).toBeVisible();
  await page.unroute("**/api/**");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save as routine" }).click();
  await page.getByLabel("Name").fill("Shoulders");
  await saveButton(page).click();
  await expect(startButton(page, "Shoulders")).toBeVisible();
});

test("made offline, a routine survives a reload, starts, and reaches the person's other phone", async ({
  page,
  browser,
  request,
  user,
}) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "New routine" })).toBeVisible();
  await page.route("**/api/**", (route) => route.abort());
  await page.getByRole("button", { name: "New routine" }).click();
  await page.getByLabel("Name").fill("Garage day");
  await add(page, "lateral raise", RAISE);
  await saveButton(page).click();
  await expect(startButton(page, "Garage day")).toBeVisible();

  await page.reload();
  await startButton(page, "Garage day").click();
  await checkButton(page, 1).click();
  await page.reload();
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  expect(await onServer(request, user)).toEqual([]);

  await page.unroute("**/api/**");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect
    .poll(async () => (await onServer(request, user)).map((r) => r.name))
    .toEqual(["Garage day"]);
  // The server has it a moment before its answer reaches the phone.
  await expect.poll(async () => (await stored(page, "routines")).unsaved_routine_ids).toEqual([]);

  const context = await browser.newContext();
  const other = await context.newPage();
  await other.route("**/config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export default { apiBase: "/api", auth: { mode: "dev", user: "${user}" } };`,
    }),
  );
  await other.goto("/");
  await startButton(other, "Garage day").click();
  await expect(other.getByRole("heading", { name: RAISE_NAME })).toBeVisible();
  await context.close();
});

test("starting a routine mid-workout asks first, and Cancel keeps every row and ✓", async ({
  page,
  request,
  user,
}, info) => {
  await seedRoutine(request, user, "Push day", [PUSH_UP]);
  await startWithExercise(page, "lateral raise", RAISE_NAME);
  await weightInput(page, 1).fill("55");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Add set" }).click();
  const before = await stored(page, "active");

  await page.goto("/#/");
  await startButton(page, "Push day").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Replace your in-progress workout?");
  await expect(dialog).toBeInViewport();
  await page.screenshot({ path: `test-results/routine-replace-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await stored(page, "active")).toEqual(before);
  await page.getByRole("link", { name: "Resume workout" }).click();
  await expect(weightInput(page, 1)).toHaveValue("55");
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(checkButton(page, 2)).toHaveAttribute("aria-pressed", "false");

  await page.goto("/#/");
  await startButton(page, "Push day").click();
  await dialog.getByRole("button", { name: "Replace it" }).click();
  await expect(page.locator(".card h2")).toHaveText(["Push-Up"]);
});

test("making and changing a routine mid-workout leaves the workout alone", async ({ page }) => {
  await startWithExercise(page, "lateral raise", RAISE_NAME);
  await checkButton(page, 1).click();
  const before = await stored(page, "active");
  await page.goto("/#/");
  await page.getByRole("button", { name: "New routine" }).click();
  await page.getByLabel("Name").fill("Push day");
  await add(page, "push-up", PUSH_UP);
  await page.getByRole("button", { name: "Remove Push-Up" }).click();
  await add(page, "push-up", PUSH_UP);
  await saveButton(page).click();
  await expect(startButton(page, "Push day")).toBeVisible();
  expect(await stored(page, "active")).toEqual(before);
});

test("on a phone that has never loaded stats, starting a routine fetches them first", async ({
  page,
  request,
  user,
}) => {
  await seedWorkout(request, user);
  await seedRoutine(request, user, "Push day", [RAISE]);
  let failing = true;
  await page.route("**/api/stats", (route) => (failing ? route.abort() : route.continue()));
  const failed = page.waitForEvent("requestfailed");
  await page.goto("/");
  await expect(startButton(page, "Push day")).toBeVisible();
  await failed;
  expect(await stored(page, "stats")).toBeNull();
  failing = false;
  await startButton(page, "Push day").click();
  await expect(weightInput(page, 1)).toHaveValue("22");
});

test("a workout started in another tab while the stats load is asked about, not replaced", async ({
  page,
  request,
  user,
  context,
}) => {
  await seedRoutine(request, user, "Push day", [PUSH_UP]);
  let letIn = () => {};
  const arrival = new Promise((/** @type {(value?: undefined) => void} */ resolve) => {
    letIn = resolve;
  });
  await page.route("**/api/stats", async (route) => {
    await arrival;
    await route.continue();
  });
  await page.goto("/");
  await startButton(page, "Push day").click();
  const tab = await context.newPage();
  await tab.route("**/api/**", (route) => route.abort());
  await startWithExercise(tab, "lateral raise", RAISE_NAME);
  await checkButton(tab, 1).click();
  const before = await stored(tab, "active");
  letIn();
  await expect(page.getByRole("alertdialog")).toContainText("Replace your in-progress workout?");
  expect(await stored(page, "active")).toEqual(before);
});

test("a routine with a deleted custom exercise still opens and starts, until that is removed", async ({
  page,
  request,
  user,
}, info) => {
  await seedRoutine(request, user, "Push day", [`c_${newId()}`, RAISE]);
  await page.goto("/");
  await startButton(page, "Push day").click();
  await expect(page.locator(".card h2")).toHaveText(["Deleted exercise", RAISE_NAME]);
  await expect(checkButton(page, 1)).toHaveCount(2);
  await page.goto("/#/");
  await page.getByRole("link", { name: "Edit Push day" }).click();
  await expect(page.locator(".card h2")).toHaveText(["Deleted exercise", RAISE_NAME]);
  await page.screenshot({ path: `test-results/routine-deleted-${info.project.name}.png` });
  await page.getByRole("button", { name: "Remove Deleted exercise" }).click();
  await saveButton(page).click();
  await expect
    .poll(async () => (await onServer(request, user)).map((r) => r.exercise_ids))
    .toEqual([[RAISE]]);
});

test("an exercise made from a routine's picker lands in that routine", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New routine" }).click();
  await page.getByLabel("Name").fill("Legs");
  await page.getByRole("link", { name: "Add exercise" }).click();
  await page.getByRole("button", { name: "New exercise" }).click();
  await page.getByLabel("Name").fill("Titan Belt Squat");
  await page
    .getByRole("group", { name: "Muscles" })
    .getByRole("button", { name: "Quads", exact: true })
    .click();
  await saveButton(page).click();
  await page.locator(".result", { hasText: "Titan Belt Squat" }).click();
  await expect(page.locator(".card h2")).toHaveText(["Titan Belt Squat"]);
  await expect(page.getByLabel("Name")).toHaveValue("Legs");
  expect(await stored(page, "active")).toBeNull();
  await saveButton(page).click();
  await startButton(page, "Legs").click();
  await expect(page.locator(".card h2")).toHaveText(["Titan Belt Squat"]);
});

test("Back asks before throwing away changes, and a reload drops them", async ({
  page,
  request,
  user,
}) => {
  const id = await seedRoutine(request, user, "Push day", [PUSH_UP]);
  await page.goto("/");
  await page.getByRole("link", { name: "Edit Push day" }).click();
  // Nothing changed, nothing to ask.
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("link", { name: "Edit Push day" }).click();
  await page.getByLabel("Name").fill("Pull day");
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByLabel("Name")).toHaveValue("Pull day");
  await page.reload();
  await expect(page.getByLabel("Name")).toHaveValue("Push day");
  await page.getByLabel("Name").fill("Pull day");
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(routineNames(page)).toHaveText(["Push day"]);
  expect((await onServer(request, user))[0]).toEqual({
    id,
    name: "Push day",
    exercise_ids: [PUSH_UP],
  });

  // One that was never saved is gone after a reload, and says so.
  await page.getByRole("button", { name: "New routine" }).click();
  await page.getByLabel("Name").fill("Never saved");
  await page.reload();
  await expect(page.getByText("This routine isn't on this phone.")).toBeVisible();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(routineNames(page)).toHaveText(["Push day"]);
});

test("a link to a routine opens as soon as this phone hears of it", async ({
  page,
  request,
  user,
}) => {
  const id = await seedRoutine(request, user, "Push day", [PUSH_UP]);
  await page.goto(`/#/routine/${id}`);
  await expect(page.getByLabel("Name")).toHaveValue("Push day");
  await page.goto(`/#/routine/${newId()}/add`);
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
});

test("a full phone says the routine wasn't saved and keeps the form as it is", async ({ page }) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "tetsu.routines.v1") throw new DOMException("full", "QuotaExceededError");
      setItem.call(this, key, value);
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "New routine" }).click();
  await page.getByLabel("Name").fill("Push day");
  await add(page, "push-up", PUSH_UP);
  await saveButton(page).click();
  await expect(page.getByRole("alert")).toContainText("Couldn't save on this phone.");
  await expect(page.getByLabel("Name")).toHaveValue("Push day");
  await expect(page.locator(".card h2")).toHaveText(["Push-Up"]);
});

test("corrupt routines on the phone leave the workout and the save queue as they were", async ({
  page,
  request,
  user,
}) => {
  await seedRoutine(request, user, "Push day", [PUSH_UP]);
  await startWithExercise(page, "lateral raise", RAISE_NAME);
  await checkButton(page, 1).click();
  await page.route("**/api/**", (route) => route.abort());
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { name: "Saved offline." })).toBeVisible();
  await startWithExercise(page, "low seated row", "Cable Low Seated Row");
  await checkButton(page, 1).click();
  const [active, pending] = [await stored(page, "active"), await stored(page, "pending")];
  expect(pending).toHaveLength(1);

  await page.evaluate(() => localStorage.setItem("tetsu.routines.v1", '{"routines":[{"id'));
  await page.goto("/#/");
  await page.reload();
  await expect(page.getByRole("link", { name: "Resume workout" })).toBeVisible();
  await expect(routineNames(page)).toHaveCount(0);
  expect(await stored(page, "active")).toEqual(active);
  expect(await stored(page, "pending")).toEqual(pending);
  // The server still has them.
  await page.unroute("**/api/**");
  await page.reload();
  await expect(startButton(page, "Push day")).toBeVisible();
  expect(await stored(page, "active")).toEqual(active);
});

test("signed in as someone else on the same phone, only their routines are there", async ({
  page,
  request,
  user,
}) => {
  const second = `${user}-second`;
  await seedRoutine(request, user, "Mine", [PUSH_UP]);
  await seedRoutine(request, second, "Theirs", [RAISE]);
  await page.goto("/");
  await expect(routineNames(page)).toHaveText(["Mine"]);
  await page.route("**/config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export default { apiBase: "/api", auth: { mode: "dev", user: "${second}" } };`,
    }),
  );
  await page.reload();
  await expect(routineNames(page)).toHaveText(["Theirs"]);
  expect((await onServer(request, user)).map((r) => r.name)).toEqual(["Mine"]);
  expect((await onServer(request, second)).map((r) => r.name)).toEqual(["Theirs"]);
});

test("long names fit 320 px with every control big enough to hit", async ({
  page,
  request,
  user,
}, info) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const long = "Wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww";
  await seedRoutine(request, user, long.slice(0, 60), [RAISE, PUSH_UP, `c_${newId()}`]);
  await seedRoutine(request, user, "Legs", [RAISE]);
  await page.goto("/");
  await expect(routineNames(page)).toHaveCount(2);
  await noHorizontalScroll(page);
  expect(await tooSmall(page)).toEqual([]);
  await page.screenshot({ path: `test-results/routine-320-home-${info.project.name}.png` });
  await page.getByRole("link", { name: `Edit ${long.slice(0, 60)}` }).click();
  await expect(page.locator(".card")).toHaveCount(3);
  await noHorizontalScroll(page);
  expect(await tooSmall(page)).toEqual([]);
  await page.screenshot({
    path: `test-results/routine-320-form-${info.project.name}.png`,
    fullPage: true,
  });
});
