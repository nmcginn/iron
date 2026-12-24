# Roadmap

This is the backlog for the nightly loop. Tasks are in priority order. Take the first unchecked task whose **Needs** have all merged and that is not waiting on an open question.

Tasks are written so a smaller model can complete each one in a night. They name the files, the function signatures and the tests. `docs/PLAN.md` holds the shared contracts (data shapes, API, rules). When a task says "per PLAN § X", read that section; it is part of the task. If a task contradicts PLAN, PLAN wins. Say so in the PR.

A task is done when its acceptance criteria hold, tests cover them, and `make check` passes. In the same PR, move the task to **Done** as one line naming what landed and its decision numbers. The PR and `docs/DECISIONS.md` hold the detail, so this file stays short.

If a task is larger than one PR, land the smallest **complete** slice: one the maintainer would see as a finished change. Tick nothing, and split the rest into new tasks here. Split only at a seam, meaning a surface this PR does not touch, or a decision the maintainer should make first. An entry that exists only because the last change stopped short of the bar in `CLAUDE.md` is unfinished work, not a follow-up. It belongs in the PR that raised it.

---

## Status

Update this at the end of every session.

- Current: the MVP is done and live. M0 to M18 have merged, and every merge to `master` that passes CI deploys (`AUTO_DEPLOY` is on), so `master` is production. A person can log a workout with or without a signal, see a summary with records and a muscle map, make their own exercises, go back over past workouts, and share one by a public link.
- Next up: M19 (rest timer and Settings), then M20 to M26 in order. The maintainer chose these seven features on 2026-12-24 (D43).
- Waiting on review: none from the loop.
- Maintainer to-dos. None of these block the loop. M15 to M18 are deployed, so all of them can be done now:
  - Confirm the two smoke-test items not yet reported (`docs/DEPLOY.md` step 7): a second workout's summary compares against the first, and a set logged with the network off survives a reload.
  - Share a workout and open the link in a private window (`docs/DEPLOY.md` step 7). It is the first real test of the open route and its throttle.
  - Send a shared link in the chat apps you use and check the card appears (`docs/DEPLOY.md` step 7). No test here can do that.
  - Make an exercise on one phone and check it appears on another signed in to the same account (`docs/DEPLOY.md` step 7). It is the first use of those items in the real table.
  - Try the installed app on a real phone, which no test here can do (`docs/DEPLOY.md` step 7, the two items about a phone and a later deploy).
  - Make sure the routine's cloud environment allows `registry.opentofu.org`, which `tofu init` needs.

## Open questions for the maintainer

Questions the loop could not answer without guessing at behaviour, architecture or the plan. Each names the task it blocks. When the maintainer answers, record the answer in `docs/DECISIONS.md`, add a *Decided* note to the task, and delete the question here.

- (none open.)

---

## Open

Seven features the maintainer picked on 2026-12-24 (D43): first what helps during a workout, then what helps between them. The contracts are in PLAN, in the sections each task names.

Every task here also does these, so they aren't repeated below:

- Add new files to `PRECACHE` in `web/sw.js` and to `docs/ARCHITECTURE.md`.
- Add a smoke test to `docs/DEPLOY.md` step 7 for anything a test here can't prove.
- Keep `web/css/app.css` under 15 KB. It was 11.4 KB when these were planned, and all eight tasks share what is left. Reuse existing classes first. If a task can't fit, ask an open question; don't raise the cap.
- Check every new screen and control at 320, 380 and 1280 px.

### M19: Rest timer and a Settings screen

- [ ] **Ticking a set starts a rest countdown, and a Settings screen says how long it is or turns it off.**
  *Needs:* nothing open. Contracts: PLAN § Rest timer, § Settings.

  - New `web/js/core/prefs.js`: `DEFAULT_PREFS`, `REST_CHOICES_S` and `prefsFrom(value)`, which reads each field on its own and falls back to that field's default.
  - New `web/js/core/rest.js`, with time passed in:
    - `startRest({ workoutId, now, restS })` returns the stored shape, or `null` when `restS` is 0.
    - `extendRest(rest, addS, now)` counts from now if the rest is already over.
    - `restView(rest, { workoutId, now })` returns `{ state: "running" | "over", seconds } | null`. `null` for another workout, or 10 minutes after it ended. Never more than the full length, so a clock that jumped back can't show an hour.
    - `isRest(value)`.
  - `web/js/io/store.js`: `tetsu.prefs.v1` and `tetsu.rest.v1`, each with load and save, and clear for rest. Neither needs a `-corrupt` copy.
  - `web/js/ui/workout.js`: after the ticked set is **on disk**, start the rest. Failing to store a rest is quiet and never blocks or delays the ✓. Unticking a set, Finish and Discard clear it. Nothing happens while editing a past workout.
  - New `web/js/ui/rest-bar.js`: a bar stuck to the bottom of the workout screen with the countdown, **+30 s** and **Skip**. It must not move the cards when it appears. It updates its own text and never repaints the rows.
  - New `web/js/ui/settings.js`, route `#/settings` in `core/routes.js`, and a **Settings** link on Home. The rest choices are chips.

  *Acceptance:*
  - Node: every branch of `restView`, including exactly 0 s left, another workout's rest and a clock that went backwards. Corrupt, partly valid and missing prefs.
  - Playwright, using `page.clock`:
    - ✓ starts 1:30. After 90 s it says the rest is over. +30 s and Skip work. A second ✓ starts again from the full length.
    - A reload mid-rest carries on at the right second, and every row and ✓ is as it was.
    - With rest off, no bar appears. Unticking removes it. It never appears while editing.
    - The ✓ of the next set stays where it was when the bar appears, and typing in a weight field isn't interrupted by a tick of the timer.
    - With storage failing only for `tetsu.rest.v1`, the set is still saved and no error shows.
  - The bar's buttons are at least 48 px tall and the countdown at least 20 px.

### M20: Exercise instructions

- [ ] **A "How to" button in the picker and on the workout card shows an exercise's steps.**
  *Needs:* nothing open. Contracts: PLAN § Exercise instructions.

  - `web/js/io/catalog.js`: `loadInstructions()`, returning `{ ok: true, value } | { ok: false, message }`. It fetches `data/instructions.json` once per visit and remembers a success, never a failure. Nothing loads it before the first tap, because it is about 500 KB.
  - New `web/js/ui/how-to.js`: the button and the panel it opens in place, with loading, failed (**Try again**) and loaded states. Both screens use it.
  - `web/js/ui/picker.js`: beside the result, in the place custom exercises have **Edit**. Tapping it never adds the exercise. Results stay one tap to pick.
  - `web/js/ui/workout.js`: on the line with the equipment, not among the move and remove buttons, which already fill the row at 380 px. An open panel stays open when cards are rebuilt (add set, reorder).
  - Custom and deleted exercises get no button. Neither does an id with no steps.

  *Acceptance:*
  - Node: `loadInstructions` fetches once for two calls, tries again after a failure, and treats a malformed file as a failure.
  - Playwright: steps show in both places. Opening them in the picker leaves the workout unchanged. The file isn't requested until the first tap. A failed load followed by **Try again** works. It works offline with the installed release. ✓ and typing still work with a panel open.
  - The picker's search test still passes under 16 ms, and drawing a page of 60 results isn't visibly slower.

### M21: Show weights in kilograms

- [ ] **A setting shows and takes weights in kilograms everywhere in the app. Storage and the API stay in pounds.**
  *Needs:* M19 (Settings). Contracts: PLAN § Units and numbers.

  - `web/js/core/prefs.js`: `unit: "lb" | "kg"`, default `"lb"`.
  - `web/js/core/format.js`: `lbToUnit(weightLb, unit)` and `unitToLb(value, unit)`. `formatWeight` and `formatVolume` take `unit` as a **required** second argument, so `tsc` finds every caller.
  - `web/js/core/workout.js`: `weightStep(equipment, unit)`, and `nudgeWeight(weightLb, delta, equipment, unit)`, which steps in the unit shown and returns pounds.
  - `summaryViewModel` and the `history-view.js` functions take `unit`. The cached summary holds finished text, so changing the unit clears it: add `clearSummaryViews()` to the store.
  - The workout screen's inputs, unit labels and `aria-label`s follow the unit.
  - **Showing a weight never changes it.** Only typing or stepping writes, and only to the row touched, plus the rows that follow it (D12).
  - The shared page uses the visitor's own setting, which it reads and never writes. The link-preview card stays in pounds, because the server doesn't know the setting.

  *Acceptance:*
  - Node: every value from 0 to 453.5 kg in 0.1 steps comes back the same after going to stored pounds and back. The 1,000 lb limit holds for a value typed in kilograms. Steps for cable and for the rest, in both units. 102.3 lb.
  - Playwright: switch to kg, log a set at 100 kg, and the API receives 220.5 lb. Opening, focusing and leaving a field without typing sends the original pounds. The summary, history, detail and shared page all show kg. Switching back shows the same pounds as before. Changing the unit mid-workout keeps every row and ✓.
  - `grep` finds no hard-coded `lb` unit text left in `web/js/ui`.

### M22: Named routines

- [ ] **People can name a list of exercises, like "Push day", and start it from Home in one tap.**
  *Needs:* nothing open. Contracts: PLAN § Routines, § API, § Storage.

  **Server**
  - `crates/tetsu-core/src/routine.rs`: `Routine` and `validate_routine()`, with messages like the ones in `custom.rs`.
  - `store.rs`: `list_routines`, `put_routine` and `delete_routine`, in both stores. `routes.rs`: the three routes, following the custom-exercise handlers. No infra change: `ANY /api/{proxy+}` already covers them.

  **Client**
  - Routines sync exactly as custom exercises do. **Move the shared part out rather than copying it:** `core/synced-list.js` (add, remove, mark saved, take the server's list) and `io/synced-list.js` (one request at a time, backoff, refused ids). `custom-exercises.js` in both folders then uses them, and its tests must pass unchanged. `tetsu.settings.v1` keeps its shape.
  - `core/routines.js`: `buildRoutine`, `routineFrom(workout, { id, name })`, move and remove, `isRoutines`. Starting one uses the existing `repeatFrom`.
  - `store.js`: `tetsu.routines.v1`.
  - `core/routes.js`: `#/routine/<id>`, `#/routine/<id>/add` and `#/routine/<id>/add/<exerciseId>`. `needsLogin` treats them like any other screen.
  - New `ui/routine-form.js`: name, exercises with up, down and remove, **Add exercise**, **Save** and **Delete** (asks first). The unsaved draft lives in `ctx`, not in storage. A reload drops it, and no logged set is ever in it.
  - `ui/slot.js`: a third slot, so the picker and the exercise form work on a routine without knowing it. It shows the picker a workout-shaped object with empty `sets`, and saves only the exercise ids.
  - `ui/home.js`: a Routines section under **Start workout**, read from the phone so it never shifts the page by loading late, with **New routine** at the end.
  - `ui/history-detail.js` and `ui/summary.js`: **Save as routine**.
  - Starting a routine and **Repeat** share one function, including the question about replacing a workout in progress and fetching stats on a phone that has none.

  *Acceptance:*
  - Rust: validation at every limit in PLAN. All three routes: every status, idempotent PUT and DELETE, and a second user who can't read, change or delete it. Dynamo item round trip.
  - Node: the synced list's rules once, run for both kinds of item. Corrupt `tetsu.routines.v1` never touches the active workout or the queue.
  - Playwright:
    - Make a routine, start it from Home, and the rows are pre-filled from the last session, in the routine's order.
    - Home to the first ✓ is two taps.
    - Save one from a finished workout. Rename it, reorder it, delete it.
    - Make one offline, reload, go online, and a second browser signed in as the same user has it.
    - Starting one mid-workout asks first, and Cancel keeps every row and ✓.
    - A routine that contains a deleted custom exercise still opens and starts.

### M23: Progress: weekly volume and sets per muscle

- [ ] **A Progress screen shows volume per week and how many sets each muscle got.**
  *Needs:* M21 (units). Contracts: PLAN § Progress, § API, § Storage.

  **Server**
  - `crates/tetsu-core/src/progress.rs`: `ProgressPoint::of(&Workout)`, built on `ExerciseBests` and `volume`, so a chart can never disagree with a record.
  - `store.rs`: `workouts_since(user, since)`: one `Query`, eventually consistent, bounded by the UUIDv7 key for `since` minus one day. The handler then drops anything with `started_at < since` and sorts oldest first. Keep the key arithmetic a pure function.
  - `GET /api/progress?since=`. A missing or malformed `since` is a 400.

  **Client**
  - `core/progress.js`: `weekStart(iso, { timeZone })` (Monday), `weeklyVolume(points, { weeks, now, timeZone })` with empty weeks as 0, and `weeklySets(points, byId, { week, timeZone })`, most first, with a secondary muscle counting half a set.
  - `core/chart.js`: pure geometry (bar rectangles, line points, round axis steps). M24 uses it too.
  - `ui/chart.js`: SVG from that geometry. No chart library.
  - `ui/progress.js`, route `#/progress`, linked from Home. Volume for the last 12 weeks as bars, then sets per muscle for one week, starting with this one, with previous and next.
  - The reply is kept in `ctx` until a workout is saved or deleted, or 10 minutes pass, so moving around costs one request.

  *Acceptance:*
  - Rust: a property test that the best e1RM, heaviest and most reps over all points equal `Stats::rebuild`'s. The route: a new account gets an empty list, bad `since`, another user's data never appears. The key bound includes a workout started exactly at `since`.
  - Node: a workout at 11 pm Sunday falls in different weeks in two time zones. A week with a clock change. Weeks across New Year. An empty week. Three sets of an exercise add 3 to its primary muscles and 1.5 to its secondary ones, and a muscle that is primary in one exercise and secondary in another gets the sum. A deleted custom exercise adds to volume and to no muscle.
  - Playwright: numbers match a hand-worked example, which the PR shows. Empty account, offline, and a 500 then **Try again**. Every value is also there as text, not only as a bar. kg.

### M24: Progress for one exercise

- [ ] **A chart of one exercise over the last year, reached from Progress and from a workout's page.**
  *Needs:* M23. Contracts: PLAN § Progress.

  - `core/progress.js`: `exerciseSeries(points, exerciseId)` returns `{ measure: "e1rm" | "heaviest" | "reps", points }`, choosing the measure by PLAN's rule.
  - `#/progress/<exerciseId>` in `core/routes.js` and new `ui/progress-exercise.js`: the line, the same numbers as a list, newest first, and the all-time records from the cached stats.
  - `ui/progress.js` gains a list of the exercises done in that year, most recent first. Exercise names on `#/history/<id>` link here.

  *Acceptance:*
  - Node: each measure's rule, including an exercise done only at 13 reps or more, a bodyweight one, and one that is mixed. One point. Two on the same day.
  - Playwright: from Progress and from history. An exercise never done says so. A deleted custom exercise is titled "Deleted exercise". One point draws a dot, not an empty chart. The points are placed by date, not evenly.

### M25: Export your data

- [ ] **Settings can save everything a person has logged as a JSON or CSV file.**
  *Needs:* M19 (Settings), M22 (routines are in the file). Contracts: PLAN § Export, § API.

  - `store.rs`: `export(user)`, one `Query` on `pk` alone, with items sorted by `sk` prefix. An unknown prefix is skipped. `GET /api/export` returns it, `no-store`.
  - `core/export.js`: `mergeWaiting(reply, { pending, customExercises, routines })`, so what this phone hasn't saved yet is in the file too. `toJson(data, { exportedAt })` and `toCsv(data, byId)`.
  - `ui/settings.js`: **Export data** fetches, then offers **CSV** and **JSON**. That is two taps on purpose: Safari can refuse the share sheet after a network wait (D38). Use `navigator.share` when `navigator.canShare({ files })` allows it, otherwise a download link.

  *Acceptance:*
  - Rust: all three kinds of item come back, stats and share links don't, and neither does another user's data. A corrupt item is an error, never a file with a workout quietly missing.
  - Node: notes with commas, quotes and line breaks survive a CSV round trip. A queued edit replaces the server's copy. A deleted custom exercise. An empty account gives a header row and valid JSON.
  - Playwright: both downloads, then parse them and compare with what was logged. Offline. Closing the share sheet isn't an error.
  - `docs/DEPLOY.md` step 7: export on a real iPhone from the home-screen app.

### M26: Light theme

- [ ] **The app follows the phone's light or dark setting.**
  *Needs:* M19 to M25, so every screen is there to check. Contracts: PLAN § Look and feel.

  - `web/css/app.css`: a second `:root` block inside `@media (prefers-color-scheme: light)` that overrides **colour tokens only**, after the dark one. Add `color-scheme: dark light`. No other rule changes: if one has to, a token is missing.
  - The orange that works on dark is too pale for text on white, so light needs a darker accent, and probably white text on it.
  - `web/index.html`: one `theme-color` per scheme, using `media`. The manifest takes only one, and stays dark.
  - `tests/js/css.test.js` strips only the first `:root`. Make it allow the light block, and nothing else.
  - `tools/card-data-lib.mjs` takes the first match for each token. The preview card must stay dark: add a test that says so.
  - Playwright's default is light, so set `colorScheme: "dark"` in `playwright.config.js` to keep the existing screenshots as they are, and add a light run of its own.

  *Acceptance:*
  - Node: both themes define every colour token. In both, text, dim text, accent, error and button text reach 4.5:1 against what they sit on, and the three muscle colours can be told apart from each other and the background (3:1 for main against unlit).
  - Playwright: a light screenshot of every screen, and the PR says what each shows. Changing the scheme with the app open changes it without a reload, and an in-progress workout is untouched.
  - `make card-data` changes nothing.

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
- **M15: Custom exercises.** Make, change and delete your own exercises from the picker, on a tappable body map, offline too. They work like catalog ones everywhere, including shared links and their previews (D42).

---

## Ideas, not yet scheduled

The loop never starts these on its own. The maintainer moves one into **Open** to schedule it.

- Warm-up set flag, excluded from volume and records.
- Titan resistance mode per set (standard, eccentric, chains, …), with records per mode.
- Plate and weight suggestions ("last time 3×10 at 100, try 105").
- Sign in with Apple. Needs a paid Apple Developer account ($99 a year).
- Import a file made by the export (M25 only writes them).
