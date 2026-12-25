import {
  checkButton,
  expect,
  noHorizontalScroll,
  repsInput,
  startWithExercise,
  test,
  weightInput,
} from "./fixtures.js";

const RAISE = "0178"; // Cable Lateral Raise
const NAME = "Cable Lateral Raise";
const PUSH_UP = "0662"; // Push-Up

/** @param {number} n 1 is the oldest @returns {string} UUIDv7-shaped, so ids sort by age */
const wid = (n) => `0193d2c4-7a10-7000-8000-${String(n).padStart(12, "0")}`;

/**
 * Workout `n` was on day `n` of December 2026: one set of n × 10, so its volume is 10n lb.
 * @param {number} n
 * @param {Record<string, unknown>} [over]
 */
const past = (n, over = {}) => ({
  id: wid(n),
  started_at: `2026-12-${String(n).padStart(2, "0")}T17:00:00Z`,
  ended_at: `2026-12-${String(n).padStart(2, "0")}T17:45:00Z`,
  notes: "",
  exercises: [{ exercise_id: RAISE, sets: [{ weight_lb: n, reps: 10 }] }],
  ...over,
});

/**
 * @param {import("@playwright/test").APIRequestContext} request
 * @param {string} user
 * @param {ReturnType<typeof past>[]} workouts
 */
async function seed(request, user, workouts) {
  for (const data of workouts) {
    const headers = { Authorization: `Bearer ${user}` };
    const res = await request.put(`/api/workouts/${data.id}`, { headers, data });
    expect(res.ok(), await res.text()).toBe(true);
  }
}

/** @param {import("@playwright/test").APIRequestContext} request @param {string} user */
async function serverStats(request, user) {
  const res = await request.get("/api/stats", { headers: { Authorization: `Bearer ${user}` } });
  return res.json();
}

/** @param {import("@playwright/test").Page} page @param {string} key */
const stored = (page, key) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(`tetsu.${k}.v1`) ?? "null"), key);

/** @param {import("@playwright/test").Page} page @param {number} n */
const row = (page, n) => page.locator(`.history-row[data-id="${wid(n)}"]`);

test("25 workouts load a page at a time; editing the latest updates the list and the next pre-fill", async ({
  page,
  request,
  user,
}, info) => {
  const all = Array.from({ length: 25 }, (_, i) => past(i + 1));
  all[24] = past(25, { notes: "felt strong, left shoulder a bit tight on the last set" });
  await seed(request, user, all);
  await page.goto("/#/history");
  await expect(page.locator(".history-row")).toHaveCount(20);
  await expect(page.locator(".history-row").first()).toContainText("Fri, Dec 25, 2026");
  await expect(row(page, 25)).toContainText("250 lb");
  await expect(row(page, 25)).toContainText("45m · 1 exercise");
  await expect(row(page, 25)).toContainText("felt strong, left shoulder a bit tight o…");
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/history-${info.project.name}.png` });

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator(".history-row")).toHaveCount(25);
  await expect(page.locator(".history-row").last()).toContainText("Tue, Dec 1, 2026");

  await row(page, 25).click();
  await expect(page.getByRole("heading", { name: "Fri, Dec 25, 2026" })).toBeVisible();
  await expect(page.locator(".volume")).toHaveText("250 lb");
  await expect(page.getByText("Volume record")).toBeVisible();
  await expect(page.getByText("Heaviest 25 lb (prev 24 lb)")).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({
    path: `test-results/history-detail-${info.project.name}.png`,
    fullPage: true,
  });

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Edit workout" })).toBeVisible();
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await weightInput(page, 1).fill("40");
  await page.screenshot({ path: `test-results/history-edit-${info.project.name}.png` });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // 40 × 10 = 400 lb.
  await expect(page.locator(".volume")).toHaveText("400 lb");

  await page.getByRole("link", { name: "Back" }).click();
  await expect(row(page, 25)).toContainText("400 lb");
  await expect(row(page, 25)).toContainText("Fri, Dec 25, 2026");
  await expect(row(page, 25)).toContainText("45m");

  const stats = await serverStats(request, user);
  expect(stats.workouts).toBe(25);
  expect(stats.best_workout_volume_lb).toEqual({ value: 400, workout_id: wid(25) });
  await startWithExercise(page, "lateral raise", NAME);
  await expect(weightInput(page, 1)).toHaveValue("40");
});

test("a past workout shows what it worked, and the map follows an edit before it is saved", async ({
  page,
  request,
  user,
}, info) => {
  const lit = (/** @type {string} */ region) =>
    page.locator(`.bodymap [data-region=${region}].is-primary`);
  await seed(request, user, [past(1)]);
  await page.goto("/#/history");
  await row(page, 1).click();
  await expect(page.getByText("Worked: Front delts, Rear delts.")).toBeVisible();
  await expect(lit("front_delts")).not.toHaveCount(0);
  await expect(lit("chest")).toHaveCount(0);

  await page.route("**/api/workouts/*", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 500, json: { error: "x" } })
      : route.continue(),
  );
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("link", { name: "Add exercise" }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill("push-up");
  await page.locator(`.result[data-id="${PUSH_UP}"]`).first().click();
  await checkButton(page, 1).nth(1).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("1 workout is waiting to save.")).toBeVisible();
  await expect(lit("chest")).not.toHaveCount(0);
  await expect(page.locator(".bodymap")).toHaveCount(1);

  await page.setViewportSize({ width: 320, height: 640 });
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/history-map-320-${info.project.name}.png` });
});

test("a past workout with no known muscles has no map", async ({ page, request, user }) => {
  const gone = "c_0193d2c4-7a10-7000-8000-00000000000a"; // deleted, or never on this phone
  const exercises = [{ exercise_id: gone, sets: [{ weight_lb: 5, reps: 10 }] }];
  await seed(request, user, [past(1, { exercises })]);
  await page.goto(`/#/history/${wid(1)}`);
  await expect(page.getByRole("heading", { name: "Deleted exercise" })).toBeVisible();
  await expect(page.locator(".bodymap")).toHaveCount(0);
});

test("editing an older workout doesn't change the next pre-fill", async ({
  page,
  request,
  user,
}) => {
  await seed(request, user, [past(1), past(2)]);
  await page.goto(`/#/history/${wid(1)}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await weightInput(page, 1).fill("90");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".volume")).toHaveText("900 lb");
  const stats = await serverStats(request, user);
  expect(stats.exercises[RAISE].last_sets).toEqual([{ weight_lb: 2, reps: 10 }]);
  expect(stats.exercises[RAISE].heaviest_lb).toEqual({ value: 90, workout_id: wid(1) });
});

test("coming back from a workout returns to the same place in the list", async ({
  page,
  request,
  user,
}) => {
  await seed(
    request,
    user,
    Array.from({ length: 25 }, (_, i) => past(i + 1)),
  );
  await page.goto("/#/history");
  await expect(page.locator(".history-row")).toHaveCount(20);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator(".history-row")).toHaveCount(25);
  await row(page, 2).click();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.locator(".history-row")).toHaveCount(25);
  await expect(row(page, 2)).toBeInViewport();
  // From Home it starts at the top again.
  await page.getByRole("link", { name: "Home" }).click();
  await page.getByRole("link", { name: "All workouts" }).click();
  await expect(page.locator(".history-row")).toHaveCount(20);
  await expect(row(page, 25)).toBeInViewport();
});

test("deleting asks first, then removes the workout and recalculates the records", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, [past(1), past(2), past(3)]);
  expect((await serverStats(request, user)).exercises[RAISE].heaviest_lb.value).toBe(3);
  await page.goto("/#/history");
  await row(page, 3).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Delete this workout?")).toBeVisible();
  await page.screenshot({ path: `test-results/history-delete-${info.project.name}.png` });
  await page.getByRole("button", { name: "Cancel" }).click();
  expect((await serverStats(request, user)).workouts).toBe(3);

  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete workout" }).click();
  await expect(page.locator(".history-row")).toHaveCount(2);
  await expect(row(page, 3)).toHaveCount(0);

  const stats = await serverStats(request, user);
  expect(stats.workouts).toBe(2);
  expect(stats.exercises[RAISE].heaviest_lb).toEqual({ value: 2, workout_id: wid(2) });
  // The phone's copy is up to date too, so the next pre-fill can't come from the deleted one.
  expect((await stored(page, "stats")).exercises[RAISE].last_sets[0].weight_lb).toBe(2);
});

test("a delete that fails offline says so and leaves the workout there", async ({
  page,
  context,
  request,
  user,
}) => {
  await seed(request, user, [past(1)]);
  await page.goto(`/#/history/${wid(1)}`);
  await expect(page.locator(".volume")).toHaveText("10 lb");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete workout" }).click();
  await expect(page.getByText("Couldn't delete it. You're offline.")).toBeVisible();
  await expect(page.locator(".volume")).toHaveText("10 lb");
  expect((await serverStats(request, user)).workouts).toBe(1);
});

test("repeat starts a workout with the same exercises in order, pre-filled from the latest sets", async ({
  page,
  request,
  user,
}) => {
  const both = [
    { exercise_id: PUSH_UP, sets: [{ weight_lb: 0, reps: 13 }] },
    { exercise_id: RAISE, sets: [{ weight_lb: 20, reps: 12 }] },
  ];
  await seed(request, user, [past(1, { exercises: both }), past(2)]);
  await page.goto("/");
  await page.getByRole("link", { name: "Repeat a past workout" }).click();
  await row(page, 1).click();
  await page.getByRole("button", { name: "Repeat", exact: true }).click();
  await expect(page.locator(".card h2")).toHaveText(["Push-Up", NAME]);
  await expect(repsInput(page, 1).first()).toHaveValue("13");
  // Workout 2 was the latest time this was done, at 2 lb; workout 1's 20 lb is not used (PLAN).
  await expect(weightInput(page, 1).nth(1)).toHaveValue("2");
  await expect(checkButton(page, 1).first()).toHaveAttribute("aria-pressed", "false");
  expect((await stored(page, "active")).id).not.toBe(wid(1));
});

test("repeat asks before replacing the workout in progress, and Cancel keeps it intact", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, [
    past(1, { exercises: [{ exercise_id: PUSH_UP, sets: [{ weight_lb: 0, reps: 13 }] }] }),
  ]);
  await startWithExercise(page, "lateral raise", NAME);
  await weightInput(page, 1).fill("55");
  await checkButton(page, 1).click();
  const before = await stored(page, "active");

  await page.goto(`/#/history/${wid(1)}`);
  await page.getByRole("button", { name: "Repeat", exact: true }).click();
  await expect(page.getByText("Replace your in-progress workout?")).toBeVisible();
  await page.screenshot({ path: `test-results/history-replace-${info.project.name}.png` });
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Replace your in-progress workout?")).toBeHidden();
  expect(await stored(page, "active")).toEqual(before);

  await page.getByRole("button", { name: "Repeat", exact: true }).click();
  await page.getByRole("button", { name: "Replace it" }).click();
  await expect(page.locator(".card h2")).toHaveText(["Push-Up"]);
});

test("an edit survives a reload, adds an exercise, and leaves the workout in progress alone", async ({
  page,
  request,
  user,
}) => {
  await seed(request, user, [past(1)]);
  await startWithExercise(page, "low seated row", "Cable Low Seated Row");
  const before = await stored(page, "active");

  await page.goto(`/#/history/${wid(1)}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await weightInput(page, 1).fill("77.5");
  await page.reload();
  await expect(weightInput(page, 1)).toHaveValue("77.5");
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("link", { name: "Add exercise" }).click();
  await page.getByRole("searchbox", { name: "Search exercises" }).fill("push-up");
  await page.locator(`.result[data-id="${PUSH_UP}"]`).first().click();
  await expect(page.getByRole("heading", { name: "Edit workout" })).toBeVisible();
  await checkButton(page, 1).nth(1).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".volume")).toHaveText("775 lb"); // 77.5 × 10 + 0 × 10
  await expect(page.locator(".detail-card")).toHaveCount(2);
  expect(await stored(page, "active")).toEqual(before);
  expect(await stored(page, "editing")).toBeNull();
});

test("unsaved changes are offered on Home, and only when something changed", async ({
  page,
  request,
  user,
}, info) => {
  await seed(request, user, [past(1), past(2)]);
  await page.goto(`/#/history/${wid(1)}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(checkButton(page, 1)).toBeVisible();
  await page.goto("/#/");
  await expect(page.locator(".history-row")).toHaveCount(2);
  await expect(page.getByText("aren't saved yet")).toHaveCount(0);

  await page.goto(`/#/history/${wid(1)}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await repsInput(page, 1).fill("12");
  await page.goto("/#/");
  await expect(page.getByText("Your changes to Tue, Dec 1, 2026 aren't saved yet.")).toBeVisible();
  await expect(page.locator(".history-row")).toHaveCount(2);
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/home-recent-${info.project.name}.png` });

  // Editing a different one would drop those changes, so it asks.
  await page.goto(`/#/history/${wid(2)}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByText("You have unsaved changes to your workout from Tue")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();

  await page.goto("/#/");
  await page.getByRole("link", { name: "Continue editing" }).click();
  await expect(repsInput(page, 1)).toHaveValue("12");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes" }).click();
  await expect(page.locator(".detail-sets li")).toHaveText(["1 lb × 10"]);
});

test("un-ticking everything in an edit can't save an empty workout", async ({
  page,
  request,
  user,
}) => {
  await seed(request, user, [past(1)]);
  await page.goto(`/#/history/${wid(1)}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Nothing to save.")).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "false");
});

test("an edit saved offline shows the new sets, waits in the queue, and lands when back online", async ({
  page,
  context,
  request,
  user,
}, info) => {
  await seed(request, user, [past(1)]);
  await page.goto(`/#/history/${wid(1)}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await weightInput(page, 1).fill("30");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(page.locator(".detail-sets li")).toHaveText(["30 lb × 10"]);
  await expect(page.getByText("1 workout is waiting to save.")).toBeVisible();
  // The old volume beside the new sets would be a lie, and a delete could lose to the save.
  await expect(page.locator(".volume")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
  await page.screenshot({ path: `test-results/history-offline-${info.project.name}.png` });

  await context.setOffline(false);
  await expect(page.locator(".volume")).toHaveText("300 lb", { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Delete", exact: true })).toBeVisible();
  expect(await stored(page, "pending")).toEqual([]);
});

test("the list marks a waiting edit and shows its new volume once it saves", async ({
  page,
  request,
  user,
}) => {
  await page.clock.install();
  await seed(request, user, [past(1)]);
  let puts = 0;
  await page.route("**/api/workouts/*", (route) => {
    if (route.request().method() !== "PUT" || ++puts > 1) return route.continue();
    return route.fulfill({ status: 500, json: { error: "boom" } });
  });
  await page.goto(`/#/history/${wid(1)}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await weightInput(page, 1).fill("30");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(row(page, 1)).toContainText("Edit waiting to save");
  await expect(row(page, 1)).toContainText("10 lb");
  await page.clock.fastForward(2_100);
  await expect(row(page, 1)).toContainText("300 lb");
  await expect(row(page, 1)).not.toContainText("Edit waiting to save");
});

test("history that can't load says why, and Try again works", async ({ page, request, user }) => {
  await seed(request, user, [past(1)]);
  await page.route("**/api/workouts?*", (route) =>
    route.fulfill({ status: 500, json: { error: "boom" } }),
  );
  await page.goto("/#/history");
  await expect(page.getByText("Couldn't load this. The server had a problem.")).toBeVisible();
  await expect(page.getByText("No workouts yet.")).toHaveCount(0);
  await page.unroute("**/api/workouts?*");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".history-row")).toHaveCount(1);
});

test("a new account's history is empty, and never shows someone else's workouts", async ({
  page,
  request,
}) => {
  await seed(request, "dev:somebody-with-history", [past(1)]);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await page.getByRole("link", { name: "Repeat a past workout" }).click();
  await expect(page.getByText("No workouts yet.")).toBeVisible();
  await page.goto(`/#/history/${wid(1)}`);
  await expect(page.getByText("That workout wasn't found.")).toBeVisible();
});

test("a corrupt edit draft doesn't break the app", async ({ page, request, user }) => {
  await seed(request, user, [past(1)]);
  await page.addInitScript(() => localStorage.setItem("tetsu.editing.v1", '{"id":"x","ex'));
  await page.goto(`/#/history/${wid(1)}/edit`);
  // No usable draft: the workout itself is shown instead.
  await expect(page.locator(".volume")).toHaveText("10 lb");
});

test("history screens fit 320 px and every control is big enough to hit", async ({
  page,
  request,
  user,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seed(request, user, [
    past(1, {
      notes: "x".repeat(300),
      exercises: [{ exercise_id: RAISE, sets: [{ weight_lb: 1000, reps: 100 }] }],
    }),
  ]);
  for (const path of ["/#/", "/#/history", `/#/history/${wid(1)}`]) {
    await page.goto(path);
    await expect(page.getByText("100,000 lb").first()).toBeVisible();
    await noHorizontalScroll(page);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll("main button, main a")]
        .map((el) => ({ text: el.textContent, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.width < 44 || box.height < 44))
        .map(({ text }) => text),
    );
    expect(small, path).toEqual([]);
  }
});
