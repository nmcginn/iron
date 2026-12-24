// Sharing a workout by public link (M17). The visitor is a second browser context with sign-in
// switched on and no tokens: what someone who was sent the link really has.

import { mkdir, writeFile } from "node:fs/promises";
import {
  checkButton,
  expect,
  noHorizontalScroll,
  repsInput,
  startWithExercise,
  test,
  weightInput,
} from "./fixtures.js";

const DEAD =
  "This link doesn't work. The workout may have been deleted, or its owner stopped sharing it.";
const UNAVAILABLE = "Couldn't load this workout right now. Try again in a minute.";

/** @typedef {import("@playwright/test").Page} Page */

/** A UUIDv7-shaped id no other test uses: links are shared by every user of the test server. */
const newId = () => `0193d2c4-7a10-7${crypto.randomUUID().slice(15)}`;

/** @param {string} id @param {number} weightLb one set of `weightLb` × 10 dumbbell bench press */
const benchPress = (id, weightLb, over = {}) => ({
  id,
  started_at: "2026-12-18T17:00:00Z",
  ended_at: "2026-12-18T17:45:00Z",
  notes: "zebra: left knee sore",
  exercises: [{ exercise_id: "0289", sets: [{ weight_lb: weightLb, reps: 10 }] }],
  ...over,
});

/**
 * @param {import("@playwright/test").APIRequestContext} request
 * @param {string} user
 * @param {ReturnType<typeof benchPress>} data
 * @param {{share?: boolean}} [opts]
 */
async function seed(request, user, data, { share = true } = {}) {
  const headers = { Authorization: `Bearer ${user}` };
  const put = await request.put(`/api/workouts/${data.id}`, { headers, data });
  expect(put.ok(), await put.text()).toBe(true);
  if (!share) return;
  const res = await request.put(`/api/workouts/${data.id}/share`, { headers });
  expect(res.status()).toBe(204);
}

/** @param {Page} page */
async function finishBenchPress(page) {
  await startWithExercise(page, "dumbbell bench press", "Dumbbell Bench Press");
  await weightInput(page, 1).fill("40");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible();
}

/** @param {Page} page */
const storageOf = (page) =>
  page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));

/** Replaces what the browser offers for sending and copying; `null` takes it away.
 * @param {Page} page @param {{share?: "ok" | "closed" | "broken" | null, clipboard?: "ok" | "refused"}} has */
async function browserHas(page, { share = null, clipboard = "ok" }) {
  await page.addInitScript(
    ({ share, clipboard }) => {
      const w = /** @type {any} */ (globalThis);
      w.sent = [];
      w.copied = [];
      const send = async (/** @type {any} */ data) => {
        w.sent.push(data);
        if (share === "closed") throw new DOMException("closed", "AbortError");
        if (share === "broken") throw new DOMException("no", "NotAllowedError");
      };
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: share === null ? undefined : send,
      });
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (/** @type {string} */ text) => {
            if (clipboard === "refused") throw new DOMException("no", "NotAllowedError");
            w.copied.push(text);
          },
        },
      });
    },
    { share, clipboard },
  );
}

/**
 * A stranger's browser: signed out, nothing stored.
 * @param {import("@playwright/test").Browser} browser
 */
async function visitor(browser) {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.route("**/config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export default { apiBase: "/api", auth: { mode: "cognito", domain: "auth.test.example.com", clientId: "c", redirectUri: "http://127.0.0.1:4173/" } };`,
    }),
  );
  /** @type {string[]} */
  const problems = [];
  page.on("pageerror", (err) => problems.push(err.message));
  /** @type {{url: string, authorization: string | undefined}[]} */
  const apiCalls = [];
  page.on("request", (req) => {
    if (!req.url().includes("/api/")) return;
    apiCalls.push({
      url: new URL(req.url()).pathname,
      authorization: req.headers().authorization,
    });
  });
  return {
    page,
    context,
    apiCalls,
    async close() {
      expect(problems, "uncaught errors in the visitor's page").toEqual([]);
      await context.close();
    },
  };
}

test("a finished workout is shared, a signed-out stranger sees its stats and map, and Stop sharing ends that", async ({
  page,
  browser,
}, info) => {
  await browserHas(page, { share: "ok" });
  await finishBenchPress(page);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Shared", exact: true })).toBeVisible();
  await expect(
    page.getByText("Anyone with this link can see this workout's stats. Your notes stay private."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Send link" })).toBeInViewport();
  const link = (await page.locator(".share-link").textContent()) ?? "";
  expect(link).toMatch(/^http:\/\/127\.0\.0\.1:4173\/s\/[0-9a-f-]{36}$/);
  await noHorizontalScroll(page);
  await page.screenshot({
    path: `test-results/share-panel-${info.project.name}.png`,
    fullPage: true,
  });

  const guest = await visitor(browser);
  await guest.page.goto(link);
  await expect(guest.page.locator(".headline")).toHaveText("Workout complete");
  await expect(guest.page.locator(".volume")).toHaveText("400 lb"); // 40 × 10
  await expect(guest.page.locator(".comparison")).toHaveText("Nothing to compare against yet.");
  await expect(guest.page.locator(".bodymap-front [data-region=chest].is-primary")).not.toHaveCount(
    0,
  );
  await expect(guest.page.locator(".map-caption")).toHaveText(
    "Worked: Chest. Also: Front delts, Rear delts, Triceps.",
  );
  await expect(
    guest.page.locator(".stat-row", { hasText: "Dumbbell Bench Press" }).first(),
  ).toBeVisible();
  await expect(guest.page).toHaveURL(link.replace("/s/", "/#/share/"));
  // Read-only, and nothing that leads to a sign-in they can't use.
  await expect(guest.page.getByRole("button")).toHaveCount(0);
  await expect(guest.page.getByRole("link")).toHaveCount(0);
  await expect(guest.page.getByText("Saved ✓")).toHaveCount(0);
  const id = link.split("/").at(-1);
  expect(guest.apiCalls).toEqual([{ url: `/api/shared/${id}`, authorization: undefined }]);
  expect(await storageOf(guest.page)).toBe("[{},{}]");
  await noHorizontalScroll(guest.page);
  expect(guest.page.viewportSize()).toEqual(page.viewportSize());
  await guest.page.screenshot({
    path: `test-results/share-visitor-${info.project.name}.png`,
    fullPage: true,
  });

  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByText("The link is off.")).toBeVisible();
  await expect(page.locator(".share-link")).toHaveCount(0);
  await guest.page.reload();
  await expect(guest.page.getByRole("alert")).toHaveText(DEAD);
  await expect(guest.page.getByRole("button")).toHaveCount(0);
  await noHorizontalScroll(guest.page);
  await guest.page.screenshot({ path: `test-results/share-dead-${info.project.name}.png` });

  // Sharing again brings the same link back.
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.locator(".share-link")).toHaveText(link);
  await guest.page.reload();
  await expect(guest.page.locator(".volume")).toHaveText("400 lb");
  await guest.close();
});

test("a chat app that fetches the link finds a title and a picture, until sharing stops", async ({
  request,
  user,
}, info) => {
  const id = newId();
  await seed(request, user, benchPress(id, 40));
  const page = await request.get(`/s/${id}`);
  expect(page.status()).toBe(200);
  const html = await page.text();
  expect(html).toContain('<meta property="og:title" content="Chest: 400 lb">');
  expect(html).not.toContain("zebra");
  const src = html.match(/"og:image" content="([^"]+)"/)?.[1] ?? "";
  expect(src).toBe(`http://127.0.0.1:4173/s/${id}/card.png`);
  const card = await request.get(src);
  expect(card.headers()["content-type"]).toBe("image/png");
  await mkdir("test-results", { recursive: true });
  await writeFile(`test-results/share-card-${info.project.name}.png`, await card.body());

  await request.delete(`/api/workouts/${id}/share`, {
    headers: { Authorization: `Bearer ${user}` },
  });
  expect((await request.get(`/s/${id}`)).status()).toBe(404);
  expect((await request.get(src)).status()).toBe(404);
});

test("Back from a tapped link returns to where it was tapped, not to a page that bounces", async ({
  browser,
  request,
  user,
}) => {
  const id = newId();
  await seed(request, user, benchPress(id, 40));
  const guest = await visitor(browser);
  await guest.page.goto("/icons/icon.svg"); // any page that isn't the app
  await guest.page.goto(`/s/${id}`);
  await expect(guest.page.locator(".volume")).toHaveText("400 lb");
  await guest.page.goBack();
  await expect(guest.page).toHaveURL(/icon\.svg$/);
  await guest.close();
});

test("the shared page is dated in the visitor's own time zone and speaks about someone else", async ({
  browser,
  request,
  user,
}) => {
  await seed(
    request,
    user,
    benchPress(newId(), 100, {
      started_at: "2026-12-01T17:00:00Z",
      ended_at: "2026-12-01T18:00:00Z",
    }),
  );
  const id = newId();
  // 01:00 UTC on the 19th is still the 18th in New York.
  const late = { started_at: "2026-12-19T01:00:00Z", ended_at: "2026-12-19T01:45:00Z" };
  await seed(request, user, benchPress(id, 72, late));
  const context = await browser.newContext({ timezoneId: "America/New_York", locale: "en-US" });
  const guest = await context.newPage();
  await guest.goto(`/#/share/${id}`);
  await expect(guest.getByRole("heading", { level: 1 })).toHaveText("Fri, Dec 18, 2026");
  // 720 / 1,000 lb.
  await expect(guest.locator(".comparison")).toHaveText("72% of their best (1,000 lb)");
  await expect(guest.locator("main")).not.toContainText("zebra");
  await context.close();
});

test("history says a workout is shared without anyone tapping Share, and an edit reaches the link", async ({
  page,
  browser,
  request,
  user,
}, info) => {
  const id = newId();
  await seed(request, user, benchPress(id, 40));
  await page.goto(`/#/history/${id}`);
  await expect(page.locator(".badge", { hasText: "Shared" })).toBeVisible();
  await expect(page.locator(".share-link")).toContainText(id);
  await expect(page.getByRole("button", { name: "Stop sharing" })).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({
    path: `test-results/share-history-${info.project.name}.png`,
    fullPage: true,
  });

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await weightInput(page, 1).fill("50");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".volume")).toHaveText("500 lb");
  await expect(page.locator(".badge", { hasText: "Shared" })).toBeVisible();
  const guest = await visitor(browser);
  await guest.page.goto(`/#/share/${id}`);
  await expect(guest.page.locator(".volume")).toHaveText("500 lb");
  await guest.close();

  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
  await expect(page.locator(".badge", { hasText: "Shared" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
  await expect(page.locator(".badge", { hasText: "Shared" })).toHaveCount(0);
});

test("opening a link mid-workout changes nothing: going back finds every row and check as it was", async ({
  page,
  request,
}) => {
  const id = newId();
  await seed(request, "dev:somebody-who-shares", benchPress(id, 40));
  await startWithExercise(page, "lateral raise", "Cable Lateral Raise");
  await weightInput(page, 1).fill("102.5");
  await repsInput(page, 1).fill("13");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Add set" }).click();
  // Also something waiting to save, a half-made edit and a cached summary, none of them theirs.
  await page.evaluate(
    ([waiting, draft]) => {
      const w = /** @type {any} */ (waiting);
      localStorage.setItem("tetsu.pending.v1", JSON.stringify([{ id: w.id, workout: w }]));
      localStorage.setItem("tetsu.editing.v1", JSON.stringify(draft));
      sessionStorage.setItem("tetsu.summary.v2", '{"id":"mine","view":{}}');
    },
    [benchPress(newId(), 30), { ...benchPress(newId(), 20), exercises: [], changed: true }],
  );
  const before = await storageOf(page);

  // A tapped link opens as a fresh page load, not as a move inside the app.
  await page.goto(`/?from=chat#/share/${id}`);
  await expect(page.locator(".volume")).toHaveText("400 lb");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(300); // long enough for a save to have started
  expect(await storageOf(page)).toBe(before);

  await page.goBack();
  await expect(weightInput(page, 1)).toHaveValue("102.5");
  await expect(repsInput(page, 1)).toHaveValue("13");
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(checkButton(page, 2)).toHaveAttribute("aria-pressed", "false");
});

test("someone signed in gets Done, and their own waiting workout saves once they leave the page", async ({
  page,
  request,
  user,
}) => {
  const id = newId();
  await seed(request, "dev:somebody-who-shares", benchPress(id, 40));
  const waiting = benchPress(newId(), 30);
  await page.addInitScript((w) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("tetsu.pending.v1", JSON.stringify([{ id: w.id, workout: w }]));
  }, waiting);
  await page.goto(`/#/share/${id}`);
  await expect(page.locator(".volume")).toHaveText("400 lb");
  await page.getByRole("link", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("tetsu.pending.v1"))).toBe("[]");
  const stats = await request.get("/api/stats", { headers: { Authorization: `Bearer ${user}` } });
  expect((await stats.json()).workouts).toBe(1);
});

test("an expired session can't break a shared page, and the page doesn't touch it", async ({
  browser,
  request,
  user,
}) => {
  const id = newId();
  await seed(request, user, benchPress(id, 40));
  const guest = await visitor(browser);
  const tokens = JSON.stringify({ access_token: "old", refresh_token: "old", expires_at_ms: 1 });
  await guest.page.addInitScript((t) => localStorage.setItem("tetsu.auth.v1", t), tokens);
  // Cognito would refuse the refresh, and the app would then drop the tokens.
  let refreshes = 0;
  await guest.page.route("https://auth.test.example.com/**", (route) => {
    refreshes += 1;
    return route.fulfill({
      status: 400,
      headers: { "access-control-allow-origin": "*" },
      json: { error: "invalid_grant" },
    });
  });
  await guest.page.goto(`/#/share/${id}`);
  await expect(guest.page.locator(".volume")).toHaveText("400 lb");
  await expect(guest.page.getByRole("link", { name: "Done" })).toBeVisible();
  await guest.page.waitForTimeout(300); // long enough for a refresh to have been tried
  expect(refreshes).toBe(0);
  expect(guest.apiCalls.map((c) => c.authorization)).toEqual([undefined]);
  expect(await guest.page.evaluate(() => localStorage.getItem("tetsu.auth.v1"))).toBe(tokens);
  await guest.close();
});

test("a visitor who is offline, or meets a server problem, can try again and gets in", async ({
  browser,
  request,
  user,
}, info) => {
  const id = newId();
  await seed(request, user, benchPress(id, 40));
  const guest = await visitor(browser);
  const replies = [500, 429];
  await guest.page.route("**/api/shared/*", (route) => {
    const status = replies.shift();
    return status ? route.fulfill({ status, json: { error: "boom" } }) : route.continue();
  });
  await guest.page.goto(`/#/share/${id}`);
  const problem = guest.page.getByRole("alert");
  const again = guest.page.getByRole("button", { name: "Try again" });
  await expect(problem).toHaveText(UNAVAILABLE);
  await noHorizontalScroll(guest.page);
  await guest.page.screenshot({ path: `test-results/share-problem-${info.project.name}.png` });
  await again.click();
  await expect.poll(() => replies.length).toBe(0);
  await expect(problem).toHaveText(UNAVAILABLE);

  await guest.context.setOffline(true);
  await again.click();
  await expect(problem).toHaveText("You're offline. Connect to the internet and try again.");
  await guest.context.setOffline(false);
  await again.click();
  await expect(guest.page.locator(".volume")).toHaveText("400 lb");
  await expect(problem).toHaveCount(0);
  await guest.close();
});

test("a link that was cut short is a dead link, not a sign-in page", async ({ browser }) => {
  const guest = await visitor(browser);
  for (const path of [
    "/s/0193d2c4-7a10-7000-80",
    "/#/share/0193d2c4-7a10-7000-80",
    "/#/share/",
    "/#/share/%E0%A4%A",
  ]) {
    await guest.page.goto("about:blank");
    await guest.page.goto(path);
    await expect(guest.page.getByRole("alert"), path).toHaveText(DEAD);
  }
  await guest.close();
});

test("a visitor whose exercise list doesn't load isn't told about a workout they don't have", async ({
  browser,
}) => {
  const guest = await visitor(browser);
  await guest.page.route("**/data/exercises.json", (route) => route.abort());
  await guest.page.goto(`/#/share/${newId()}`);
  await expect(guest.page.getByRole("alert")).toHaveText(UNAVAILABLE);
  await expect(guest.page.getByRole("button", { name: "Try again" })).toBeVisible();
  await guest.close();
});

test("Send link opens the share sheet with the link; closing it is fine and a failure says what to do", async ({
  browser,
  request,
  user,
}) => {
  const id = newId();
  await seed(request, user, benchPress(id, 40));
  for (const share of /** @type {const} */ (["ok", "closed", "broken"])) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await browserHas(page, { share });
    await page.route("**/config.js", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `export default { apiBase: "/api", auth: { mode: "dev", user: "${user}" } };`,
      }),
    );
    await page.goto(`/#/history/${id}`);
    await page.getByRole("button", { name: "Send link" }).click();
    const sent = await page.evaluate(() => /** @type {any} */ (globalThis).sent);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(`http://127.0.0.1:4173/s/${id}`);
    const alert = page.locator(".share [role=alert]");
    if (share === "broken") await expect(alert).toContainText("Tap Copy link");
    else await expect(alert).toBeHidden();
    await context.close();
  }
});

test("Copy link copies it, and there is no Send button where the browser can't send", async ({
  page,
  request,
  user,
}) => {
  const id = newId();
  await seed(request, user, benchPress(id, 40));
  await browserHas(page, { share: null });
  await page.goto(`/#/history/${id}`);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied.")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => /** @type {any} */ (globalThis).copied)).toEqual([
    `http://127.0.0.1:4173/s/${id}`,
  ]);
  await expect(page.getByRole("button", { name: "Send link" })).toHaveCount(0);
});

test("a refused clipboard leaves the link on screen, and one click selects all of it", async ({
  page,
  request,
  user,
}, info) => {
  const id = newId();
  await seed(request, user, benchPress(id, 40));
  await browserHas(page, { clipboard: "refused" });
  await page.goto(`/#/history/${id}`);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.locator(".share [role=alert]")).toHaveText(
    "Couldn't copy the link. Select it above and copy it from there.",
  );
  await expect(page.locator(".share [role=alert]")).toBeInViewport({ ratio: 1 });
  await page.locator(".share-link").click();
  expect(await page.evaluate(() => getSelection()?.toString().trim())).toBe(
    `http://127.0.0.1:4173/s/${id}`,
  );
  await page.screenshot({ path: `test-results/share-refused-${info.project.name}.png` });
});

test("sharing that fails says why and stays off; a failed stop keeps the link on screen", async ({
  page,
  context,
  request,
  user,
}, info) => {
  const id = newId();
  await seed(request, user, benchPress(id, 40), { share: false });
  await page.goto(`/#/history/${id}`);
  const share = page.getByRole("button", { name: "Share", exact: true });
  const problem = page.locator(".share [role=alert]");
  await expect(share).toBeVisible();
  await context.setOffline(true);
  await share.click();
  await expect(problem).toHaveText(
    "Couldn't share. You're offline. Try again when you have a signal.",
  );
  await expect(page.locator(".share-link")).toHaveCount(0);
  await page.locator(".share").screenshot({
    path: `test-results/share-offline-${info.project.name}.png`,
  });
  await context.setOffline(false);
  await share.click();
  await expect(page.locator(".share-link")).toBeVisible();
  await expect(problem).toBeHidden();

  await page.route("**/share", (route) => route.fulfill({ status: 500, json: { error: "x" } }));
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(problem).toContainText("Couldn't stop sharing, so the link may still work.");
  await expect(page.locator(".share-link")).toBeVisible();
  await expect(page.locator(".badge", { hasText: "Shared" })).toBeVisible();
});

test("a link another account holds is refused in words, and theirs keeps working", async ({
  page,
  browser,
  request,
  user,
}) => {
  const id = newId();
  await seed(request, "dev:somebody-who-shares", benchPress(id, 40));
  await seed(request, user, benchPress(id, 90), { share: false });
  await page.goto(`/#/history/${id}`);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.locator(".share [role=alert]")).toContainText("This workout can't be shared");
  const guest = await visitor(browser);
  await guest.page.goto(`/#/share/${id}`);
  await expect(guest.page.locator(".volume")).toHaveText("400 lb");
  await guest.close();
});

test("a workout the server doesn't have yet, or an edit waiting to save, offers no Share", async ({
  page,
  context,
  request,
  user,
}) => {
  const share = page.getByRole("button", { name: "Share", exact: true });
  const id = newId();
  await seed(request, user, benchPress(id, 40), { share: false });
  await page.goto(`/#/history/${id}`);
  await expect(share).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await weightInput(page, 1).fill("50");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("1 workout is waiting to save.")).toBeVisible();
  await expect(share).toHaveCount(0);
  await context.setOffline(false);
  await expect(share).toBeVisible({ timeout: 15_000 });

  // A brand new workout, first waiting and then refused for good.
  let status = 500;
  await page.route("**/api/workouts/*", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status, json: { error: "No." } })
      : route.continue(),
  );
  await startWithExercise(page, "lateral raise", "Cable Lateral Raise");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("1 workout is waiting to save.")).toBeVisible();
  await expect(share).toHaveCount(0);
  status = 400;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("One workout couldn't be saved")).toBeVisible();
  await expect(share).toHaveCount(0);
});

test("the panel and the shared page fit 320 px with every control big enough to hit", async ({
  page,
  request,
  user,
}, info) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await browserHas(page, { share: "ok" });
  const id = newId();
  await seed(request, user, benchPress(id, 1000));
  for (const [name, path] of [
    ["panel", `/#/history/${id}`],
    ["page", `/#/share/${id}`],
  ]) {
    await page.goto(path ?? "");
    await expect(page.locator(".volume")).toHaveText("10,000 lb");
    await noHorizontalScroll(page);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll("main button, main a")]
        .map((el) => ({ text: el.textContent, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.width < 44 || box.height < 44))
        .map(({ text }) => text),
    );
    expect(small, path).toEqual([]);
    await page.screenshot({
      path: `test-results/share-320-${name}-${info.project.name}.png`,
      fullPage: true,
    });
  }
});
