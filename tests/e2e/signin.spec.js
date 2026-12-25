// Browser sign-in (M11). Cognito never gets a real request: its three endpoints are stubbed
// with page.route. The access token the stub hands out is the dev bearer for this test's
// user, so the real local server accepts it and the API calls land for real.

import { expect, noHorizontalScroll, openMenu, test } from "./fixtures.js";

const COGNITO = "auth.test.example.com";

/** @param {string} baseURL */
function cognitoConfig(baseURL) {
  const redirectUri = `${baseURL}/`;
  return `export default { apiBase: "/api", auth: { mode: "cognito", domain: "${COGNITO}", clientId: "client123", redirectUri: "${redirectUri}" } };`;
}

/**
 * Cognito stubs. Hands out `user` as the access token. `refresh` decides what a refresh gets.
 * @param {import("@playwright/test").Page} page
 * @param {{baseURL: string, user: string, refresh?: "ok" | "rejected"}} opts
 */
async function stubCognito(page, { baseURL, user, refresh = "ok" }) {
  /** @type {{authorize: URLSearchParams[], token: URLSearchParams[], logout: number}} */
  const seen = { authorize: [], token: [], logout: 0 };
  await page.route("**/config.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: cognitoConfig(baseURL) }),
  );
  await page.route(`https://${COGNITO}/oauth2/authorize*`, (route) => {
    const params = new URL(route.request().url()).searchParams;
    seen.authorize.push(params);
    return route.fulfill({
      status: 302,
      headers: { location: `${baseURL}/?code=the-code&state=${params.get("state")}` },
    });
  });
  await page.route(`https://${COGNITO}/oauth2/token`, (route) => {
    const body = new URLSearchParams(route.request().postData() ?? "");
    seen.token.push(body);
    const cors = { "access-control-allow-origin": "*" };
    if (body.get("grant_type") === "refresh_token" && refresh === "rejected") {
      return route.fulfill({ status: 400, headers: cors, json: { error: "invalid_grant" } });
    }
    return route.fulfill({
      status: 200,
      headers: cors,
      json: {
        access_token: user,
        refresh_token: "refresh-2",
        id_token: "unused",
        expires_in: 3600,
      },
    });
  });
  await page.route(`https://${COGNITO}/logout*`, (route) => {
    seen.logout += 1;
    return route.fulfill({ status: 302, headers: { location: `${baseURL}/` } });
  });
  return seen;
}

/**
 * Put things in localStorage before the app's first line runs, once per tab (so a sign-out
 * isn't undone by the next page load).
 * @param {import("@playwright/test").Page} page
 * @param {Record<string, unknown>} entries values may use "$NOW+<ms>" inside expires_at_ms
 */
async function seed(page, entries) {
  await page.addInitScript((items) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    for (const [key, value] of Object.entries(items)) {
      const v = /** @type {any} */ (value);
      if (v && typeof v.expires_in_ms === "number") {
        localStorage.setItem(
          key,
          JSON.stringify({
            access_token: v.access_token,
            refresh_token: v.refresh_token,
            expires_at_ms: Date.now() + v.expires_in_ms,
          }),
        );
      } else {
        localStorage.setItem(key, JSON.stringify(v));
      }
    }
  }, entries);
}

/** @param {string} id */
const workout = (id) => ({
  id,
  started_at: "2026-12-18T17:00:00Z",
  ended_at: "2026-12-18T17:30:00Z",
  notes: "",
  exercises: [{ exercise_id: "0007", sets: [{ weight_lb: 100, reps: 10 }] }],
});

/** @param {import("@playwright/test").Page} page @param {string} key */
const stored = (page, key) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), key);

test("signed out, the app shows one Sign in with Google button and nothing else to tap", async ({
  page,
  baseURL,
  user,
}, info) => {
  await stubCognito(page, { baseURL: baseURL ?? "", user });
  await page.goto("/");
  await expect(page).toHaveURL(/#\/login$/);
  const button = page.getByRole("button", { name: "Sign in with Google" });
  await expect(button).toBeVisible();
  expect(await page.getByRole("button").count()).toBe(1);
  const box = await button.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(48);
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/signin-login-${info.project.name}.png` });
});

test("tapping sign in while offline explains itself instead of leaving the app", async ({
  page,
  context,
  baseURL,
  user,
}) => {
  await stubCognito(page, { baseURL: baseURL ?? "", user });
  await page.goto("/");
  const button = page.getByRole("button", { name: "Sign in with Google" });
  await expect(button).toBeVisible();
  await context.setOffline(true);
  await button.click();
  await expect(page.getByRole("alert")).toContainText("You're offline.");

  await context.setOffline(false);
  await button.click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
});

test("signing in sends S256 PKCE to Google, exchanges the code and strips it from the address bar", async ({
  page,
  baseURL,
  user,
}, info) => {
  const seen = await stubCognito(page, { baseURL: baseURL ?? "", user });
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Google" }).click();

  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  expect(seen.authorize).toHaveLength(1);
  const authorize = seen.authorize[0];
  expect(authorize?.get("code_challenge_method")).toBe("S256");
  expect(authorize?.get("identity_provider")).toBe("Google");
  expect(authorize?.get("client_id")).toBe("client123");
  expect(authorize?.get("redirect_uri")).toBe(`${baseURL}/`);

  expect(seen.token).toHaveLength(1);
  expect(seen.token[0]?.get("grant_type")).toBe("authorization_code");
  expect(seen.token[0]?.get("code")).toBe("the-code");
  // The verifier hashes to the challenge Google was given: that is what PKCE proves.
  const verifier = seen.token[0]?.get("code_verifier") ?? "";
  const digest = await page.evaluate(async (v) => {
    const bytes = new TextEncoder().encode(v);
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return btoa(String.fromCharCode(...hash))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }, verifier);
  expect(digest).toBe(authorize?.get("code_challenge"));

  const url = new URL(page.url());
  expect(url.search).toBe("");
  expect(await stored(page, "tetsu.auth.v1")).toMatchObject({
    access_token: user,
    refresh_token: "refresh-2",
  });
  expect(await stored(page, "tetsu.auth-flow.v1")).toBeNull();
  await openMenu(page);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.screenshot({ path: `test-results/signin-home-${info.project.name}.png` });
});

test("a callback whose state doesn't match is rejected with a readable error", async ({
  page,
  baseURL,
  user,
}, info) => {
  const seen = await stubCognito(page, { baseURL: baseURL ?? "", user });
  await seed(page, { "tetsu.auth-flow.v1": { state: "real", verifier: "v" } });
  await page.goto("/?code=stolen&state=forged");
  await expect(page).toHaveURL(/#\/login$/);
  await expect(page.getByRole("alert")).toContainText("didn't match");
  await expect(page.getByRole("alert")).toContainText("try again");
  expect(seen.token).toHaveLength(0);
  expect(await stored(page, "tetsu.auth.v1")).toBeNull();
  expect(new URL(page.url()).search).toBe("");
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/signin-mismatch-${info.project.name}.png` });
});

test("the invite-only refusal from the pre-sign-up check is shown as it arrived", async ({
  page,
  baseURL,
  user,
}) => {
  await stubCognito(page, { baseURL: baseURL ?? "", user });
  await page.goto(
    "/?error=invalid_request&error_description=PreSignUp+failed+with+error+This+Tetsu+is+invite-only.+Ask+the+owner+to+add+your+email..",
  );
  await expect(page.getByRole("alert")).toContainText(
    "This Tetsu is invite-only. Ask the owner to add your email.",
  );
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
});

test("a token about to expire is refreshed before the API call that needs it", async ({
  page,
  baseURL,
  user,
}) => {
  const seen = await stubCognito(page, { baseURL: baseURL ?? "", user });
  await seed(page, {
    "tetsu.auth.v1": {
      access_token: "about-to-expire",
      refresh_token: "refresh-1",
      expires_in_ms: 60_000,
    },
  });
  /** @type {(string | undefined)[]} */
  const bearers = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/api/stats")) bearers.push(req.headers().authorization);
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await expect.poll(() => bearers.length).toBeGreaterThan(0);

  expect(seen.token).toHaveLength(1);
  expect(seen.token[0]?.get("grant_type")).toBe("refresh_token");
  expect(seen.token[0]?.get("refresh_token")).toBe("refresh-1");
  expect(bearers).toEqual([`Bearer ${user}`]);
  // The refresh reply has no refresh token of its own here, but ours did: it is kept.
  expect(await stored(page, "tetsu.auth.v1")).toMatchObject({ access_token: user });
});

test("a 401 and a failed refresh land on sign-in with the pending queue intact, and signing in saves it", async ({
  page,
  baseURL,
  user,
  request,
}, info) => {
  const seen = await stubCognito(page, { baseURL: baseURL ?? "", user, refresh: "rejected" });
  await seed(page, {
    "tetsu.auth.v1": {
      access_token: "stale",
      refresh_token: "refresh-1",
      expires_in_ms: 3_600_000,
    },
    "tetsu.pending.v1": [
      {
        id: "0193d2c4-7a10-7000-8000-000000000001",
        workout: workout("0193d2c4-7a10-7000-8000-000000000001"),
      },
    ],
  });
  // The server only turns the stale token away; a fresh one goes through to the real API.
  await page.route("**/api/**", (route) =>
    route.request().headers().authorization === "Bearer stale"
      ? route.fulfill({ status: 401, json: { message: "Unauthorized" } })
      : route.continue(),
  );

  await page.goto("/");
  await expect(page).toHaveURL(/#\/login$/);
  expect(seen.token.map((b) => b.get("grant_type"))).toEqual(["refresh_token"]);
  expect(await stored(page, "tetsu.auth.v1")).toBeNull();
  expect(await stored(page, "tetsu.pending.v1")).toHaveLength(1);
  await expect(page.getByText("1 workout is waiting to save")).toContainText("safe on this phone");
  await noHorizontalScroll(page);
  await page.screenshot({ path: `test-results/signin-queue-${info.project.name}.png` });

  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await expect.poll(() => stored(page, "tetsu.pending.v1")).toEqual([]);
  const stats = await request.get("/api/stats", { headers: { Authorization: `Bearer ${user}` } });
  expect((await stats.json()).workouts).toBe(1);
});

test("signed out with a workout in progress, the app never bounces you away from it", async ({
  page,
  baseURL,
  user,
}) => {
  await stubCognito(page, { baseURL: baseURL ?? "", user });
  await seed(page, {
    "tetsu.active.v1": {
      id: "w-active",
      started_at: "2026-12-19T17:00:00Z",
      notes: "",
      exercises: [{ exercise_id: "0007", sets: [{ weight_lb: 25, reps: 10, done: false }] }],
    },
  });
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Resume workout" })).toBeVisible();
  await page.getByRole("link", { name: "Resume workout" }).click();
  await expect(page).toHaveURL(/#\/workout$/);
  await expect(page.getByRole("button", { name: "Finish" })).toBeVisible();
});

test("signed out part-way through an edit, the edit stays; saving it queues it and asks for sign-in", async ({
  page,
  baseURL,
  user,
}) => {
  await stubCognito(page, { baseURL: baseURL ?? "", user });
  const id = "0193d2c4-7a10-7000-8000-000000000001";
  await seed(page, {
    "tetsu.editing.v1": {
      id,
      started_at: "2026-12-19T17:00:00Z",
      ended_at: "2026-12-19T18:00:00Z",
      notes: "",
      exercises: [{ exercise_id: "0007", sets: [{ weight_lb: 25, reps: 10, done: true }] }],
      changed: true,
    },
  });
  await page.goto(`/#/history/${id}/edit`);
  await expect(page.getByRole("heading", { name: "Edit workout" })).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/#\/login$/);
  await expect(page.getByText("1 workout is waiting to save.")).toBeVisible();
  const queue = await page.evaluate(() => localStorage.getItem("tetsu.pending.v1"));
  expect(JSON.parse(queue ?? "[]")[0].id).toBe(id);
});

test("signing out keeps the workout in progress and the save queue, and returns to sign-in", async ({
  page,
  baseURL,
  user,
}) => {
  const seen = await stubCognito(page, { baseURL: baseURL ?? "", user });
  await seed(page, {
    "tetsu.auth.v1": { access_token: user, refresh_token: "refresh-1", expires_in_ms: 3_600_000 },
    "tetsu.pending.v1": [
      {
        id: "0193d2c4-7a10-7000-8000-000000000001",
        workout: workout("0193d2c4-7a10-7000-8000-000000000001"),
      },
    ],
  });
  // Keep the queue from draining so there is something to still be there afterwards.
  await page.route("**/api/workouts/*", (route) =>
    route.fulfill({ status: 500, json: { error: "x" } }),
  );
  await page.goto("/");
  await openMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  expect(seen.logout).toBe(1);
  expect(await stored(page, "tetsu.auth.v1")).toBeNull();
  expect(await stored(page, "tetsu.pending.v1")).toHaveLength(1);
});

test("corrupt sign-in data in storage means signed out, not a crash", async ({
  page,
  baseURL,
  user,
}) => {
  await stubCognito(page, { baseURL: baseURL ?? "", user });
  await page.addInitScript(() => localStorage.setItem("tetsu.auth.v1", "{nope"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
});

test("someone else signing in on this phone never gets the last person's workouts", async ({
  page,
  baseURL,
  user,
  request,
}) => {
  /** @param {string} name what Cognito's access token looks like, as far as the app reads it */
  const token = (name) => `h.${Buffer.from(JSON.stringify({ sub: name })).toString("base64url")}.s`;
  const [alice, bob] = [`${user}-alice`, `${user}-bob`];
  /** @param {string} name */
  const workoutsOf = async (name) => {
    const res = await request.get("/api/stats", { headers: { Authorization: `Bearer ${name}` } });
    return (await res.json()).workouts;
  };
  // The local server knows dev users, not tokens, so translate on the way.
  await page.route("**/api/**", (route) => {
    const bearer = route.request().headers().authorization ?? "";
    const { sub } = JSON.parse(Buffer.from(bearer.split(".")[1] ?? "", "base64url").toString());
    return route.continue({
      headers: { ...route.request().headers(), authorization: `Bearer ${sub}` },
    });
  });
  const signIn = page.getByRole("button", { name: "Sign in with Google" });
  const start = page.getByRole("button", { name: "Start workout" });

  await stubCognito(page, { baseURL: baseURL ?? "", user: token(alice) });
  await page.goto("/");
  await signIn.click();
  await expect(start).toBeVisible();
  const id = "0193d2c4-7a10-7000-8000-000000000001";
  // Finished with no signal, and signed out before it could save.
  await page.evaluate((item) => localStorage.setItem("tetsu.pending.v1", JSON.stringify([item])), {
    id,
    workout: workout(id),
  });
  await openMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();

  await stubCognito(page, { baseURL: baseURL ?? "", user: token(bob) });
  const synced = page.waitForResponse("**/api/stats");
  await signIn.click();
  await expect(start).toBeVisible();
  await synced;
  expect(await stored(page, "tetsu.pending.v1")).toBeNull();
  expect(await workoutsOf(bob)).toBe(0);
  await openMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();

  await stubCognito(page, { baseURL: baseURL ?? "", user: token(alice) });
  await signIn.click();
  await expect.poll(() => workoutsOf(alice)).toBe(1);
  expect(await workoutsOf(bob)).toBe(0);
});
