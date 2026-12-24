// Saving everything as a file, from Settings (M25, PLAN § Export).

import { readFile } from "node:fs/promises";
import { parseCsv } from "../js/parse-csv.js";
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
const NAME = "Cable Lateral Raise";
const NOTES = 'felt "strong", mostly\n- didn’t rest enough';

/** Ids no other test uses. */
const newId = () => `0193d2c4-7a10-7${crypto.randomUUID().slice(15)}`;

/** @param {Request} request @param {string} user @param {string} path @param {any} data */
async function put(request, user, path, data) {
  const headers = { Authorization: `Bearer ${user}` };
  const res = await request.put(`/api${path}/${data.id}`, { headers, data });
  expect(res.ok(), await res.text()).toBe(true);
}

/** @param {string} startedAt */
const pastWorkout = (startedAt) => ({
  id: newId(),
  started_at: startedAt,
  ended_at: startedAt.replace("T17:00", "T17:45"),
  notes: "",
  exercises: [{ exercise_id: RAISE, sets: [{ weight_lb: 22.5, reps: 12 }] }],
});

/** @param {Page} page */
const exportButton = (page) => page.getByRole("button", { name: "Export data" });
/** @param {Page} page @param {"CSV" | "JSON"} kind */
const fileButton = (page, kind) => page.getByRole("button", { name: kind, exact: true });
/** @param {Page} page */
const alert = (page) => page.getByRole("alert");

/** @param {Page} page */
async function prepare(page) {
  await page.goto("/#/settings");
  await exportButton(page).click();
  await expect(fileButton(page, "CSV")).toBeVisible();
}

/** @param {Page} page @param {"CSV" | "JSON"} kind */
async function download(page, kind) {
  const started = page.waitForEvent("download");
  await fileButton(page, kind).click();
  const file = await started;
  expect(file.suggestedFilename()).toMatch(
    new RegExp(`^tetsu-\\d{4}-\\d\\d-\\d\\d\\.${kind.toLowerCase()}$`),
  );
  return readFile(await file.path(), "utf8");
}

/** @param {Page} page */
const pending = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("tetsu.pending.v1") ?? "[]"));

/** Finish a workout of one set of raises. @param {Page} page */
async function logOne(page) {
  await startWithExercise(page, "lateral raise", NAME);
  await weightInput(page, 1).fill("102.3");
  await repsInput(page, 1).fill("13");
  await checkButton(page, 1).click();
  await page.getByRole("textbox", { name: "Notes" }).fill(NOTES);
  await page.getByRole("button", { name: "Finish" }).click();
}

test("both files hold what was logged, in pounds, with notes that have commas, quotes and line breaks", async ({
  page,
  request,
  user,
}, info) => {
  const custom = {
    id: `c_${newId()}`,
    name: "Belt squat, heavy",
    equipment: "band",
    primary: ["quads"],
    secondary: [],
  };
  const routine = { id: newId(), name: "Push day", exercise_ids: [custom.id, RAISE] };
  const older = pastWorkout("2026-12-01T17:00:00Z");
  older.exercises.push({ exercise_id: custom.id, sets: [{ weight_lb: 0, reps: 1 }] });
  await put(request, user, "/exercises/custom", custom);
  await put(request, user, "/routines", routine);
  await put(request, user, "/workouts", older);
  await logOne(page);
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();

  await prepare(page);
  await expect(page.getByText("2 workouts ready.")).toBeVisible();
  await expect(fileButton(page, "CSV")).toBeFocused();
  await noHorizontalScroll(page);
  await page.screenshot({
    path: `test-results/export-ready-${info.project.name}.png`,
    fullPage: true,
  });

  const json = JSON.parse(await download(page, "JSON"));
  expect(Object.keys(json)).toEqual([
    "version",
    "exported_at",
    "workouts",
    "custom_exercises",
    "routines",
  ]);
  expect(json.version).toBe(1);
  expect(Date.parse(json.exported_at)).toBeGreaterThan(Date.now() - 60_000);
  expect(json.workouts).toHaveLength(2);
  const [first, logged] = json.workouts;
  expect(first).toEqual(older);
  expect(logged.notes).toBe(NOTES);
  expect(logged.exercises).toEqual([
    { exercise_id: RAISE, sets: [{ weight_lb: 102.3, reps: 13 }] },
  ]);
  expect(json.custom_exercises).toEqual([custom]);
  expect(json.routines).toEqual([routine]);

  const [, ...rows] = parseCsv(await download(page, "CSV"));
  const olderCells = [older.id, older.started_at, older.ended_at];
  expect(rows).toEqual([
    [...olderCells, RAISE, NAME, "cable", "1", "22.5", "12", ""],
    [...olderCells, custom.id, custom.name, "band", "1", "0", "1", ""],
    [
      logged.id,
      logged.started_at,
      logged.ended_at,
      RAISE,
      NAME,
      "cable",
      "1",
      "102.3",
      "13",
      NOTES,
    ],
  ]);
});

test("an empty account still gets both files", async ({ page }) => {
  await prepare(page);
  await expect(page.getByText("0 workouts ready.")).toBeVisible();
  expect(parseCsv(await download(page, "CSV"))).toHaveLength(1);
  expect(JSON.parse(await download(page, "JSON")).workouts).toEqual([]);
});

test("a workout the server refused is in the file, because this phone has the only copy", async ({
  page,
  request,
  user,
}) => {
  await put(request, user, "/workouts", pastWorkout("2026-12-01T17:00:00Z"));
  await page.route("**/api/workouts/*", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 400, json: { error: "That workout looks wrong." } })
      : route.continue(),
  );
  await logOne(page);
  await expect(page.getByText("That workout looks wrong.")).toBeVisible();
  const [refused] = await pending(page);

  await prepare(page);
  const { workouts } = JSON.parse(await download(page, "JSON"));
  expect(workouts).toHaveLength(2);
  expect(workouts[1]).toEqual(refused.workout);
  expect(await pending(page), "exporting leaves the queue alone").toEqual([refused]);
});

test("a workout that finishes saving while the export is on its way is still in the file", async ({
  page,
}) => {
  await page.clock.install();
  let down = true;
  await page.route("**/api/workouts/*", (route) =>
    down && route.request().method() === "PUT"
      ? route.fulfill({ status: 500, json: { error: "boom" } })
      : route.continue(),
  );
  await logOne(page);
  await expect(page.getByText("1 workout is waiting to save.")).toBeVisible();
  const [waiting] = await pending(page);

  // The server answers before the save reaches it, and the answer arrives after.
  /** @type {() => void} */
  let arrive = () => {};
  const late = new Promise((resolve) => {
    arrive = () => resolve(null);
  });
  let answered = false;
  await page.route("**/api/export", async (route) => {
    const response = await route.fetch();
    answered = true;
    await late;
    await route.fulfill({ response });
  });
  await page.goto("/#/settings");
  await exportButton(page).click();
  await expect(page.getByRole("button", { name: "Preparing…" })).toBeDisabled();
  await expect.poll(() => answered).toBe(true);
  down = false;
  await page.clock.fastForward(60_000);
  await expect.poll(() => pending(page)).toEqual([]);
  arrive();

  await expect(page.getByText("1 workout ready.")).toBeVisible();
  expect(JSON.parse(await download(page, "JSON")).workouts).toEqual([waiting.workout]);
});

test("exporting offline says so and works once there is a signal", async ({
  page,
  context,
}, info) => {
  await page.goto("/#/settings");
  await expect(exportButton(page)).toBeVisible(); // the app has loaded: only then can it lose its signal
  await context.setOffline(true);
  await exportButton(page).click();
  await expect(alert(page)).toHaveText(
    "Couldn't export your data. You're offline. Try again when you have a signal.",
  );
  await page.screenshot({
    path: `test-results/export-offline-${info.project.name}.png`,
    fullPage: true,
  });
  await context.setOffline(false);
  await exportButton(page).click();
  await expect(fileButton(page, "CSV")).toBeVisible();
  await expect(alert(page)).toBeHidden();
});

test("a signed-out person is offered sign-in, and an answer with a part missing never becomes a file", async ({
  page,
}) => {
  let reply = { status: 401, json: /** @type {any} */ ({ error: "Sign in required." }) };
  await page.route("**/api/export", (route) => route.fulfill(reply));
  await page.goto("/#/settings");
  await exportButton(page).click();
  await expect(alert(page)).toContainText("Sign in, then try again.");
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "#/login");

  for (reply of [
    { status: 500, json: { error: "boom" } },
    { status: 200, json: { workouts: [] } },
    { status: 200, json: {} },
  ]) {
    await exportButton(page).click();
    await expect(alert(page)).toContainText("The server had a problem. Try again in a moment.");
    await expect(page.getByRole("link", { name: "Sign in" })).toBeHidden();
    await expect(fileButton(page, "CSV")).toHaveCount(0);
  }
});

/** A phone that can share files. `window.outcome` is what the share sheet does. @param {Page} page */
async function withShareSheet(page) {
  await page.addInitScript(() => {
    const seen = /** @type {any} */ (window);
    seen.shared = [];
    seen.outcome = "shared";
    navigator.canShare = (data) => (data?.files?.length ?? 0) > 0;
    navigator.share = async (data) => {
      const [file] = data?.files ?? [];
      seen.shared.push({
        keys: Object.keys(data ?? {}),
        name: file?.name,
        type: file?.type,
        text: await file?.text(),
        inTap: navigator.userActivation.isActive,
      });
      if (seen.outcome !== "shared") throw new DOMException("no", seen.outcome);
    };
  });
}
/** @param {Page} page @returns {Promise<any[]>} */
const shared = (page) => page.evaluate(() => /** @type {any} */ (window).shared);
/** @param {Page} page @param {string} outcome */
const nextShare = (page, outcome) =>
  page.evaluate((o) => {
    /** @type {any} */ (window).outcome = o;
  }, outcome);

test.describe("on a phone", () => {
  test.use({ hasTouch: true });
  test("the second tap opens the share sheet with the file, and closing it isn't an error", async ({
    page,
  }, info) => {
    await withShareSheet(page);
    await prepare(page);
    let downloads = 0;
    let requests = 0;
    page.on("download", () => downloads++);
    page.on("request", (r) => {
      if (r.url().includes("/api/")) requests++;
    });

    await fileButton(page, "CSV").click();
    await expect.poll(() => shared(page)).toHaveLength(1);
    const [csv] = await shared(page);
    expect(csv).toMatchObject({ keys: ["files"], type: "text/csv", inTap: true });
    expect(csv.name).toMatch(/^tetsu-.*\.csv$/);
    expect(csv.text).toContain("workout_id,");
    expect(requests, "nothing to wait for between the tap and the sheet").toBe(0);

    for (const name of ["AbortError", "InvalidStateError"]) {
      await nextShare(page, name);
      await fileButton(page, "CSV").click();
    }
    await expect.poll(() => shared(page)).toHaveLength(3);
    await expect(alert(page)).toBeHidden();
    await expect(page.getByText("0 workouts ready.")).toBeVisible();
    expect(downloads).toBe(0);

    // `canShare` said yes, and the browser refuses this kind of file all the same.
    await nextShare(page, "NotAllowedError");
    expect(JSON.parse(await download(page, "JSON")).version).toBe(1);
    await expect(page.getByText("was downloaded instead.")).toBeVisible();
    await page.screenshot({
      path: `test-results/export-instead-${info.project.name}.png`,
      fullPage: true,
    });
  });
});

test.describe("on a computer", () => {
  test.use({ hasTouch: false });
  test("the file is downloaded even when there is a share sheet", async ({ page }) => {
    await withShareSheet(page);
    await prepare(page);
    await download(page, "CSV");
    expect(await shared(page)).toEqual([]);
  });
});

test("the file's address outlives the download, and is given back a minute later", async ({
  page,
}) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const open = new Set();
    /** @type {any} */ (window).openUrls = open;
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (blob) => {
      const url = createObjectURL.call(URL, blob);
      open.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      open.delete(url);
      revokeObjectURL.call(URL, url);
    };
  });
  const open = () => page.evaluate(() => /** @type {any} */ (window).openUrls.size);
  await prepare(page);
  expect(await open(), "none before it is asked for").toBe(0);
  await download(page, "CSV");
  await page.getByRole("link", { name: "Home" }).click(); // leaving doesn't cut it short
  expect(await open()).toBe(1);
  await page.clock.fastForward(61_000);
  expect(await open()).toBe(0);
});

test("the export fits 320 px with every control big enough to hit", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const tooSmall = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("main button, main a")]
        .map((el) => ({ text: el.textContent, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.width < 44 || box.height < 44))
        .map(({ text }) => text),
    );
  await page.goto("/#/settings");
  await expect(exportButton(page)).toBeVisible();
  await noHorizontalScroll(page);
  expect(await tooSmall()).toEqual([]);
  await page.screenshot({
    path: `test-results/export-320-${info.project.name}.png`,
    fullPage: true,
  });
  await exportButton(page).click();
  await expect(fileButton(page, "JSON")).toBeVisible();
  await noHorizontalScroll(page);
  expect(await tooSmall()).toEqual([]);
  await page.screenshot({
    path: `test-results/export-320-ready-${info.project.name}.png`,
    fullPage: true,
  });
});
