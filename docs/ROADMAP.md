# Roadmap

This is the backlog for the nightly loop. Tasks are in priority order. Take the first unchecked task whose **Needs** have all merged and that is not waiting on an open question.

Tasks are written so a smaller model can complete each one in a night. They name the files, the function signatures and the tests. `docs/PLAN.md` holds the shared contracts (data shapes, API, rules). When a task says "per PLAN § X", read that section; it is part of the task. If a task contradicts PLAN, PLAN wins. Say so in the PR.

A task is done when its acceptance criteria hold, tests cover them, and `make check` passes. In the same PR, move the task to **Done** as one line naming what landed and its decision numbers. The PR and `docs/DECISIONS.md` hold the detail, so this file stays short.

If a task is larger than one PR, land the smallest **complete** slice: one the maintainer would see as a finished change. Tick nothing, and split the rest into new tasks here. Split only at a seam, meaning a surface this PR does not touch, or a decision the maintainer should make first. An entry that exists only because the last change stopped short of the bar in `CLAUDE.md` is unfinished work, not a follow-up. It belongs in the PR that raised it.

---

## Status

Update this at the end of every session.

- Current: M0 to M14 and M16 to M18 are done. With `make run` a person can start a workout, pick exercises (a front and back muscle map lights up as they are added), log sets, finish and see a summary with records, a comparison to their best, a fun equivalent and the map of what was worked, with local-first saving and retry. It installs to the home screen and opens, logs and finishes a workout with no network. Past workouts can be listed, viewed, edited, deleted and repeated, and one can be shared by a public link that works signed out and shows a muscle-map card in chats. Tetsu is deployed on AWS since 2026-12-23 (D35): the backend (`tetsu-lambda` on DynamoDB, `tetsu-presignup`), Google sign-in through Cognito with the invite-only refusal, and hosting all work on the real site. Every merge to `master` that passes CI now deploys (`AUTO_DEPLOY` is on), so `master` is production. Not yet: custom exercises (M15).
- Next up: M15, the last scheduled task.
- Waiting on review: M18 (link previews, branch `claude/keen-darwin-wwqt4p`).
- Maintainer to-dos. None of these block the loop:
  - Confirm the two smoke-test items not yet reported (`docs/DEPLOY.md` step 7): a second workout's summary compares against the first, and a set logged with the network off survives a reload.
  - After M17 deploys, share a workout and open the link in a private window (`docs/DEPLOY.md` step 7). It is the first real test of the open route and its throttle.
  - After M18 deploys, send a shared link in the chat apps you use and check the card appears (`docs/DEPLOY.md` step 7). No test here can do that.
  - Try the installed app on a real phone, which no test here can do (`docs/DEPLOY.md` step 7, the two items about a phone and a later deploy).
  - Make sure the routine's cloud environment allows `registry.opentofu.org`, which `tofu init` needs.

## Open questions for the maintainer

Questions the loop could not answer without guessing at behaviour, architecture or the plan. Each names the task it blocks. When the maintainer answers, record the answer in `docs/DECISIONS.md`, add a *Decided* note to the task, and delete the question here.

- (none open.)

---

## Open

### M15: Custom exercises

- [ ] **Users can create their own exercises (name, equipment group, primary and secondary regions) and use them like catalog exercises.**
  *Needs:* M6, M8, M17. *Decided:* this comes after sharing (D38).

  - Server: the three custom-exercise routes in PLAN § API, `tetsu-core` validation, `DynamoStore` item marshalling (`CUSTOMEX#<id>`, JSON string `exercise`) with a round-trip test beside the workout and stats ones in `dynamo.rs`, `CustomExercise { id: "c_<uuid>", name: 1–60 chars, equipment: group, primary: 1+ regions, secondary: regions, minus primary }`, and `MemoryStore`/`DynamoStore` support. Store them under `CUSTOMEX#`.
  - Client:
    - Custom exercises are fetched on start and cached in `tetsu.settings.v1`, then merged into the catalog for search, the muscle map and the summary.
    - The picker gets a **New exercise** button (shown when a search has no results, and in a footer).
    - The form has a name field, equipment chips and a region multi-select drawn as a tappable body map.
  - Shared workouts: a visitor doesn't have the owner's custom exercises. Add `custom_exercises` to `SharedWorkout` (PLAN § API) with only the ones that workout uses, read with one extra `BatchGetItem` that is skipped when there are none. The share screen adds them to its own lookup, never to the visitor's cached exercises. A deleted one shows as "Deleted exercise".
  - Link previews (M18): `Card::describe` takes the same `custom_exercises`, so their names and muscles reach the card too. Until then it leaves out exercises it doesn't know. Barlow Condensed is built in with Latin letters only; check what a name in another script does.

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
- **M16: Muscle map on the summary screen.** The end-of-workout summary shows what was worked ("Worked: Chest. Also: …"), and `ui/summary-body.js` now draws the summary for any screen, ready for M17 (D39).
- **M17: Share a workout by public link.** Share, Send, Copy and Stop on the summary and history detail, the signed-out `#/share/<id>` page, the three sharing routes with their own `SharedWorkout` reply, and a throttled public route in `infra/app` (D38, D40).
- **M18: Link previews.** Shared links are now `/s/<id>`, which chat apps show as a card: the muscle map, a headline when one was earned, and the muscles in its place when not. New pure crate `tetsu-card`, `preview.rs`, `make card-data`, and two throttled open routes (D41).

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
