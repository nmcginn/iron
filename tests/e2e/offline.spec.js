// The installed app (M14), run against a stamped release so the real service worker is in play.

import { test as base } from "@playwright/test";
import {
  checkButton,
  expect,
  noHorizontalScroll,
  repsInput,
  startWithExercise,
  weightInput,
} from "./fixtures.js";
import { startReleaseServer } from "./release-server.js";

const NAME = "Cable Lateral Raise";

/** @typedef {Awaited<ReturnType<typeof startReleaseServer>>} Site */

const test = /** @type {import("@playwright/test").TestType<
  import("@playwright/test").PlaywrightTestArgs &
    import("@playwright/test").PlaywrightTestOptions & { site: Site, user: string },
  import("@playwright/test").PlaywrightWorkerArgs & import("@playwright/test").PlaywrightWorkerOptions
>} */ (
  base.extend({
    user: async ({ browserName: _ }, use) => {
      await use(`dev:e2e-${Math.random().toString(36).slice(2, 10)}`);
    },
    site: async ({ user }, use, info) => {
      const site = await startReleaseServer({
        api: info.project.use.baseURL ?? "",
        config: `export default { apiBase: "/api", auth: { mode: "dev", user: "${user}" } };`,
        release: { version: "one" },
      });
      await use(site);
      await site.close();
    },
    // Relative URLs in the shared helpers go to the release, not to tetsu-local.
    baseURL: async ({ site }, use) => use(site.url),
    page: async ({ page }, use) => {
      /** @type {string[]} */
      const problems = [];
      page.on("pageerror", (err) => problems.push(err.message));
      await use(page);
      expect(problems, "uncaught errors in the page").toEqual([]);
    },
  })
);

/** Open the app and wait until this release is saved on the "phone".
 * @param {import("@playwright/test").Page} page */
async function install(page) {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => null));
}

/** The release whose files the page is running. @param {import("@playwright/test").Page} page */
const runningVersion = (page) =>
  page.evaluate(async () => (await import(`${location.origin}/js/core/version.js`)).APP_VERSION);

/** @param {import("@playwright/test").Page} page */
const cacheNames = (page) => page.evaluate(() => caches.keys());

/** Ask for a new release now, rather than waiting for the browser to.
 * @param {import("@playwright/test").Page} page */
const lookForUpdate = (page) =>
  page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    await reg.update();
  });

/** @param {import("@playwright/test").Page} page */
const updateWaiting = (page) =>
  page.evaluate(async () => (await navigator.serviceWorker.ready).waiting !== null);

/** @param {import("@playwright/test").Page} page */
const pending = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("tetsu.pending.v1") ?? "[]"));

test("a whole workout works with no network, and saves when the network returns", async ({
  page,
  context,
}, info) => {
  await install(page);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/offline-home-${info.project.name}.png` });

  await startWithExercise(page, "lateral raise", NAME);
  await weightInput(page, 1).fill("50");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { name: "Saved offline." })).toBeVisible();
  await expect(page.getByText("Stats will appear when you're back online.")).toBeVisible();

  // Closing and reopening the app before the signal returns changes nothing.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Saved offline." })).toBeVisible();
  expect(await pending(page)).toHaveLength(1);
  await page.screenshot({ path: `test-results/offline-summary-${info.project.name}.png` });

  await context.setOffline(false);
  await expect(page.getByText("Saved ✓", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".volume")).toHaveText("500 lb");
  expect(await pending(page)).toEqual([]);
});

test("reloading offline in the middle of a workout restores every row and check", async ({
  page,
  context,
}) => {
  await install(page);
  await startWithExercise(page, "lateral raise", NAME);
  await weightInput(page, 1).fill("102.5");
  await repsInput(page, 1).fill("13");
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Add set" }).click();
  const before = await page.evaluate(() => localStorage.getItem("tetsu.active.v1"));

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
  await expect(weightInput(page, 1)).toHaveValue("102.5");
  await expect(repsInput(page, 1)).toHaveValue("13");
  await expect(checkButton(page, 1)).toHaveAttribute("aria-pressed", "true");
  await expect(weightInput(page, 2)).toHaveValue("102.5");
  await expect(checkButton(page, 2)).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate(() => localStorage.getItem("tetsu.active.v1"))).toBe(before);
});

test("How to works with no network, even the first time it is tapped", async ({
  page,
  context,
}) => {
  await install(page);
  await context.setOffline(true);
  await page.reload();
  await startWithExercise(page, "lateral raise", NAME);
  await page.getByRole("button", { name: `How to do ${NAME}` }).click();
  await expect(page.locator(".card .how-to li").first()).toBeVisible();
});

test("a signal too weak to answer delays opening by one short wait, not one per file", async ({
  page,
  site,
}) => {
  await install(page);
  await page.reload(); // now running from the saved release
  site.stall(true);
  const started = Date.now();
  await page.reload({ waitUntil: "commit" });
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  const tookMs = Date.now() - started;
  // index.html waits 3 s; config.js must not wait another 3.
  expect(tookMs).toBeGreaterThan(2_500);
  expect(tookMs).toBeLessThan(5_500);
});

test("a new release is offered on Home and one tap switches to it, whole", async ({
  page,
  site,
}, info) => {
  await install(page);
  await page.reload();
  expect(await runningVersion(page)).toBe("one");
  await expect(page.getByText("Update available.")).toBeHidden();

  site.publish({ version: "two" });
  await lookForUpdate(page);
  await expect(page.getByText("Update available.")).toBeVisible();
  // Still the old release until the person says so, even across a reload.
  await page.reload();
  expect(await runningVersion(page)).toBe("one");

  const reload = page.getByRole("button", { name: "Reload" });
  await expect(reload).toBeInViewport({ ratio: 1 });
  expect((await reload.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/update-banner-${info.project.name}.png` });

  await Promise.all([page.waitForEvent("load"), reload.click()]);
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  expect(await runningVersion(page)).toBe("two");
  expect(await cacheNames(page)).toEqual(["tetsu-two"]);
  await expect(page.getByText("Update available.")).toBeHidden();
});

test("an update that arrives mid-workout stays quiet until the workout is finished", async ({
  page,
  site,
}) => {
  await install(page);
  await startWithExercise(page, "lateral raise", NAME);
  site.publish({ version: "two" });
  await lookForUpdate(page);
  await expect.poll(() => updateWaiting(page)).toBe(true);

  const banner = page.getByText("Update available.");
  await expect(banner).toBeHidden();
  await page.reload();
  await expect(checkButton(page, 1)).toBeVisible();
  await expect(banner).toBeHidden();
  await page.goto("/#/"); // Home, with the workout still in progress
  await expect(page.getByRole("link", { name: "Resume workout" })).toBeVisible();
  await expect(banner).toBeHidden();

  await page.getByRole("link", { name: "Resume workout" }).click();
  await checkButton(page, 1).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(banner).toBeVisible();
});

test("tapping Reload does nothing once another tab has a workout in progress", async ({
  page,
  context,
  site,
}) => {
  await install(page);
  await page.reload();
  site.publish({ version: "two" });
  await lookForUpdate(page);
  const banner = page.getByText("Update available.");
  await expect(banner).toBeVisible();

  const other = await context.newPage();
  await startWithExercise(other, "lateral raise", NAME);
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(banner).toBeHidden();
  expect(await updateWaiting(page)).toBe(true);
});

test("a release that is only half uploaded is never installed, so the old one still opens offline", async ({
  page,
  context,
  site,
}) => {
  await install(page);
  // The new main.js needs an export the old modules don't have: mixing the two would not start.
  site.publish({
    version: "two",
    files: { "js/main.js": 'import { brandNew } from "./core/routes.js"; brandNew();' },
    missing: ["js/core/routes.js"],
  });
  await lookForUpdate(page).catch(() => {}); // some browsers reject when the install fails
  await expect
    .poll(() =>
      page.evaluate(async () => (await navigator.serviceWorker.ready).installing === null),
    )
    .toBe(true);
  expect(await updateWaiting(page)).toBe(false);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  expect(await runningVersion(page)).toBe("one");
});

test("neither API replies nor a sign-in code are ever saved in the cache", async ({ page }) => {
  await install(page);
  await page.goto("/?code=secret-code&state=xyz");
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await page.evaluate(() => fetch("/api/health").then((r) => r.json()));

  const urls = await page.evaluate(async () => {
    const all = [];
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) all.push(req.url);
    }
    return all;
  });
  expect(urls.length).toBeGreaterThan(40);
  expect(urls.filter((u) => u.includes("/api/") || u.includes("?"))).toEqual([]);
});

test("the local dev copy has no service worker, so an edited file shows on the next reload", async ({
  page,
}, info) => {
  await page.goto(info.project.use.baseURL ?? "");
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  const registered = () =>
    page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
  expect(await registered()).toBe(0);
  // One left over from trying a stamped copy on the same port is removed again.
  await page.evaluate(() => navigator.serviceWorker.register("sw.js").then(() => null));
  await page.reload();
  await expect.poll(registered).toBe(0);
});

test("a signed-out visitor to a shared link gets no service worker; on any other page they do", async ({
  page,
}) => {
  await page.route("**/config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: 'export default { apiBase: "/api", auth: { mode: "cognito", domain: "auth.test.example.com", clientId: "c", redirectUri: "http://127.0.0.1/" } };',
    }),
  );
  const registered = () =>
    page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
  await page.goto("/#/share/0193d2c4-7a10-7000-8000-000000000999");
  await expect(page.getByText("This link doesn't work.")).toBeVisible();
  await page.waitForTimeout(500); // registering would have happened by now
  expect(await registered()).toBe(0);
  expect(await cacheNames(page)).toEqual([]);

  await page.goto("/?again#/login");
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  await expect.poll(registered).toBe(1);
});
