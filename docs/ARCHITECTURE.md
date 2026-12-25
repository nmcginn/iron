# Architecture

## Shape

*As of M27. Update in every PR that adds, moves, or removes a module.*

```
Cargo.toml                    workspace (edition 2024, lints, size-optimised release profile, `s` + thin LTO)
Makefile                      help install run catalog icons card-data lambda fmt lint typecheck boundary test doc e2e infra-check check
package.json, biome.json, tsconfig.json, tsconfig.core.json, tsconfig.sw.json, playwright.config.js   dev tooling only
crates/
  tetsu-core/                 pure domain (M1); tests in tests/{records,validation,wire,properties,custom,routine}.rs
    src/model.rs              Workout, ExerciseEntry, SetEntry, ExerciseId, RecordKind, RecordValue, lb JSON writer
    src/validate.rs           validate(): PLAN § API limits, rounds weights, normalises to UTC
    src/metrics.rs            volume, exercise_volume, epley; integer-tenths helpers (D19)
    src/stats.rs              Stats, ExerciseStats; apply, rebuild, rebuild_before (D21), latest_sort_key (D23)
    src/summary.rs            summarize(): Summary, RecordHit, PerExercise
    src/progress.rs           ProgressPoint::of(): one workout as the Progress charts need it, from the same functions as records (M23)
    src/custom.rs             CustomExercise, Equipment, Region; validate_custom_exercise() (M15)
    src/routine.rs            Routine; validate_routine() (M22)
  tetsu-card/                 pure: the link-preview card (M18, D41); tests/card.rs saves every picture to target/tmp/cards/
    src/words.rs              Card::describe(&Summary, &[CustomExercise]): headline and its fallbacks, title, description
    src/draw.rs               Card::draw(): the PNG (tiny-skia shapes, ttf-parser glyphs)
    src/data.rs               what is built in: web/data/exercises.json and data/card.json (`make card-data`)
    fonts/                    Barlow Condensed (SIL OFL)
  tetsu-api/
    src/lib.rs                router(AppState { version, auth, store, site_url }); GET /api/health
    src/routes.rs             stats, workout, sharing, custom-exercise, routine (M22), progress (M23) and export (M25) handlers per PLAN § API; the fast path vs rebuild save (D23); `get_shared` is the one that takes no user (M17)
    src/preview.rs            GET /s/{id} and its card.png: what a shared link opens first (M18)
    src/error.rs              ApiError: status + `{"error": …}` body for every failure
    src/auth.rs               AuthMode and the UserId extractor: Dev bearer (local only) | API Gateway JWT claims
    src/store.rs              Store trait (load, get_*, list, all_workouts, atomic commit, the share link calls of M17, custom exercises of M15, routines of M22, workouts_since of M23, everything at once for M25), lowest_id_since() (the key range for a start time), StoreError
    src/memory.rs             MemoryStore (tests, make run), with a commit counter and forced conflicts
    tests/api.rs              every route and status code through the real router (oneshot)
    src/dynamo.rs             DynamoStore, the only AWS SDK user; pure item marshalling, commit request and cancellation mapping, tested without a client (M8, D26)
    src/bin/lambda.rs         lambda_http shell, AuthMode::ApiGateway, DynamoStore from `TABLE_NAME`, `SITE_URL`, JSON logs (M8)
    src/bin/local.rs          serves web/, /api and /s on :8080, AuthMode::Dev, MemoryStore
  tetsu-presignup/            Cognito pre-sign-up allowlist Lambda (M8)
    src/lib.rs                decide(email, allowlist) and the trigger handler; tests inline
    src/main.rs               lambda_runtime shell; reads ALLOWED_EMAILS
web/                          served as-is; no build step
  index.html                  single page (`<main id="app">`), hash routes
  config.js                   runtime config (dev default; overwritten at deploy)
  manifest.webmanifest, icons/   what a phone needs to install the app; PNGs rendered from icon.svg (M14)
  sw.js                       service worker: one cache per release, precache list, routing; stamped at deploy, imports nothing (M14, D37)
  css/app.css                 :root design tokens, the light theme's colours (M26) + all styles
  data/exercises.json         generated catalog, committed (M2)
  data/instructions.json      generated English steps, fetched on the first How to tap (M2, M20)
  js/main.js                  boot, `ctx` and the hash router (M5; sets body[data-ready])
  js/core/                    pure: workout, search, format (and the only place that knows kilograms, M21), backoff, uuid7 (M4); pending (save outcomes, M5); regions (M2), version; muscles (M6); fun, summary-view (M7); pkce, tokens (M11); routes, history-view (M13); updates (when to offer a new release, M14, and who gets the app saved offline, M17); share (sharing's rules and words, M17); custom-exercises (what makes a valid one, merging them into the catalog, what still has to be sent, and every exercise's name; M15); synced-list (the rules of a list kept on the phone and the server) and routines (M22); prefs (this phone's preferences) and rest (the rest timer) (M19); progress (weeks in the phone's time zone, volume and sets per week, and one exercise's line and records, M24) and chart (where bars, points and axis lines go) (M23); export (the CSV and JSON files, and what this phone hasn't saved put over what the server has) (M25)
  js/io/                      store.js (localStorage adapter, M4; keeps each person's things apart, D52; sessionStorage cache of the last summary view, M7); api.js (fetch + auth header), sync.js (pending queue + retry), catalog.js (the exercise list, M5, and the steps, fetched on the first How to, M20); auth.js (Cognito sign-in, token refresh; M11); updates.js (registers sw.js, notices and applies a new release; M14); custom-exercises.js (keeps them in step with the server, one request at a time; M15); progress.js (a year of points, kept for 10 minutes or until a workout changes; M23)
M15), routines.js, and synced-list.js, which does the work for both (M22)
  js/ui/                      dom.js (h, btn, svg), home, menu (the ☰ on Home and the build version, M27), workout, picker, pending (banner), summary (which state to show, M5), summary-body (the summary itself, for any screen that has one, M16); bodymap (one workout in two colours, or a week shaded by sets, M27), body-data (M6); login (M11); history, history-detail, history-row, confirm (the ask-before-deleting panel), share-panel (Share, Send, Copy and Stop, on the summary and history-detail) and share (the public page) (M17); slot (which workout the workout screen and picker work on: in progress or being edited, M13; or a routine, M22); update-banner (M14); exercise-form (make, change or delete an exercise, M15); how-to (the How to button and its panel, for the picker and the workout card, M20); routine-form (the same for a routine) and start-from (what Repeat and a routine share: the question, the stats, the new workout) (M22); rest-bar (the countdown on the workout screen) and settings (M19); progress and chart (SVG from core/chart.js) (M23), progress-exercise (one exercise) and progress-page (loading and failing, for both; M24); export-panel (Export data, in settings) (M25)
tests/
  js/                         node --test: core units, boundary, budget, catalog, infra-guard (M9; also pins the open API routes, M17), deploy and write-config (M12: workflow, runbook and .tf names agree), pwa and updates (M14), css and theme-colors.js (both themes' tokens and their contrast, for css.test and e2e; M26)
  e2e/                        Playwright specs against tetsu-local; fixtures.js gives each test its own dev user (M5); release-server.js plays the deployed site, stamped and able to publish a new release (M14)
tools/                        build-catalog.mjs + catalog-lib.mjs (M2; `make catalog`); write-config.mjs + write-config-lib.mjs (M12; deploy-time web/config.js from tofu outputs); write-version.mjs + write-version-lib.mjs (deploy-time version stamp) and render-icons.mjs (`make icons`) (M14); export-card-data.mjs + card-data-lib.mjs (`make card-data`, M18)
infra/
  bootstrap/                  state.tf (bucket), deploy.tf (OIDC provider, tetsu-deploy role, tetsu-app-boundary), tests/ (applied once by hand, local state) (M9)
  app/                        data.tf (table), compute.tf (Lambdas, roles, logs), api.tf (HTTP API) (M9), auth.tf (Cognito pool, Google IdP, web client, domain), hosting.tf (S3, CloudFront, ACM) (M10); tests/*.tftest.hcl
THIRD_PARTY_NOTICES.md        dataset MIT notice (text data only; never its images/videos)
docs/                         PLAN, ROADMAP, DECISIONS, ARCHITECTURE, DEPLOY (M12: runbook from empty account to login)
.github/workflows/            ci.yml (make check); deploy.yml (M12: a build job with no access to anything, then a CI-gated apply, config, S3 sync, invalidation)
```

## The rule

**Logic is pure, and I/O lives at the edge** (decision 4).

- **`tetsu-core`** may use `serde`, `time`, `uuid` and `thiserror`. It takes time as a parameter and never reads a clock. It never does I/O. Everything that decides a number the user sees lives here: validation, volume, Epley, records, stats and summaries.
- **`tetsu-card`** (M18) is held to the same rule, and `make boundary` checks both. It takes only a `Summary` and the custom exercises in it, so notes and owners can't reach a card.
- **`tetsu-api`** turns HTTP into calls to core and the `Store`. Handlers stay short: extract the user, validate via core, load, compute via core, store, respond. Only `dynamo.rs` knows DynamoDB exists, and its marshalling is pure functions so it can be tested without AWS.
- **`web/js/core/`** may use only the ECMAScript standard library. It's typechecked without the DOM lib. It may not use `Date.now()`, argument-less `new Date()`, `Math.random` or `crypto`. Actions take state in and return new state, without mutation.
- **`web/js/io/`** is the only browser code that touches `fetch`, `localStorage`, `sessionStorage`, `navigator.onLine` or Cognito endpoints.
- **`web/js/ui/`** renders state and wires events to core actions plus io. A rule that appears in ui instead of core is a bug.

This boundary is why the whole suite runs with no AWS account, no network and (outside e2e) no browser. It's also why a smaller model can work on one layer without breaking another.

## Testing

Run `make check`. The suite needs no credentials and no network. That is a property to defend, not a coincidence.

- **Rust core unit tests:** every records, Epley and validation rule, plus a `proptest` invariant (incremental `apply` equals `rebuild`).
- **Rust API tests:** handlers through `tower::ServiceExt::oneshot` on `MemoryStore`, covering every status code, user isolation, idempotent PUT, pagination and dev-auth rejection in API Gateway mode.
- **Rust adapter tests:** DynamoDB item marshalling round trips and conditional-write request building, as pure functions. The pre-sign-up allowlist decision is a pure function too.
- **JS unit tests (`node --test`):** workout actions, pre-fill, finish filtering, search ranking and speed, muscle load, formatting, backoff, PKCE (RFC 7636 vector), summary view model and `funEquivalent`.
- **Guard tests:** core boundary grep, CSS and catalog size budgets (no JS cap, D28), catalog invariants, infra cost guard (forbidden resource types), the exact list of API routes open without a token, and that the service-worker precache list names every file in `web/`.
- **E2E (Playwright, 380×800 and 1280×800):** run against `tetsu-local`. Covers the full workout flow, reload restore, flaky-save retry, offline finish, muscle map highlights, summary, history, sign-in, sharing (the visitor is a second browser context with no tokens), custom exercises, routines, and the installed app offline and across an update. Cognito is stubbed with `page.route`. Screenshots go to `test-results/`.
- **Infra:** `tofu fmt -check`, `tofu validate`, and `tofu test` with `mock_provider "aws"` asserting free-tier and security properties.

## Errors

- **Rust:** `thiserror` enums at module boundaries: `ValidationError` in core, `StoreError` in the store, and `ApiError` in the API, which maps to status codes. Every `ApiError` renders as `{"error": "<message>"}`, written for the person holding the phone. Internal details (AWS error codes, stack traces) go to the logs, never to the response. No `unwrap`, `expect` or `panic!` outside tests.
- **Browser:** io functions return `{ok: true, value} | {ok: false, error: {kind, message}}` rather than throwing across the io/ui boundary. `kind` is one of `offline`, `auth`, `invalid`, `server`, or `storage` (the phone's own storage is full or blocked). UI messages say what happened and what will happen next ("You're offline. Your workout is safe on this phone and will sync automatically."). A visitor to a shared link has no workout on this phone, so that screen, `main.js` when it fails there, and the public route's errors use their own words (`core/share.js`, `ApiError::DeadLink`).
