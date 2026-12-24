# Roadmap

This is the backlog for the nightly loop. Tasks are in priority order. Take the first unchecked task whose **Needs** have all merged and that is not waiting on an open question.

Tasks are written so a smaller model can complete each one in a night. They name the files, the function signatures and the tests. `docs/PLAN.md` holds the shared contracts (data shapes, API, rules). When a task says "per PLAN § X", read that section; it is part of the task. If a task contradicts PLAN, PLAN wins. Say so in the PR.

A task is done when its acceptance criteria hold, tests cover them, and `make check` passes. In the same PR, move the task to **Done** as one line naming what landed and its decision numbers. The PR and `docs/DECISIONS.md` hold the detail, so this file stays short.

If a task is larger than one PR, land the smallest **complete** slice: one the maintainer would see as a finished change. Tick nothing, and split the rest into new tasks here. Split only at a seam, meaning a surface this PR does not touch, or a decision the maintainer should make first. An entry that exists only because the last change stopped short of the bar in `CLAUDE.md` is unfinished work, not a follow-up. It belongs in the PR that raised it.

---

## Status

Update this at the end of every session.

- Current: M0 to M14 are done. With `make run` a person can start a workout, pick exercises (a front and back muscle map lights up as they are added), log sets, finish and see a summary with records, a comparison to their best and a fun equivalent, with local-first saving and retry. It installs to the home screen and opens, logs and finishes a workout with no network. Past workouts can be listed, viewed, edited, deleted and repeated. Tetsu is deployed on AWS since 2026-12-23 (D35): the backend (`tetsu-lambda` on DynamoDB, `tetsu-presignup`), Google sign-in through Cognito with the invite-only refusal, and hosting all work on the real site. Every merge to `master` that passes CI now deploys (`AUTO_DEPLOY` is on), so `master` is production. Not yet: the muscle map on the summary (M16), share links (M17), custom exercises (M15).
- Next up: M16, then M17 (together, issue #22), then M15. The maintainer put sharing ahead of custom exercises (D38).
- Open PRs waiting on review: none from the loop.
- Maintainer to-dos. None of these block the loop:
  - Confirm the two smoke-test items not yet reported (`docs/DEPLOY.md` step 7): a second workout's summary compares against the first, and a set logged with the network off survives a reload.
  - Try the installed app on a real phone, which no test here can do (`docs/DEPLOY.md` step 7, last two items).
  - Make sure the routine's cloud environment allows `registry.opentofu.org`, which `tofu init` needs.

## Open questions for the maintainer

Questions the loop could not answer without guessing at behaviour, architecture or the plan. Each names the task it blocks. When the maintainer answers, record the answer in `docs/DECISIONS.md`, add a *Decided* note to the task, and delete the question here.

- (none open.)

---

## Open

### M16: Muscle map on the summary screen

- [ ] **The end-of-workout summary shows the front and back muscle map, lit for the exercises just done.**
  *Needs:* M6, M7. First half of issue #22. M17 reuses what this builds.

  - `web/js/core/summary-view.js`: add `exerciseIds: string[]` to `SummaryView`, taken from `summary.per_exercise` in order. `isSummaryView` requires it.
  - `web/js/io/store.js`: the cached shape changed, so the key becomes `tetsu.summary.v2`. No migration function is needed: this is a `sessionStorage` convenience copy (D30), so a v1 value is ignored and the summary is fetched again. Say so in a comment.
  - `web/js/core/muscles.js`: `describeLoad(load, verb = "Working")`, so the summary can say "Worked: Chest, Triceps. Also: Front delts." The workout screen and picker keep "Working".
  - `web/js/ui/bodymap.js`: `createBodyMapPanel({ verb })` passes it through.
  - New `web/js/ui/summary-body.js`: `createSummaryBody({ byId })` returns `{ el, update(view), destroy() }`. Move the drawing out of `mountSummary` into it: headline, count-up volume, comparison, totals, fun line, map, records, firsts and exercises. `ui/summary.js` keeps what belongs to the owner: the banner, saving, offline and failed states, the "Saved ✓" line and **Done**. M17 draws the share screen with the same function, so the two can't drift apart.
  - The map sits after the fun line and before Records. Build the panel **once per visit**. The summary redraws on every sync event, and a redraw may only toggle classes, never rebuild the SVG (priority 3).
  - `muscleLoad(view.exerciseIds, byId)` decides the colours. If the result is empty (no exercise is in the catalog), leave the whole panel out rather than show an unlit body.
  - Add the new module to `PRECACHE` in `web/sw.js` (`tests/js/pwa.test.js` checks) and to `docs/ARCHITECTURE.md`.

  *Acceptance:*
  - Node: `summaryViewModel` keeps exercise order in `exerciseIds`. A cached view without `exerciseIds`, a leftover v1 key and corrupt JSON all read as "nothing cached". `describeLoad` with each verb.
  - Playwright at 380 and 1280 px: finishing a workout with one chest exercise lights `chest` as primary on the summary, and the caption says "Worked". Reloading the summary shows the same map. A sync event while the summary is open keeps the same SVG node. No horizontal scroll at 320 px.
  - The existing count-up, reduced-motion, saving and offline summary tests still pass unchanged.
  - The PR description says "Part of #22" and uses no closing keyword, because the issue stays open until M17 ships.

### M17: Share a workout by public link

- [ ] **The owner of a saved workout can turn on a link that anyone can open, signed in or not, to see that workout's stats and muscle map.**
  *Needs:* M8, M9, M11, M13, M14, M16. Contracts: PLAN § Sharing, § API and § Storage. *Decided:* D38.

  Ship the server, infra and both screens in one PR. A public route with no screen, or a Share button with no page behind it, is not a complete change.

  **Server** (`crates/tetsu-api`)
  - `store.rs`, four `Store` methods, in both stores:
    - `get_workout_with_share(user, id) -> Option<(StoredWorkout, bool)>`: one `BatchGetItem`. Unprocessed keys are an error, as in `load`, never "not shared".
    - `put_share(user, id) -> Result<(), StoreError>`: `Conflict` when another account holds the item.
    - `delete_share(user, id) -> Result<(), StoreError>`: a failed condition is `Ok`.
    - `get_shared(id) -> Option<StoredWorkout>`: the share item, then that owner's workout. `None` if either is missing.
  - `dynamo.rs`: key, item and condition builders as pure functions with tests beside the existing ones. Use expression attribute names, so `owner` can't collide with a reserved word. Match the exact conditional-check error: throttling must stay a 500 and never read as "already shared" or "nothing to delete".
  - `routes.rs`: the three routes and `shared` on `GET /api/workouts/{id}`.
    - `get_shared` does not take `UserId`.
    - It returns its own `SharedWorkout` struct. Never serialise `Workout` or `StoredWorkout` here, so a field added to them later can't leak.
    - A malformed id must not use `parse_id`'s 400. It gets the same 404 as any other dead link.
    - The 409 for sharing needs its own message, because `ApiError::Conflict` talks about saving.
    - `Cache-Control: no-store` goes on the 200, the 404 and the 500.

  **Infra** (`infra/app`)
  - `api.tf`: a route `GET /api/shared/{id}` with `authorization_type = "NONE"`. It is GET only. `ANY /api/{proxy+}` keeps its JWT authorizer, which also covers `/api/workouts/{id}/share`.
  - The stage gets `route_settings` for that route: 2 requests per second, burst 10. The table has 5 RCU for everyone, and a popular or abused link must not use up what saves need. The stage must depend on the route, or the first apply fails because the route key doesn't exist yet.
  - No new service, table, index or IAM action. The role already has every item action this needs.

  **Client: sharing**
  - `core/routes.js`: a `share` screen for `/share/<id>` and `sharePath(id)`. A pure `shareUrl(base, id)` builds the full link. The caller passes `location.origin + location.pathname`.
  - `io/api.js`: `shareWorkout(id)`, `unshareWorkout(id)` and `getShared(id)`. `getShared` never reads, refreshes, sends or invalidates a token, even for someone signed in, so an expired session can't break a public page.
  - New `ui/share-panel.js`, used by the summary and history detail screens:
    - **Share** turns the link on, then opens a panel with the link, **Send link**, **Copy link** and **Stop sharing**. The panel says "Anyone with this link can see this workout's stats. Your notes stay private."
    - Send and Copy are a second tap on purpose. Safari can refuse the share sheet and the clipboard when they open after a network wait. Don't merge them into the first tap.
    - **Send link** uses `navigator.share` and is hidden where that doesn't exist. Closing the share sheet (`AbortError`) is not an error. If copying fails, the link is still on screen as selectable text, and the message says to copy it from there.
    - **Stop sharing** needs no confirmation: it deletes nothing, and sharing again restores the same link.
    - Failures say what happened and what to do, for example "Couldn't share. You're offline. Try again when you have a signal." The panel shows the link as on or off only after the server has answered.
  - History detail reads `shared` from the reply and shows "Shared" with the panel's controls when it is on. The summary screen always starts from **Share**, which is safe to repeat.
  - No Share on a workout that is still queued, refused, or has an edit waiting to save.

  **Client: the shared page** (new `ui/share.js`)
  - The workout's date as the heading, in the visitor's locale and time zone, then `createSummaryBody` from M16. No "Saved ✓", banner, Edit or Repeat. Someone signed in gets a **Done** link to Home. A signed-out visitor gets no sign-in prompt, because sign-in is invite-only. Dev mode counts as signed in: `auth.isSignedIn()` only looks for Cognito tokens, so it is false there.
  - `summaryViewModel` takes a `voice: "owner" | "visitor"` option, default `"owner"`, because the current words address the owner. For a visitor: the headline is "New volume record!" or "Workout complete"; the comparison says "Matched their best (…)" or "72% of their best (…)"; with no previous best it says "Nothing to compare against yet."
  - Messages are written for a visitor and never say "your workout is safe on this phone":
    - 404: "This link doesn't work. The workout may have been deleted, or its owner stopped sharing it."
    - Offline: "You're offline. Connect to the internet and try again."
    - 429 or 5xx: "Couldn't load this workout right now. Try again in a minute."
    - The last two come with a **Try again** button.
  - `core/tokens.js`: `mustSignIn` returns false for `/share/<id>`.
  - `main.js`: don't register the service worker when a signed-out visitor opens a shared link. They came to read one page, not to install an app. Someone signed in keeps it, and signing in reloads the page, which registers it then. Put the decision in `core/updates.js`.
  - The page never writes to `localStorage` or to the summary cache.
  - Add the new modules to `PRECACHE` in `web/sw.js`.

  *Acceptance:*
  - API tests, through the real router:
    - Sharing twice is 204 both times and leaves one item. Unsharing twice is 204 both times.
    - Another user can't share, unshare or learn anything about your workout. A second user who saves a workout with the same id gets 409 on share, and your link still shows your workout.
    - The public reply's top-level keys are exactly `started_at` and `summary`. A workout with distinctive notes never has them, or the user id, in the response text.
    - Malformed, unknown, never shared, unshared and deleted ids give byte-identical 404 bodies.
    - An edit shows up in the shared page. `shared` is correct before sharing, after sharing and after unsharing.
    - `every_route_but_health_needs_a_user` becomes `every_route_but_health_and_shared_needs_a_user`, and covers both new signed-in routes. The public route answers in both auth modes with no user.
  - Dynamo: item round trip, both conditions, and throttling mapped to a backend error on each path.
  - `tofu test`: the open routes are exactly health and shared, the shared route is GET only, and its throttle is 2 and 10. Rename `health_is_open_and_everything_else_needs_a_token` to match.
  - Node: the visitor wording for every comparison branch (record, tie, 99.6%, no previous best), `shareUrl`, the route, `mustSignIn`, the service-worker decision, and that `getShared` sends no `Authorization` and never calls `refresh` or `invalidate`.
  - Playwright, 380 and 1280 px:
    - Finish a workout, share it, then open the link in a **fresh browser context in cognito mode with no tokens**. The stats and lit map appear, with no redirect to sign-in.
    - After Stop sharing, the same link shows the dead-link message.
    - A visitor with their own workout in progress opens a link, goes back, and every row and ✓ is as it was.
    - Offline, a 500 then a success, copying the link, a refused clipboard, and a browser with no `navigator.share`.
  - Docs: `docs/ARCHITECTURE.md`, and a smoke test in `docs/DEPLOY.md` step 7: share a workout, open the link in a private window, stop sharing, reload.
  - The PR description includes "Closes #22", so merging it closes the issue.

### M15: Custom exercises

- [ ] **Users can create their own exercises (name, equipment group, primary and secondary regions) and use them like catalog exercises.**
  *Needs:* M6, M8, M17. *Decided:* this comes after sharing (D38).

  - Server: the three custom-exercise routes in PLAN § API, `tetsu-core` validation, `DynamoStore` item marshalling (`CUSTOMEX#<id>`, JSON string `exercise`) with a round-trip test beside the workout and stats ones in `dynamo.rs`, `CustomExercise { id: "c_<uuid>", name: 1–60 chars, equipment: group, primary: 1+ regions, secondary: regions, minus primary }`, and `MemoryStore`/`DynamoStore` support. Store them under `CUSTOMEX#`.
  - Client:
    - Custom exercises are fetched on start and cached in `tetsu.settings.v1`, then merged into the catalog for search, the muscle map and the summary.
    - The picker gets a **New exercise** button (shown when a search has no results, and in a footer).
    - The form has a name field, equipment chips and a region multi-select drawn as a tappable body map.
  - Shared workouts: a visitor doesn't have the owner's custom exercises. Add `custom_exercises` to `SharedWorkout` (PLAN § API) with only the ones that workout uses, read with one extra `BatchGetItem` that is skipped when there are none. The share screen adds them to its own lookup, never to the visitor's cached exercises. A deleted one shows as "Deleted exercise".

  *Acceptance:* API tests for the custom routes (validation, isolation between users, delete keeps workouts readable). Playwright: create "Titan Belt Squat" with quads primary, it appears in search, adding it lights quads, finishing gives a summary showing its name. A signed-out visitor to that workout's shared link sees the name and lit quads, and the reply holds none of the owner's other custom exercises. `make check` passes.

---

## Done

- **M0: Bootstrap the toolchain.** Cargo workspace with `/api/health`, `web/` skeleton, dev-only npm tooling, `infra/app` skeleton, `make check` and CI un-gated (D3, D18).
- **M1: Workout domain and records.** `tetsu-core` validates workouts and computes volume, Epley, stats, summaries and `Stats::rebuild_before`, with sentence-named tests and a proptest (D19, D20, D21).
- **M2: Exercise catalog.** `tools/build-catalog.mjs` + `catalog-lib.mjs` generate the committed `web/data/` (1,046 exercises, 189 KiB), `core/regions.js` holds the 17 regions, `make catalog`, and `THIRD_PARTY_NOTICES.md` (D22).
- **M3: HTTP API over an in-memory store.** `/api/stats` and `/api/workouts` routes with dev and API Gateway auth, `MemoryStore` and an atomic `Store::commit`; `make run` now has a working backend (D23).
- **M4: Client workout state.** Pure `core/` workout actions, `uuid7`, `search`, `format`, `backoff`, plus the `io/store.js` localStorage adapter with corrupt-data and full-storage handling (D24).

- **M5: Workout UI vertical slice.** Hash router and `main.js` boot, Home/workout/picker/summary-placeholder screens, `io/api.js` + `io/sync.js` (retry queue, 4xx kept as failed), `core/pending.js`, e2e at 380 and 1280 px for flow, pre-fill, reload, 500-then-200 and offline finish (D25).
- **M6: Muscle map.** Vendored front/back polygons, pure `core/muscles.js` (`muscleLoad`, `describeLoad`), class-toggling `ui/bodymap.js`, shown on the workout screen and in the picker with a hover/focus preview (D29).
- **M7: End-of-workout summary.** `core/fun.js` and `core/summary-view.js`, the full `ui/summary.js` (records, comparison, firsts, per-exercise, count-up with reduced-motion skip) and a sessionStorage view cache that `sync` invalidates (D30).
- **M8: DynamoDB store and Lambda.** `DynamoStore` (transactional commit, pure marshalling and request builders), the `tetsu-lambda` entrypoint, the `tetsu-presignup` allowlist trigger, `make lambda` (D26).
- **M9: OpenTofu bootstrap, data, compute, API.** `infra/bootstrap` (state bucket, GitHub OIDC deploy role pinned to `master`, permissions boundary) and `infra/app` (provisioned 5/5 table, both arm64 Lambdas, 14-day logs, HTTP API with open health and JWT proxy routes), `tofu test` for both, the `infra-guard` JS test, and `make infra-check` over both stacks (D27).
- **M10: OpenTofu: Cognito with Google, and hosting.** `infra/app` adds the ESSENTIALS user pool (Google only, pre-sign-up allowlist wired), the `tetsu-web` PKCE client, a private S3 bucket behind CloudFront with `/api/*` uncached to the HTTP API, and a us-east-1 ACM certificate; the authorizer now validates this pool and client (D31).
- **M11: Browser sign-in.** `core/pkce.js` and `core/tokens.js`, `io/auth.js` (callback, refresh, sign out), a 401 gets one refresh then sign-in with the queue kept, `#/login`, and a workout in progress is never bounced (D32).

- **M12: Deploy workflow and runbook.** `.github/workflows/deploy.yml` (CI-gated on `master`, `first_pass` for the first apply, generated `web/config.js`, S3 sync, invalidation), `docs/DEPLOY.md`, and `tools/write-config*.mjs`, with tests tying the workflow, runbook and `.tf` names together (D33).
- **M13: History.** `#/history` (paged on scroll), `#/history/<id>` with Edit, Delete and Repeat, the last 3 workouts on Home, edits in their own storage slot, `core/routes.js`, `core/history-view.js`, and a queue fix so an edit made during a save is never dropped (D36).
- **M14: Installable, offline PWA.** `manifest.webmanifest`, the plate icon and `tools/render-icons.mjs`, `sw.js` with one cache per release, `core/updates.js` + `io/updates.js` + the "Update available" banner, `tools/write-version.mjs` in the deploy, and offline and update e2e tests against a stamped release (D37).

---

## Ideas, not yet scheduled

The loop never starts these on its own. The maintainer moves one into **Open** to schedule it.

- Stats dashboard: volume per week, per-region weekly sets, exercise progress charts (e1RM over time).
- kg display toggle (storage stays lb).
- Rest timer that auto-starts when a set is checked.
- Warm-up set flag, excluded from volume and records.
- Titan resistance mode per set (standard, eccentric, chains, …), with records per mode.
- Named templates and routines.
- CSV and JSON export of all data.
- Exercise instructions panel (instructions.json is already generated in M2).
- Plate and weight suggestions ("last time 3×10 at 100, try 105").
- Light theme.
- Sign in with Apple.
