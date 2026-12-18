# Roadmap

This is the backlog for the nightly loop. Tasks are in priority order. Take the first unchecked task whose **Needs** have all merged and that is not waiting on an open question.

Tasks are written so a smaller model can complete each one in a night. They name the files, the function signatures and the tests. `docs/PLAN.md` holds the shared contracts (data shapes, API, rules). When a task says "per PLAN § X", read that section; it is part of the task. If a task contradicts PLAN, PLAN wins. Say so in the PR.

A task is done when its acceptance criteria hold, tests cover them, and `make check` passes. In the same PR, move the task to **Done** as one line naming what landed and its decision numbers. The PR and `docs/DECISIONS.md` hold the detail, so this file stays short.

If a task is larger than one PR, land the smallest **complete** slice: one the maintainer would see as a finished change. Tick nothing, and split the rest into new tasks here. Split only at a seam, meaning a surface this PR does not touch, or a decision the maintainer should make first. An entry that exists only because the last change stopped short of the bar in `CLAUDE.md` is unfinished work, not a follow-up. It belongs in the PR that raised it.

---

## Status

Update this at the end of every session.

- Current: the setup PR is open. Nothing is built yet.
- Next up: M0.
- Open PRs waiting on review: the setup PR.
- Maintainer to-dos. None of these block the loop until M12's first real deploy; `docs/DEPLOY.md` (written in M12) gives the exact steps:
  - Pick the app's domain name.
  - Create a Google OAuth client.
  - Apply `infra/bootstrap` once with local AWS credentials.
  - Add the GitHub repo variables and secrets M12 lists.
  - Make sure the routine's cloud environment allows `registry.opentofu.org`, which `tofu init` needs.

## Open questions for the maintainer

Questions the loop could not answer without guessing at behaviour, architecture or the plan. Each names the task it blocks. When the maintainer answers, record the answer in `docs/DECISIONS.md`, add a *Decided* note to the task, and delete the question here.

- (none open.)

---

## Open

### M0: Bootstrap the toolchain

- [ ] **Make `make check` real, and turn CI on.**
  *Needs:* nothing.

  **Rust:**
  - Create a Cargo workspace at the root (`Cargo.toml` with `members = ["crates/*"]`, `resolver = "3"`, edition 2024).
  - Crates:
    - `crates/tetsu-core` (lib, no dependencies yet).
    - `crates/tetsu-api`: lib, plus bins `tetsu-lambda` (`src/bin/lambda.rs`) and `tetsu-local` (`src/bin/local.rs`). Deps: `axum`, `tokio` (rt-multi-thread, macros), `tower-http` (fs), `serde`, `serde_json`, `thiserror`, `anyhow` (bins only), `lambda_http`.
  - Pin `rust-toolchain.toml` to `channel = "1.97.0"` with `components = ["clippy", "rustfmt"]`, and set `rust-version = "1.97"`.
  - Add workspace `[lints]`:
    - `unsafe_code = "forbid"`
    - clippy `unwrap_used`, `expect_used` and `panic` = `"deny"`
    - `clippy.toml` with `allow-unwrap-in-tests = true` and `allow-expect-in-tests = true`
  - `tetsu-api` exposes `pub fn router(state: AppState) -> axum::Router` with `GET /api/health` returning `{"ok":true,"version":"dev"}`. `version` comes from the `TETSU_VERSION` env var at startup, defaulting to `"dev"`.
  - `tetsu-local` serves `web/` with `ServeDir` and nests the router. It listens on `--port` (default 8080) on 127.0.0.1.
  - `tetsu-lambda` runs the same router under `lambda_http::run`. It needs no AWS deps yet.

  **Web:**
  - Add `web/index.html` (title "Tetsu", `<h1>鉄 Tetsu</h1>`, viewport meta, `<script type="module" src="js/main.js">`) and `web/css/app.css` with `:root` variables per PLAN § Look and feel.
  - `web/js/main.js` sets `document.body.dataset.ready = "true"`.
  - Add an empty `web/js/core/` containing `version.js` (`export const APP_VERSION = "dev";`).
  - Add `web/config.js`: `export default { apiBase: "/api", auth: { mode: "dev", user: "dev:me" } };`.

  **Dev-only npm tooling.** This is never shipped, and `web/` gets no npm runtime dependencies.
  - Root `package.json` with `"private": true`, `"type": "module"`, `engines.node`.
  - devDependencies: `@biomejs/biome`, `typescript`, `@playwright/test`.
  - Pin `.nvmrc` to `22.23.5`.
  - `tsconfig.json`: `checkJs`, `noEmit`, `strict`, lib `["ES2023","DOM","DOM.Iterable"]`, covering `web/js/**` (excluding core), `tests/**` and `tools/**`.
  - `tsconfig.core.json`: lib `["ES2023"]` only, no DOM, covering `web/js/core/**`. This makes DOM use in core a type error (D4).
  - `biome.json` for formatting and linting `web/js`, `tests`, `tools`.
  - `playwright.config.js`:
    - `webServer` runs `cargo run --bin tetsu-local -- --port 4173`.
    - Projects for `mobile` (380×800) and `desktop` (1280×800).
    - Launches with `executablePath` from `PLAYWRIGHT_CHROMIUM_PATH` when that env var is set.
    - `outputDir` is `test-results/`.
    - `--trace off`.

  **Infra:**
  - Pin `.opentofu-version` to `1.13.12`.
  - Add `infra/app/versions.tf`: `required_version`, the `hashicorp/aws` provider pinned with `~>`, and an empty `backend "s3" {}`.
  - Add `infra/app/main.tf` with `provider "aws" { region = "us-east-1" }`.
  - Add `infra/app/tests/smoke.tftest.hcl` using `mock_provider "aws"` with one trivially passing `run`.
  - Commit `.terraform.lock.hcl`.

  **Makefile** targets:
  - `help`
  - `install` (`cargo fetch` + `npm ci`)
  - `run` (`cargo run --bin tetsu-local`)
  - `fmt` and `fmt-check` (cargo fmt and biome format)
  - `lint` (`cargo clippy --all-targets -- -D warnings` + `biome lint`)
  - `typecheck` (`npx tsc -p tsconfig.json` and `npx tsc -p tsconfig.core.json`)
  - `boundary`: fails if `cargo tree -p tetsu-core -e normal` mentions `tokio|axum|aws|hyper|lambda`
  - `test` (`cargo test --workspace` + `node --test tests/js/`)
  - `doc` (`RUSTDOCFLAGS=-D warnings cargo doc --no-deps`)
  - `e2e` (`npx playwright test --trace off`)
  - `infra-check`: `tofu fmt -check -recursive infra`, plus `tofu -chdir=infra/app init -backend=false -input=false`, `validate` and `test`
  - `check`, which chains `fmt-check lint typecheck boundary test doc e2e infra-check`

  **Tests:**
  - Rust: `health_returns_ok_with_version` via `oneshot`.
  - JS: `tests/js/boundary.test.js` scans `web/js/core/**/*.js` and fails on `document`, `window`, `localStorage`, `fetch(`, `Date.now(`, `new Date()`, `Math.random(` or `crypto.`, naming the file and line.
  - JS: `tests/js/budget.test.js` enforces the size budgets in PLAN § Testing strategy and skips files that don't exist yet.
  - E2E: `tests/e2e/smoke.spec.js` loads `/`, expects the heading, `body[data-ready=true]`, zero console errors, and no horizontal scroll at 380 px, then saves a screenshot.

  **CI and hook:**
  - In `.github/workflows/ci.yml`, delete the gate step and every `if:` that references it.
  - Make sure the session-start hook works: install `tofu` from GitHub releases, `cargo fetch`, `npm ci`.
  - Add `target/`, `node_modules/`, `test-results/`, `playwright-report/`, `infra/**/.terraform/` and `*.tfstate*` to `.gitignore`.

  *Acceptance:* `make check` passes locally and in CI. The CI gate step is removed, so CI fails on a red check. The session-start hook installs everything in a fresh cloud session. Each of these fails `make check`:
  - the smoke e2e, if `index.html` doesn't load or logs a console error
  - the boundary test, if `document` appears in `web/js/core/x.js` (prove it with a unit test of the scanner function, not by committing a bad file)
  - `make boundary`, if `tokio` is added to `tetsu-core`

  `docs/ARCHITECTURE.md` **Shape** is as-built.

### M1: Workout domain and records (`tetsu-core`)

- [ ] **`tetsu-core` validates workouts and computes volume, Epley, stats and summaries exactly per PLAN.**
  *Needs:* M0.

  **Files:** `crates/tetsu-core/src/{lib.rs,model.rs,validate.rs,metrics.rs,stats.rs,summary.rs}`. Deps: `serde` (derive), `thiserror`, `time` (serde, rfc3339), `uuid` (serde). dev-deps: `proptest`, `serde_json`.

  **Types**, serde-compatible with PLAN § API shapes, snake_case:
  - `Workout`, `ExerciseEntry`, `SetEntry { weight_lb: f64, reps: u32 }`
  - `Stats`, `ExerciseStats`, `RecordValue { value: f64, workout_id: Uuid }`
  - `Summary`, `RecordHit { exercise_id, kind: RecordKind, value, previous }`, `PerExercise`
  - `RecordKind` is `Heaviest | E1rm | Volume | Reps`, serialized lowercase as `"heaviest"`, `"e1rm"`, `"volume"`, `"reps"`.
  - `ExerciseId` is a validated newtype accepting `^\d{4}$` or `^c_<uuid>$`.

  **Functions:**
  - `validate(w: Workout) -> Result<Workout, ValidationError>`: normalises weight to 0.1 and enforces every limit in PLAN § API (exercise count, unique ids, set counts, ranges, finite weights, `ended_at` window, notes length). Each `ValidationError` variant has a human message saying which field and why.
  - `volume(w) -> f64` and `exercise_volume(e) -> f64`.
  - `epley(weight_lb, reps) -> Option<f64>`.
  - `Stats::apply(&mut self, w: &Workout)`: incremental, assumes `w` is the newest.
  - `Stats::rebuild(workouts: &[Workout]) -> Stats`: sorts by `(started_at, id)` and applies.
  - `summarize(w: &Workout, prior: &Stats) -> Summary`.

  *Acceptance:* Every rule in PLAN § Units and numbers and § Records has a test with a sentence name. The awkward cases each have one:
  - a tie is not a record
  - the first time doing an exercise is in `firsts` with no records
  - `reps = 13` gives no e1rm
  - `reps = 1` e1rm equals weight
  - zero-weight sets count only toward `reps` records
  - a workout with volume 0 is never a volume record
  - a back-dated workout's summary ignores later workouts
  - weight 102.25 rounds to 102.3
  - NaN or infinite weight is rejected
  - 31 exercises is rejected
  - a duplicate `exercise_id` is rejected
  - `ended_at` before `started_at` is rejected

  A `proptest` shows that `apply` over workouts in order equals `rebuild` for arbitrary valid workouts. A JSON round-trip test uses the exact PLAN example shapes. `make check` passes.

### M2: Exercise catalog

- [ ] **A committed, cleaned exercise catalog generated by `tools/build-catalog.mjs`.**
  *Needs:* M0.

  **Script:** `node tools/build-catalog.mjs <path-to-exercises-dataset-clone>` reads `data/exercises.json` and writes `web/data/exercises.json` and `web/data/instructions.json` exactly per PLAN § Exercise catalog (equipment groups, cardio exclusion, name cleanup steps 1–5, vocabulary table, primary minus secondary, fail on unknown term, fail on zero primary regions). Output is sorted by `id` with stable key order, so regenerating gives a byte-identical file.
  - Export the pure pieces from `tools/catalog-lib.mjs` so tests can import them: `cleanName`, `mapMuscles`, `equipmentGroup`, `buildCatalog(rawArray) -> {catalog, instructions}`.
  - Put the region list in `web/js/core/regions.js` as `export const REGIONS = [...]` in PLAN order with display labels (`front_delts` → "Front delts"). The script imports it.
  - Add a `make catalog DATASET=...` target.

  **Getting the data:** clone `https://github.com/hasaneyldrm/exercises-dataset` with `--depth 1` into a scratch directory outside the repo. Use only `data/exercises.json`. **Never copy `images/` or `videos/`**: they are © Gym visual and not licensed to us.

  **Attribution:** create `THIRD_PARTY_NOTICES.md` with the dataset's MIT notice and copyright line, stating that only the text data is used.

  *Acceptance:*
  - `tests/js/catalog.test.js` uses a small hand-written fixture covering:
    - a `(male)` suffix
    - a `v. 2` variant whose base exists (dropped)
    - a `v. 2` variant whose base doesn't exist (suffix stripped)
    - a duplicate name (lowest id kept)
    - a cardio exercise (dropped)
    - a `leverage machine` exercise (dropped)
    - `core` → abs + obliques
    - `delts` → both delt regions
    - a region in both target and secondary, which ends up primary only
    - an unknown term (throws, naming the term and exercise id)
    - Title Case with small words
  - A test over the committed `web/data/exercises.json` checks:
    - 900–1,100 exercises
    - every exercise has at least one primary region
    - every region is in `REGIONS`
    - ids are unique and match `^\d{4}$`
    - no name contains `(male)`, `(female)` or ` v. `
    - the file is ≤ 200 KB
  - `make check` passes.

### M3: HTTP API over an in-memory store, and the local dev server

- [ ] **Every M1-backed route in PLAN § API works against `MemoryStore`, and `make run` gives a usable local backend.**
  *Needs:* M1.

  **Files:** `crates/tetsu-api/src/{lib.rs,routes.rs,auth.rs,store.rs,memory.rs,error.rs}`.

  **Store:**
  - `#[async_trait]` or native async trait `Store: Send + Sync`, with methods `get_stats(user) -> (Stats, version: u64)` (version 0 and empty `Stats` for a new user), `put_stats(user, stats, expected_version) -> Result<(), StoreError::Conflict|..>`, `get_workout`, `put_workout(user, workout, summary)`, `delete_workout`, `list_workouts(user, limit, cursor)` and `all_workouts(user)`.
  - `MemoryStore` uses `tokio::sync::RwLock<HashMap<..>>`.

  **Auth:** an axum extractor `UserId`. Its behaviour depends on `AuthMode` in `AppState`:
  - `AuthMode::Dev` accepts `Authorization: Bearer dev:<name>`.
  - `AuthMode::ApiGateway` reads `lambda_http::request::RequestContext` → `authorizer.jwt.claims["sub"]`.
  - Anything else → 401 `{"error":"Sign in required."}`.

  **Handlers** follow PLAN § API and § Storage:
  - The create fast path versus the rebuild path.
  - Identical re-PUT returns the stored summary with no writes. Test this with a write counter in `MemoryStore`.
  - Optimistic-lock retry up to 3 times, then 409.
  - 256 KB body limit.
  - Path `{id}` ≠ `body.id` → 400.
  - `limit` outside 1–50 → 400.
  - Cursor is opaque: the last id, base64url encoded.

  **Local server:** `tetsu-local` uses `AuthMode::Dev` and `MemoryStore`. Document `make run` in the README.

  *Acceptance:*
  - `oneshot` tests cover every row and status code in PLAN § API, including:
    - 401 without auth in both modes
    - in `ApiGateway` mode, a `Bearer dev:x` header is rejected (401)
    - a second user cannot read, list or delete the first user's workout (404 and an empty list)
    - PUT then GET round-trips
    - a back-dated PUT triggers rebuild and correct records
    - DELETE of the record-holding workout makes the stats fall back to the next best
    - pagination over 45 workouts with `limit=20` returns 20, 20 and 5 with no duplicates, newest first
    - 413 for a 300 KB body
  - `make check` passes.

### M4: Client workout state and local persistence (pure JS)

- [ ] **The whole in-progress-workout lifecycle exists as pure, tested functions, with a thin `localStorage` adapter.**
  *Needs:* M0. (It needs M2 only for real catalog data; tests use fixtures.)

  **Files:**
  - `web/js/core/workout.js`:
    - `newWorkout({id, now})`
    - `addExercise(w, exerciseId, stats)` (pre-fill rule)
    - `setWeight(w, exIdx, setIdx, weight)` (propagation rule D12, clamping and rounding)
    - `setReps`
    - `toggleDone`
    - `addSet`, `removeSet`
    - `removeExercise`, `moveExercise(w, exIdx, delta)`
    - `setNotes`
    - `finish(w, now) -> {ok: true, workout} | {ok: false, reason: "empty"}`
    - `repeatFrom(pastWorkout, {id, now}, stats)`

    Every function returns a new object and never mutates its input.
  - `web/js/core/uuid7.js`: `uuidv7(nowMs, randomBytes16)`.
  - `web/js/core/search.js`: `searchExercises(catalog, query, {equipment, stats}) -> {recent, results}` per PLAN § Exercise catalog ranking.
  - `web/js/core/format.js`: `formatWeight`, `formatVolume`, `formatDuration`.
  - `web/js/core/backoff.js`: `nextDelayMs(attempt)` (2, 4, 8, 16, 32, then 60 s, capped).
  - `web/js/io/store.js`: the `localStorage` adapter with the PLAN § local-first keys. `loadActive`, `saveActive`, `clearActive`, `loadPending`, `enqueuePending`, `markPending(id, patch)`, `removePending`, `loadStats`, `saveStats`. Corrupt JSON returns the empty value and logs a warning, never throws.

  *Acceptance:* `node --test` covers:
  - pre-fill copies all last sets unchecked
  - pre-fill with no history gives one row at 0 × 10
  - re-adding an existing exercise is a no-op
  - weight propagation changes later unchecked rows that had the same old weight, and not checked rows or rows with a different weight
  - cable step 1 and other step 5 is exposed via `weightStep(equipment)`
  - `finish` drops unchecked and 0-rep sets and empty exercises, returns `empty` when nothing is left, and sets `ended_at`
  - `repeatFrom` keeps the order and uses the latest stats, not the old sets
  - `uuidv7` output is version-7 formatted and sorts by time
  - search ranking, all four rules, including the equipment filter and an empty query returning recent sorted by `last_done_at`
  - search over a synthetic 1,100-item catalog averages under 16 ms per query over 100 runs
  - `formatWeight(102.5)` is `"102.5 lb"`, `formatWeight(100)` is `"100 lb"`, `formatVolume(12340)` is `"12,340 lb"`
  - `store.js` tests run against an in-memory `Storage` stub, including corrupt JSON

  The boundary test passes. `make check` passes.

### M5: Workout UI vertical slice

- [ ] **Locally, a person can start a workout, pick exercises, log sets, finish, and see it saved.**
  *Needs:* M3, M4, M2.

  **Files:**
  - `web/js/main.js`: hash router per PLAN § Screens. Only `#/`, `#/workout`, `#/workout/add` and `#/summary/<id>` exist in this task. The summary is a placeholder that says "Saved ✓" with the volume once the PUT succeeds.
  - `web/js/ui/dom.js`: a tiny `h(tag, attrs, ...children)` helper.
  - `web/js/ui/home.js`, `web/js/ui/workout.js`, `web/js/ui/picker.js`.
  - `web/js/io/api.js`:
    - `apiFetch(path, opts)` adds `Authorization` from config. In dev mode that's `Bearer dev:me`; M11 adds Cognito.
    - `getStats()` and `putWorkout(w)`.
  - `web/js/io/sync.js`: drains the pending queue with `backoff.js` timing, also on `online` and app start, per PLAN § local-first.

  **Behaviour**, all per PLAN § Workout behaviour:
  - The UI calls only `core/workout.js` actions, then `store.saveActive`, then re-renders.
  - Stats are fetched on app start and after every successful save, and cached via `store.saveStats`. Pre-fill uses the cache, so it works offline.
  - The picker has a search input (debounced 50 ms), equipment chips (All, Cable, Bodyweight, Dumbbell, Barbell, Band, Kettlebell), a Recent section, and results showing name, equipment and primary regions. Tapping a result adds the exercise and returns to `#/workout`.
  - **Resume workout** appears on Home when `tetsu.active.v1` exists.

  *Acceptance:* Playwright e2e at both viewports, with screenshots saved:
  1. Full flow: start, add "Cable Lateral Raise" via search, add a set, change the weight with the stepper, check 2 sets, finish. The summary shows "Saved ✓" and the right volume.
  2. Start a second workout and add the same exercise. Rows are pre-filled with the first workout's sets.
  3. Reload mid-workout. Every row, value and check state is restored.
  4. With the API route stubbed to 500 twice then 200 via `page.route`, finish eventually saves, and the pending queue empties.

  All touch targets in the workout view are ≥ 44 px, asserted via `boundingBox`. There is no horizontal scroll at 380 px. The budget test passes. `make check` passes.

### M6: Muscle map

- [ ] **The picker and workout screen show a front and back body map that lights up primary and secondary regions as exercises are added.**
  *Needs:* M5.

  **Files:**
  - `web/js/ui/body-data.js`: polygon data vendored from `giavinh79/react-body-highlighter` (`src/assets/index.ts`, MIT). It is converted to a plain JS object keyed by **our** region ids per PLAN § Muscle map, `{front: {chest: ["x y x y ..."], ...}, back: {...}, base: {front: [...], back: [...]}}`, with the MIT notice in a header comment. Add the notice to `THIRD_PARTY_NOTICES.md` too.
  - `web/js/core/muscles.js`: `muscleLoad(exerciseIds, catalogById) -> Map<region, "primary"|"secondary">`.
  - `web/js/ui/bodymap.js`: `renderBodyMap(container)` builds two inline SVGs (viewBox `0 0 1000 2000`), one `<polygon data-region=…>` per polygon. `updateBodyMap(container, load, previewLoad)` only toggles classes `is-primary`, `is-secondary` and `is-preview`. Colours come from CSS variables.
  - The picker shows the map for the current workout plus a preview of the focused or hovered result. The workout screen shows a compact map at the top.

  *Acceptance:*
  - `node --test` for `muscleLoad`: primary beats secondary across exercises; unknown ids are ignored; an empty list gives an empty map; custom-exercise ids are passed through when present in the catalog map.
  - A unit test asserts every region in `REGIONS` has at least one polygon in `body-data.js` and every key in `body-data.js` is a known region.
  - Playwright: after adding a chest exercise, `[data-region=chest].is-primary` exists in the front view. After also adding a row exercise, `upper_back` is highlighted in the back view.
  - Screenshots at both viewports, and both maps fit in 360 px wide.
  - `updateBodyMap` touches only class attributes. A test asserts the polygon nodes are the same objects before and after an update.
  - `make check` passes.

### M7: End-of-workout summary

- [ ] **Finishing a workout shows a satisfying summary built from the server's `Summary`.**
  *Needs:* M5.

  **Files:**
  - `web/js/core/fun.js`: `funEquivalent(volumeLb)` per PLAN § Summary screen fun.
  - `web/js/core/summary-view.js`: a pure `summaryViewModel(summary, catalogById) -> {headline, comparison, records: [{label, detail}], firsts, perExercise, fun}`. It produces the strings, for example "New volume record! Previous best 11,200 lb", "82% of your best (15,000 lb)", or "Cable Row: heaviest 120 lb (prev 110 lb)". Exercise names come from the catalog, with "Unknown exercise" as fallback.
  - `web/js/ui/summary.js`:
    - "Saving…" while pending.
    - "Saved offline. Stats will appear when you're back online." when the device is offline.
    - The full view once the PUT returns.
    - A count-up of total volume, disabled under `prefers-reduced-motion`.
    - A **Done** button that goes to Home.
    - The view model is cached in `sessionStorage` so a reload of `#/summary/<id>` still renders it. If there is no cached view model and the device is online, it fetches `GET /api/workouts/{id}`.

  *Acceptance:*
  - `node --test` for `summaryViewModel` covers:
    - first workout ever: no comparison, everything in firsts
    - volume record
    - not a record, with percentage
    - all four record kinds' wording
    - a ties-produce-nothing fixture
  - `node --test` for `funEquivalent` covers the boundaries: under 15 lb → null, 15 → bowling ball, a large volume picks the largest object with a count of 1–20.
  - Playwright: a second, heavier workout shows "New volume record" and a heaviest record. The page is fully rendered with reduced motion, and is screenshotted at both viewports.
  - `make check` passes.

### M8: DynamoDB store, Lambda entrypoint, pre-sign-up allowlist

- [ ] **`tetsu-lambda` runs the API against DynamoDB, and `tetsu-presignup` rejects emails not on the allowlist.**
  *Needs:* M3.

  **Files:** `crates/tetsu-api/src/dynamo.rs` and `crates/tetsu-presignup/src/main.rs`. Deps: `aws-config`, `aws-sdk-dynamodb` (in `tetsu-api` only) and `lambda_runtime` + `aws_lambda_events` (presignup).

  **DynamoStore:**
  - Implements `Store` per PLAN § Storage, using table name env `TABLE_NAME`.
  - Uses a conditional put on `version` for stats: `attribute_not_exists(pk) OR version = :expected`. `ConditionalCheckFailed` maps to `StoreError::Conflict`.
  - Item marshalling lives in pure functions, `workout_to_item`/`item_to_workout` and `stats_to_item`/`item_to_stats`, over `HashMap<String, AttributeValue>`.

  **`tetsu-lambda`:**
  - Builds `AppState { store: DynamoStore, auth: AuthMode::ApiGateway }`.
  - Logs as JSON via `tracing-subscriber` at info.
  - The release profile uses `lto = "thin"`, `codegen-units = 1`, `strip = true` and `opt-level = "s"`.

  **`tetsu-presignup`:**
  - Handles `CognitoEventUserPoolsPreSignup`. Compare the email from `request.user_attributes["email"]` case-insensitively with `ALLOWED_EMAILS`, a comma-separated list with whitespace trimmed.
  - If the email is allowed, return the event unchanged. Otherwise return an error with the message "This Tetsu is invite-only. Ask the owner to add your email."
  - Handles both `PreSignUp_SignUp` and `PreSignUp_ExternalProvider`.

  **Build:** add `make lambda` to run `cargo lambda build --release --arm64 --output-format zip` for both bins. Document `pip install cargo-lambda` in the README. `make lambda` is **not** part of `make check`.

  *Acceptance:*
  - Marshalling round-trip tests for workout, stats and custom exercise items, including notes with unicode and an empty `last_sets`.
  - A test asserts the conditional-expression string and attribute values built for stats puts. Factor the request-building into a pure function so this needs no client.
  - Presignup unit tests (pure `decide(email, allowlist) -> Result`) cover: allowed, different case, surrounding whitespace in the list, missing email attribute (reject), and an empty allowlist (reject everyone).
  - No test touches AWS. `make check` passes.

### M9: OpenTofu: bootstrap, data, compute, API

- [ ] **`infra/bootstrap` and the data/compute/API half of `infra/app` are written, validated and tested with mocks.**
  *Needs:* M8.

  **`infra/bootstrap/`**, applied once by the maintainer with local credentials and local state; do not commit state:
  - An S3 state bucket `tetsu-tfstate-<account_id>` with versioning, SSE-S3, public access block and `prevent_destroy`.
  - IAM OIDC provider for `token.actions.githubusercontent.com`.
  - An IAM role `tetsu-deploy` trusted only for `repo:nmcginn/iron:ref:refs/heads/master` with `aud = sts.amazonaws.com`. Attach a policy scoped to `tetsu-*` resources where the service allows it. Leave a comment wherever it can't be scoped, explaining why.
  - Outputs: `state_bucket` and `deploy_role_arn`.

  **`infra/app/`:**
  - `backend "s3"` with `use_lockfile = true`. The bucket is supplied at `init` time via `-backend-config`.
  - `variables.tf`: `domain_name`, `google_client_id`, `google_client_secret` (sensitive), `allowed_emails` (sensitive, list), `lambda_api_zip` and `lambda_presignup_zip` (paths), `app_version`.
  - **`data.tf`:** DynamoDB `tetsu` with `PROVISIONED` 5/5, `pk`/`sk` strings, PITR off (D8), and `deletion_protection_enabled = true`.
  - **`compute.tf`:**
    - Lambda `tetsu-api`: `provided.al2023`, `arm64`, 256 MB, 10 s timeout, env `TABLE_NAME` and `TETSU_VERSION`, IAM limited to that table's item actions plus logs.
    - Lambda `tetsu-presignup`: 128 MB, env `ALLOWED_EMAILS`.
    - Log groups for both with 14-day retention.
  - **`api.tf`:**
    - API Gateway HTTP API with the `$default` stage, auto-deploy and throttling of 20 rps burst / 10 rps steady.
    - Route `GET /api/health` with no auth.
    - Route `ANY /api/{proxy+}` with a JWT authorizer whose `issuer` and `audience` come from M10's user pool and client. Until M10 exists, keep them as variables marked `# TODO(M10)`, and have M10 wire them.
    - Lambda proxy integration with payload format 2.0.
  - **`tests/app.tftest.hcl`** uses `mock_provider "aws"` and asserts: table billing mode and capacity, both Lambdas use `arm64`, log retention is 14, the health route has `authorization_type = "NONE"`, the proxy route is `JWT`, and there are no `aws_nat_gateway`, `aws_vpc` or `aws_lb` resources (assert by a grep-style test in `tests/js/infra-guard.test.js` over `infra/**/*.tf`).

  *Acceptance:* `make infra-check` passes (fmt, validate and `tofu test` for both stacks; bootstrap gets its own `tests/` with mocks). The infra-guard JS test fails on any `.tf` containing `aws_nat_gateway`, `aws_lb`, `aws_db_instance`, `aws_elasticache`, `provisioned_concurrent_executions` or `aws_vpc_endpoint`. `make check` passes.

### M10: OpenTofu: Cognito with Google, and hosting

- [ ] **`infra/app` adds the Cognito user pool with Google sign-in and the pre-sign-up trigger, plus S3 + CloudFront + ACM hosting with `/api/*` routed to the HTTP API.**
  *Needs:* M9.

  **`auth.tf`:**
  - User pool `tetsu`, feature plan `ESSENTIALS`, email as username attribute, self-sign-up allowed (the allowlist trigger gates it).
  - The `tetsu-presignup` Lambda wired as the `pre_sign_up` trigger, with `aws_lambda_permission`.
  - Google identity provider with scopes `openid email profile` and an attribute mapping for email.
  - Domain prefix `tetsu-<random_id hex 4>`.
  - App client `tetsu-web`:
    - No secret, `allowed_oauth_flows = ["code"]`, scopes `openid email profile`, supported IdP `Google` only.
    - Callback and logout URL `https://${var.domain_name}/`, plus `http://localhost:8080/` for local testing of the real auth flow.
    - Access and id tokens last 60 minutes and the refresh token 30 days. Token revocation enabled.
  - Wire the M9 JWT authorizer's issuer and audience to this pool and client.

  **`hosting.tf`:**
  - Private S3 bucket `tetsu-web-<account_id>` with public access block.
  - CloudFront distribution:
    - OAC to S3, default root `index.html`, `PriceClass_100`, HTTP/2 and 3, redirect to HTTPS, aliases `[var.domain_name]`.
    - ACM certificate in us-east-1 for `var.domain_name` with DNS validation, plus `aws_acm_certificate_validation`.
    - Default behaviour to S3 with the managed `CachingOptimized` policy.
    - Behaviour `/api/*` to the HTTP API origin with managed `CachingDisabled` and the `AllViewerExceptHostHeader` origin-request policy, allowing all methods.
  - **Outputs:** `cloudfront_domain`, `distribution_id`, `web_bucket`, `acm_validation_records` (name/type/value for the maintainer to add at the registrar), `cognito_domain`, `user_pool_client_id`, `google_redirect_uri` (`https://<prefix>.auth.us-east-1.amazoncognito.com/oauth2/idpresponse`).

  *Acceptance:* `tofu test` with mocks asserts:
  - no client secret, code flow only
  - Google is the only IdP on the client
  - `pre_sign_up` is set
  - the bucket isn't public
  - the `/api/*` behaviour uses `CachingDisabled`
  - the certificate is in us-east-1 (provider alias or region)
  - the callback URL contains `var.domain_name`

  `make check` passes.

### M11: Browser sign-in

- [ ] **In `cognito` mode the app signs in with Google through Cognito managed login (authorization code + PKCE), keeps tokens fresh, and signs out. `dev` mode is unchanged.**
  *Needs:* M5.

  **Files:**
  - `web/js/core/pkce.js` (pure): `codeChallengeFromVerifier(verifierBytes, sha256Fn)` with base64url helpers, plus `authorizeUrl(cfg, {state, challenge})` and `tokenRequestBody(...)`.
  - `web/js/io/auth.js`:
    - On load, if `?code=&state=` is present, verify `state`, exchange the code at `https://<cognito_domain>/oauth2/token`, store tokens in `tetsu.auth.v1`, and strip the query with `history.replaceState`.
    - `getAccessToken()` refreshes via `grant_type=refresh_token` when the token expires within 5 minutes.
    - `signIn()` sends the user to `/oauth2/authorize?identity_provider=Google&...`.
    - `signOut()` clears tokens (never the active or pending workout) and sends the user to `/logout`.
  - `config.js` adds `auth: {mode: "cognito", domain, clientId, redirectUri}`. Deploy writes it in M12.
  - The `#/login` screen shows a single "Sign in with Google" button. If the server or Cognito returns an invite-only error, show it verbatim.
  - **A 401 from the API**: try one refresh. If that fails, go to `#/login` and keep the pending queue.
  - **Offline:** the app never forces sign-in while an active workout exists. Signing in is only needed to sync.

  *Acceptance:*
  - `node --test` for `pkce.js` uses the RFC 7636 Appendix B test vector, plus URL and body builders that check exact query params.
  - Playwright in `cognito` mode, with a test `config.js` injected via `page.route` and the Cognito endpoints stubbed via `page.route`:
    - login redirect carries `code_challenge_method=S256`
    - callback exchanges the code and strips the query
    - an expiring token triggers a refresh before an API call
    - a 401, then a failed refresh, lands on `#/login` with the pending queue intact
    - a mismatched `state` is rejected with a readable error
  - `make check` passes.

### M12: Deploy workflow and runbook

- [ ] **Merging to `master` deploys Tetsu, and `docs/DEPLOY.md` takes the maintainer from an empty AWS account to a working login.**
  *Needs:* M10, M11.

  **`.github/workflows/deploy.yml`:**
  - Triggers on `workflow_run` of CI completing successfully on `master`, plus `workflow_dispatch`.
  - `permissions: id-token: write, contents: read`.
  - Steps:
    1. Install the pinned Rust, cargo-lambda (`pip install cargo-lambda`) and OpenTofu.
    2. `make lambda`.
    3. `aws-actions/configure-aws-credentials` with `role-to-assume: ${{ vars.AWS_ROLE_ARN }}`.
    4. `tofu init -backend-config=bucket=${{ vars.STATE_BUCKET }} -backend-config=key=app.tfstate -backend-config=region=us-east-1`.
    5. `tofu apply -auto-approve` with `TF_VAR_*` from `vars` (domain, Google client id) and `secrets` (Google client secret, allowed emails).
    6. Generate `web/config.js` from tofu outputs with `tools/write-config.mjs`, which is pure and tested.
    7. `aws s3 sync web/ s3://<bucket> --delete --cache-control "no-cache"` (D13).
    8. `aws cloudfront create-invalidation --paths "/*"`.
  - Concurrency group `deploy`, no cancel.

  **`docs/DEPLOY.md`** is an exact, numbered runbook:
  1. Apply `infra/bootstrap` locally.
  2. Set the repo variables and secrets.
  3. Create the Google OAuth client. The authorised redirect URI is the `google_redirect_uri` output, so the first apply happens before this step. Explain the two-pass ordering.
  4. First apply: `tofu apply -target=aws_acm_certificate.site`, then add the `acm_validation_records` at the registrar and wait for validation.
  5. Full apply via workflow dispatch.
  6. Add a CNAME `domain_name` → `cloudfront_domain` at the registrar.
  7. Smoke-test checklist: health URL, sign in, a non-allowlisted Google account is rejected, save a workout, reload shows it.

  Also a "Costs" section listing each resource and its free-tier status per D8.

  *Acceptance:*
  - `tools/write-config.mjs` is tested with `node --test`: given a fixture outputs JSON it emits a valid ES module, and it fails loudly when a required output is missing.
  - `actionlint` passes on both workflows. Run it via `npx` or the downloaded binary; if it can't run in the session, say so in the PR.
  - The runbook names every output and variable exactly as the `.tf` files spell them, checked by a `node --test` that greps both.
  - `make check` passes.

### M13: History

- [ ] **Past workouts can be listed, viewed, edited, deleted, and repeated.**
  *Needs:* M7.

  **Screens:**
  - `#/history`: infinite list via `next_cursor`, 20 per page, showing date, duration, exercise count, volume and the first 40 chars of the notes.
  - `#/history/<id>`: detail with exercises, sets and stored summary badges, plus **Edit**, **Delete** (confirm) and **Repeat**.
  - Home shows the last 3 workouts.

  **Editing** loads the workout into the same workout UI in an "editing" mode:
  - All sets start checked.
  - `started_at`, `ended_at` and the id are preserved.
  - **Save** PUTs through the same pending queue.

  **Repeat** uses `repeatFrom` (M4). If an active workout already exists, ask "Replace your in-progress workout?" first.

  *Acceptance:*
  - Playwright: create 25 workouts via the API in a fixture, scroll loads page 2, open one, edit a weight, save. The list shows the new volume, and stats reflect it: the next pre-fill uses the edited value if it was the latest.
  - Playwright: delete with confirm removes the workout from the list, and records recalculate (asserted via `GET /api/stats`).
  - Playwright: repeat starts a workout with the same exercises in order. With an active workout present, the replace prompt appears and **Cancel** keeps it intact.
  - Dates are formatted with `Intl.DateTimeFormat` in the device locale (tested with a fixed locale in core).
  - `make check` passes.

### M14: Installable, offline PWA

- [ ] **Tetsu installs to the home screen and the workout flow works with no network.**
  *Needs:* M5. (Better after M7.)

  **Files:**
  - `web/manifest.webmanifest`: name "Tetsu", short_name "Tetsu", `display: standalone`, theme and background colours from the palette, icons at 192, 512 and 512-maskable.
  - `web/icons/icon.svg`: a simple geometric mark, such as a stylised iron plate or bar. Do not rely on a CJK font being present.
  - `tools/render-icons.mjs`: Playwright renders the SVG to PNGs, which are committed.
  - `web/sw.js`:
    - The cache name includes `APP_VERSION`; deploy writes the git SHA into `web/js/core/version.js`.
    - Precache: the shell (`index.html`, CSS, all JS modules, `config.js`, data files, icons).
    - Navigations and `config.js` are network-first with a 3 s timeout and cache fallback.
    - Other same-origin GETs are stale-while-revalidate.
    - `/api/*` is never cached by the service worker.
    - Old caches are deleted on `activate`.
  - When a new service worker is waiting, show a small "Update available. Reload" banner. It is never shown while a workout is active, to avoid reloading mid-set.

  *Acceptance:*
  - Playwright with a service worker:
    - after the first load, `context.setOffline(true)` and a reload still render Home
    - a workout can be started, logged and finished offline, and shows "Saved offline…"
    - going back online drains the queue and the summary renders
  - A unit test asserts the precache list contains every file under `web/js/` and `web/data/` (so a new module can't be forgotten).
  - The manifest is valid JSON with all required fields. The icons exist at the declared sizes, asserted by reading the PNG headers.
  - `make check` passes.

### M15: Custom exercises

- [ ] **Users can create their own exercises (name, equipment group, primary and secondary regions) and use them like catalog exercises.**
  *Needs:* M6, M8.

  - Server: the three custom-exercise routes in PLAN § API, `tetsu-core` validation, `CustomExercise { id: "c_<uuid>", name: 1–60 chars, equipment: group, primary: 1+ regions, secondary: regions, minus primary }`, and `MemoryStore`/`DynamoStore` support. Store them under `CUSTOMEX#`.
  - Client:
    - Custom exercises are fetched on start and cached in `tetsu.settings.v1`, then merged into the catalog for search, the muscle map and the summary.
    - The picker gets a **New exercise** button (shown when a search has no results, and in a footer).
    - The form has a name field, equipment chips and a region multi-select drawn as a tappable body map.

  *Acceptance:* API tests for the custom routes (validation, isolation between users, delete keeps workouts readable). Playwright: create "Titan Belt Squat" with quads primary, it appears in search, adding it lights quads, finishing gives a summary showing its name. `make check` passes.

---

## Done

(Nothing yet.)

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
