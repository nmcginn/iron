import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createApi } from "../../web/js/io/api.js";
import { AUTH_KEYS, createAuth } from "../../web/js/io/auth.js";
import { createStore } from "../../web/js/io/store.js";

const CONFIG = {
  apiBase: "/api",
  auth: {
    mode: "cognito",
    domain: "tetsu-1a2b.auth.us-east-1.amazoncognito.com",
    clientId: "client123",
    redirectUri: "https://tetsu.example.com/",
  },
};
const TOKEN_URL = "https://tetsu-1a2b.auth.us-east-1.amazoncognito.com/oauth2/token";

/** @param {RequestInit | undefined} init @returns {string | undefined} */
function bearerOf(init) {
  const headers = /** @type {Record<string, string> | undefined} */ (init?.headers);
  return headers?.Authorization;
}

function memoryStorage() {
  const data = new Map();
  return {
    data,
    getItem: (/** @type {string} */ k) => data.get(k) ?? null,
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => void data.set(k, String(v)),
    removeItem: (/** @type {string} */ k) => void data.delete(k),
  };
}

/**
 * A fake Cognito. `replies` are consumed in order; a `null` reply is a dropped connection.
 * @param {({status: number, body?: any} | null)[]} replies
 */
function fakeCognito(replies) {
  /** @type {{url: string, body: string}[]} */
  const calls = [];
  /** @type {typeof fetch} */
  const fetchFn = async (url, init) => {
    calls.push({ url: String(url), body: String(init?.body) });
    const reply = replies.shift();
    if (!reply) throw new TypeError("Failed to fetch");
    return /** @type {Response} */ (
      /** @type {unknown} */ ({ status: reply.status, json: async () => reply.body ?? {} })
    );
  };
  return { fetchFn, calls };
}

/** @param {Record<string, any>} [over] */
function setup(over = {}) {
  const storage = memoryStorage();
  const clock = 1_000_000;
  /** @type {string[]} */
  const visited = [];
  const cleaned = [0];
  const cognito = fakeCognito(over.replies ?? []);
  let search = over.search ?? "";
  const auth = createAuth({
    config: CONFIG,
    storage,
    fetch: cognito.fetchFn,
    now: () => clock,
    randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => i + 1),
    sha256: async (d) => new Uint8Array(createHash("sha256").update(d).digest()),
    search: () => search,
    goTo: (url) => void visited.push(url),
    cleanUrl: () => {
      cleaned[0]++;
      search = "";
    },
    online: () => over.online ?? true,
  });
  return {
    auth,
    storage,
    visited,
    cleaned,
    calls: cognito.calls,
    now: () => clock,
  };
}

/** @param {ReturnType<typeof setup>} s @param {number} expiresInMs */
function signedInState(s, expiresInMs, access = "old-access") {
  s.storage.setItem(
    AUTH_KEYS.tokens,
    JSON.stringify({
      access_token: access,
      refresh_token: "refresh-1",
      expires_at_ms: s.now() + expiresInMs,
    }),
  );
}

const OK = (/** @type {string} */ access) => ({
  status: 200,
  body: { access_token: access, expires_in: 3600 },
});

test("sign_in_goes_to_google_via_cognito_with_a_pkce_challenge_and_remembers_the_flow", async () => {
  const s = setup();
  await s.auth.signIn();
  const url = new URL(s.visited[0] ?? "");
  assert.equal(url.origin, "https://tetsu-1a2b.auth.us-east-1.amazoncognito.com");
  assert.equal(url.pathname, "/oauth2/authorize");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("identity_provider"), "Google");
  const flow = JSON.parse(s.storage.getItem(AUTH_KEYS.flow) ?? "null");
  assert.equal(url.searchParams.get("state"), flow.state);
  // The challenge is the SHA-256 of the stored verifier, so the exchange can prove it.
  assert.equal(
    url.searchParams.get("code_challenge"),
    createHash("sha256").update(flow.verifier).digest("base64url"),
  );
});

test("tapping_sign_in_while_offline_says_so_and_stays_in_the_app", async () => {
  const s = setup({ online: false });
  const result = await s.auth.signIn();
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, /offline.*safe on this phone/);
  assert.deepEqual(s.visited, []);
  assert.equal(s.storage.getItem(AUTH_KEYS.flow), null);
});

test("the_callback_exchanges_the_code_stores_tokens_and_strips_the_query", async () => {
  const s = setup({
    replies: [{ status: 200, body: { access_token: "A", refresh_token: "R", expires_in: 3600 } }],
  });
  await s.auth.signIn();
  const flow = JSON.parse(s.storage.getItem(AUTH_KEYS.flow) ?? "null");
  // A fresh page load after the round trip; only storage carries over.
  const back = setup({
    replies: [{ status: 200, body: { access_token: "A", refresh_token: "R", expires_in: 3600 } }],
    search: `?code=the-code&state=${flow.state}`,
  });
  back.storage.setItem(AUTH_KEYS.flow, JSON.stringify(flow));
  assert.deepEqual(await back.auth.handleCallback(), { ok: true });
  assert.equal(back.cleaned[0], 1);
  assert.equal(back.calls[0]?.url, TOKEN_URL);
  assert.match(back.calls[0]?.body ?? "", /grant_type=authorization_code/);
  assert.match(back.calls[0]?.body ?? "", /code=the-code/);
  assert.match(back.calls[0]?.body ?? "", new RegExp(`code_verifier=${flow.verifier}`));
  assert.deepEqual(JSON.parse(back.storage.getItem(AUTH_KEYS.tokens) ?? "null"), {
    access_token: "A",
    refresh_token: "R",
    expires_at_ms: back.now() + 3_600_000,
  });
  assert.equal(back.storage.getItem(AUTH_KEYS.flow), null, "the flow is single-use");
  assert.equal(back.auth.isSignedIn(), true);
});

test("a_callback_with_the_wrong_state_is_refused_and_never_reaches_cognito", async () => {
  const s = setup({ search: "?code=c&state=forged" });
  s.storage.setItem(AUTH_KEYS.flow, JSON.stringify({ state: "real", verifier: "v" }));
  const result = await s.auth.handleCallback();
  assert.equal(result?.ok, false);
  assert.match(/** @type {{message: string}} */ (result).message, /didn't match/);
  assert.equal(s.calls.length, 0);
  assert.equal(s.auth.isSignedIn(), false);
  assert.equal(s.cleaned[0], 1, "the code is still taken out of the address bar");
});

test("a_callback_with_no_flow_in_progress_is_refused", async () => {
  const s = setup({ search: "?code=c&state=whatever" });
  assert.equal((await s.auth.handleCallback())?.ok, false);
  assert.equal(s.calls.length, 0);
});

test("an_invite_only_refusal_from_cognito_is_shown_as_it_arrived", async () => {
  const s = setup({
    search:
      "?error=invalid_request&error_description=PreSignUp+failed+with+error+This+Tetsu+is+invite-only.+Ask+the+owner+to+add+your+email..",
  });
  const result = await s.auth.handleCallback();
  assert.equal(result?.ok, false);
  assert.match(
    /** @type {{message: string}} */ (result).message,
    /This Tetsu is invite-only\. Ask the owner to add your email\./,
  );
  assert.equal(s.calls.length, 0);
});

test("a_token_exchange_that_cannot_reach_cognito_says_so_and_stays_signed_out", async () => {
  const s = setup({ replies: [null], search: "?code=c&state=st" });
  s.storage.setItem(AUTH_KEYS.flow, JSON.stringify({ state: "st", verifier: "v" }));
  const result = await s.auth.handleCallback();
  assert.match(/** @type {{message: string}} */ (result).message, /Couldn't reach sign-in/);
  assert.equal(s.auth.isSignedIn(), false);
});

test("a_token_exchange_cognito_refuses_says_to_try_again", async () => {
  const s = setup({
    replies: [{ status: 400, body: { error: "invalid_grant" } }],
    search: "?code=c&state=st",
  });
  s.storage.setItem(AUTH_KEYS.flow, JSON.stringify({ state: "st", verifier: "v" }));
  const result = await s.auth.handleCallback();
  assert.match(/** @type {{message: string}} */ (result).message, /refused.*try again/i);
});

test("an_ordinary_load_is_not_a_callback_and_changes_nothing", async () => {
  const s = setup({ search: "?x=1" });
  assert.equal(await s.auth.handleCallback(), null);
  assert.equal(s.cleaned[0], 0);
});

test("a_token_with_plenty_of_time_left_is_used_without_calling_cognito", async () => {
  const s = setup();
  signedInState(s, 3_600_000);
  assert.deepEqual(await s.auth.getAccessToken(), { token: "old-access" });
  assert.equal(s.calls.length, 0);
});

test("a_token_expiring_within_five_minutes_is_refreshed_first_keeping_the_refresh_token", async () => {
  const s = setup({ replies: [OK("new-access")] });
  signedInState(s, 60_000);
  assert.deepEqual(await s.auth.getAccessToken(), { token: "new-access" });
  assert.equal(
    s.calls[0]?.body,
    "grant_type=refresh_token&client_id=client123&refresh_token=refresh-1",
  );
  const stored = JSON.parse(s.storage.getItem(AUTH_KEYS.tokens) ?? "null");
  assert.equal(stored.refresh_token, "refresh-1");
  assert.equal(stored.access_token, "new-access");
});

test("two_callers_at_once_share_one_refresh", async () => {
  const s = setup({ replies: [OK("new-access")] });
  signedInState(s, 1000);
  const [a, b] = await Promise.all([s.auth.getAccessToken(), s.auth.getAccessToken()]);
  assert.deepEqual(a, { token: "new-access" });
  assert.deepEqual(b, { token: "new-access" });
  assert.equal(s.calls.length, 1);
});

test("a_refresh_that_cannot_reach_cognito_keeps_the_tokens_and_still_uses_one_that_has_not_expired", async () => {
  const s = setup({ replies: [null] });
  signedInState(s, 60_000);
  assert.deepEqual(await s.auth.getAccessToken(), { token: "old-access" });
  assert.equal(s.auth.isSignedIn(), true);
});

test("an_expired_token_that_cannot_be_refreshed_offline_is_unavailable_not_signed_out", async () => {
  const s = setup({ replies: [null] });
  signedInState(s, -1000);
  assert.deepEqual(await s.auth.getAccessToken(), { token: null, why: "unavailable" });
  assert.equal(s.auth.isSignedIn(), true, "offline must never sign anyone out");
});

test("a_cognito_outage_is_treated_like_offline", async () => {
  const s = setup({ replies: [{ status: 503 }] });
  signedInState(s, -1000);
  assert.equal((await s.auth.getAccessToken()).token, null);
  assert.equal(s.auth.isSignedIn(), true);
});

test("a_refresh_token_cognito_rejects_signs_the_person_out", async () => {
  const s = setup({ replies: [{ status: 400, body: { error: "invalid_grant" } }] });
  signedInState(s, 1000);
  assert.deepEqual(await s.auth.getAccessToken(), { token: null, why: "signed_out" });
  assert.equal(s.auth.isSignedIn(), false);
  assert.equal(s.storage.getItem(AUTH_KEYS.tokens), null);
});

test("corrupt_auth_json_means_signed_out_and_does_not_throw", async () => {
  const s = setup();
  for (const bad of ["{not json", "null", '{"access_token":1}', "[]"]) {
    s.storage.setItem(AUTH_KEYS.tokens, bad);
    assert.equal(s.auth.isSignedIn(), false, bad);
    assert.deepEqual(await s.auth.getAccessToken(), { token: null, why: "signed_out" });
  }
});

test("storage_that_refuses_writes_still_signs_in_for_this_visit", async () => {
  const s = setup({
    replies: [{ status: 200, body: { access_token: "A", refresh_token: "R", expires_in: 3600 } }],
    search: "?code=c&state=st",
  });
  s.storage.setItem(AUTH_KEYS.flow, JSON.stringify({ state: "st", verifier: "v" }));
  s.storage.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  assert.deepEqual(await s.auth.handleCallback(), { ok: true });
  assert.deepEqual(await s.auth.getAccessToken(), { token: "A" });
});

test("sign_out_drops_the_tokens_but_never_the_active_workout_or_the_pending_queue", async () => {
  const s = setup();
  signedInState(s, 3_600_000);
  const store = createStore(s.storage, { warn() {} });
  const workout = {
    id: "w1",
    started_at: "2026-12-18T17:00:00Z",
    ended_at: "2026-12-18T18:00:00Z",
    notes: "",
    exercises: [{ exercise_id: "0007", sets: [{ weight_lb: 25, reps: 10 }] }],
  };
  store.enqueuePending(workout);
  store.saveActive({ id: "w2", started_at: "2026-12-19T17:00:00Z", notes: "", exercises: [] });
  s.auth.signOut();
  assert.equal(s.auth.isSignedIn(), false);
  assert.match(
    s.visited[0] ?? "",
    /^https:\/\/tetsu-1a2b\.auth\.[^/]+\/logout\?client_id=client123&logout_uri=/,
  );
  assert.equal(store.loadPending().length, 1);
  assert.equal(store.loadActive()?.id, "w2");
});

test("dev_mode_never_handles_a_callback_even_if_the_url_looks_like_one", async () => {
  const cognito = fakeCognito([]);
  const auth = createAuth({
    config: { auth: { mode: "dev", user: "dev:me" } },
    storage: memoryStorage(),
    fetch: cognito.fetchFn,
    search: () => "?code=c&state=s",
  });
  assert.equal(await auth.handleCallback(), null);
  assert.equal(cognito.calls.length, 0);
});

// ---- the API client on top of auth ----

/**
 * @param {ReturnType<typeof setup>} s
 * @param {number[]} statuses what the API answers, in order
 */
function apiOver(s, statuses) {
  /** @type {(string | undefined)[]} */
  const sent = [];
  /** @type {typeof fetch} */
  const fetchFn = async (_url, init) => {
    sent.push(bearerOf(init));
    const status = statuses.shift() ?? 200;
    return /** @type {Response} */ (
      /** @type {unknown} */ ({ status, json: async () => ({ ok: true }) })
    );
  };
  return { api: createApi({ fetch: fetchFn, config: CONFIG, auth: s.auth }), sent };
}

test("an_api_call_sends_the_bearer_token_from_auth", async () => {
  const s = setup();
  signedInState(s, 3_600_000);
  const { api, sent } = apiOver(s, [200]);
  assert.equal((await api.getStats()).ok, true);
  assert.deepEqual(sent, ["Bearer old-access"]);
});

test("an_expiring_token_is_refreshed_before_the_api_call_is_made", async () => {
  const s = setup({ replies: [OK("new-access")] });
  signedInState(s, 30_000);
  const { api, sent } = apiOver(s, [200]);
  await api.getStats();
  assert.equal(s.calls.length, 1);
  assert.deepEqual(sent, ["Bearer new-access"]);
});

test("a_401_is_refreshed_once_and_the_call_retried_with_the_new_token", async () => {
  const s = setup({ replies: [OK("new-access")] });
  signedInState(s, 3_600_000);
  const { api, sent } = apiOver(s, [401, 200]);
  assert.equal((await api.getStats()).ok, true);
  assert.deepEqual(sent, ["Bearer old-access", "Bearer new-access"]);
});

test("a_401_then_a_rejected_refresh_reports_sign_in_needed_and_calls_the_api_only_once", async () => {
  const s = setup({ replies: [{ status: 400, body: { error: "invalid_grant" } }] });
  signedInState(s, 3_600_000);
  const { api, sent } = apiOver(s, [401]);
  const res = await api.getStats();
  assert.equal(res.ok === false && res.error.kind, "auth");
  assert.equal(res.ok === false && res.error.status, 401);
  assert.equal(sent.length, 1);
  assert.equal(s.auth.isSignedIn(), false);
});

test("a_401_that_survives_a_good_refresh_signs_out_instead_of_looping", async () => {
  const s = setup({ replies: [OK("new-access")] });
  signedInState(s, 3_600_000);
  const { api, sent } = apiOver(s, [401, 401]);
  const res = await api.getStats();
  assert.equal(res.ok === false && res.error.status, 401);
  assert.equal(sent.length, 2);
  assert.equal(s.auth.isSignedIn(), false);
});

test("a_401_while_cognito_is_unreachable_is_a_retry_not_a_sign_out", async () => {
  const s = setup({ replies: [null] });
  signedInState(s, 3_600_000);
  const { api } = apiOver(s, [401]);
  const res = await api.getStats();
  assert.equal(res.ok === false && res.error.kind, "offline");
  assert.equal(s.auth.isSignedIn(), true);
});

test("an_api_call_while_signed_out_makes_no_request_and_asks_for_sign_in", async () => {
  const s = setup();
  const { api, sent } = apiOver(s, []);
  const res = await api.putWorkout({ id: "w1" });
  assert.equal(res.ok === false && res.error.status, 401);
  assert.deepEqual(sent, []);
});

test("dev_mode_still_sends_the_dev_bearer_and_never_refreshes", async () => {
  const s = setup();
  /** @type {(string | undefined)[]} */
  const sent = [];
  /** @type {typeof fetch} */
  const fetchFn = async (_u, init) => {
    sent.push(bearerOf(init));
    return /** @type {Response} */ (
      /** @type {unknown} */ ({ status: 401, json: async () => ({}) })
    );
  };
  const api = createApi({
    fetch: fetchFn,
    config: { apiBase: "/api", auth: { mode: "dev", user: "dev:me" } },
    auth: s.auth,
  });
  await api.getStats();
  assert.deepEqual(sent, ["Bearer dev:me"]);
  assert.equal(s.calls.length, 0);
});

test("opening_a_shared_workout_never_sends_reads_or_changes_the_sign_in", async () => {
  for (const [status, ok] of /** @type {[number | null, boolean][]} */ ([
    [200, true],
    [401, false],
    [404, false],
    [500, false],
    [null, false],
  ])) {
    /** @type {{url: string, init: RequestInit | undefined}[]} */
    const sent = [];
    /** @type {typeof fetch} */
    const fetchFn = async (url, init) => {
      sent.push({ url: String(url), init });
      if (status === null) throw new TypeError("Failed to fetch");
      return /** @type {Response} */ (
        /** @type {unknown} */ ({ status, json: async () => ({ error: "x" }) })
      );
    };
    const touched = () => assert.fail("the public page used the session");
    const auth = { getAccessToken: touched, refresh: touched, invalidate: touched };
    for (const config of [CONFIG, { apiBase: "/api", auth: { mode: "dev", user: "dev:me" } }]) {
      const res = await createApi({ fetch: fetchFn, config, auth }).getShared("a/b");
      assert.equal(res.ok, ok, `${status}`);
      if (!res.ok) assert.equal(res.error.status, status);
    }
    assert.deepEqual(
      sent.map((s) => s.url),
      ["/api/shared/a%2Fb", "/api/shared/a%2Fb"],
      "asked once each, with no retry behind the visitor's back",
    );
    for (const { init } of sent) assert.equal(bearerOf(init), undefined);
  }
});

test("turning_a_link_on_and_off_is_a_signed_in_put_and_delete_with_no_body", async () => {
  const s = setup();
  signedInState(s, 3_600_000);
  /** @type {unknown[]} */
  const sent = [];
  /** @type {typeof fetch} */
  const fetchFn = async (url, init) => {
    sent.push([init?.method, url, bearerOf(init), init?.body]);
    return /** @type {Response} */ (/** @type {unknown} */ ({ status: 204 }));
  };
  const api = createApi({ fetch: fetchFn, config: CONFIG, auth: s.auth });
  assert.equal((await api.shareWorkout("w1")).ok, true);
  assert.equal((await api.unshareWorkout("w1")).ok, true);
  assert.deepEqual(sent, [
    ["PUT", "/api/workouts/w1/share", "Bearer old-access", undefined],
    ["DELETE", "/api/workouts/w1/share", "Bearer old-access", undefined],
  ]);
});

test("dev_mode_counts_as_having_access_though_it_holds_no_tokens", () => {
  const s = setup();
  assert.equal(s.auth.hasAccess(), false);
  signedInState(s, 3_600_000);
  assert.equal(s.auth.hasAccess(), true);
  const dev = createAuth({ config: { auth: { mode: "dev" } }, storage: memoryStorage() });
  assert.equal(dev.isSignedIn(), false);
  assert.equal(dev.hasAccess(), true);
});

test("the_session_survives_a_token_refresh_and_changes_when_someone_else_signs_in", async () => {
  const s = setup({ replies: [OK("new-access")] });
  assert.equal(s.auth.session(), null);
  signedInState(s, 3_600_000);
  const mine = s.auth.session();
  assert.ok(mine);
  await s.auth.refresh();
  assert.equal((await s.auth.getAccessToken()).token, "new-access");
  assert.equal(s.auth.session(), mine);
  // Another tab signs someone in, which this one only sees in storage.
  s.storage.setItem(
    AUTH_KEYS.tokens,
    JSON.stringify({ access_token: "a", refresh_token: "refresh-2", expires_at_ms: 9e12 }),
  );
  assert.notEqual(s.auth.session(), mine);
  assert.ok(s.auth.session());
});

test("who is signed in comes from the token, and is unknown when it can't be read", () => {
  const { auth, storage } = setup();
  const claims = Buffer.from(JSON.stringify({ sub: "alice-sub", n: "??>>" })).toString("base64url");
  const keep = (/** @type {string} */ access_token) =>
    storage.setItem(
      AUTH_KEYS.tokens,
      JSON.stringify({ access_token, refresh_token: "r", expires_at_ms: 9_000_000 }),
    );
  assert.equal(auth.person(), null);
  keep(`h.${claims}.s`);
  assert.equal(auth.person(), "alice-sub");
  for (const bad of ["opaque", "h.%%%.s", `h.${Buffer.from("{}").toString("base64url")}.s`]) {
    keep(bad);
    assert.equal(auth.person(), null, bad);
  }
});
