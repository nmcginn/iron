# Decisions

Short records of choices that would otherwise get re-litigated. Each says what was decided and why, in a few lines. The PR that landed it has the detail. Append as they are made, and amend rather than delete when one is reversed. Code comments cite these by number, so numbers are never reused or renumbered.

Decisions marked *setup default* were made while bootstrapping, without asking. The maintainer may overrule any of them in review of the setup PR. Unmarked ones were made by the maintainer during the setup Q&A (2026-12-18).

---

### 1. Rust Lambda backend, plain-HTML PWA frontend, OpenTofu on AWS

The backend is one Rust Lambda (axum routed through `lambda_http`) behind API Gateway HTTP API, with DynamoDB and Cognito, all in us-east-1. The frontend is hand-written HTML, CSS and ES modules on S3 + CloudFront. Infrastructure is OpenTofu. Rust gives cold starts in the tens of milliseconds and tiny memory use, which fits the free tier. No frontend framework keeps the app small, fast and legible (CLAUDE.md priorities 3 and 5). AWS SAM was considered and rejected in favour of OpenTofu, at the maintainer's choice.

### 2. One reviewable pull request per night

Work lands as one PR per night, from a scheduled routine running `/nightly`, sized as one complete change rather than to a line count. This keeps `master` releasable and a human on every change. The procedure lives in `.claude/commands/nightly.md`, so it can be improved by ordinary PRs. See `CLAUDE.md`. Roadmap tasks are written in enough detail (files, signatures, tests) for a smaller model to execute. The routine runs Sonnet at 1:07 AM America/Chicago, using the `iron` cloud environment (which allows `registry.opentofu.org` for `tofu init`).

### 3. CI is gated until M0

`.github/workflows/ci.yml` skips its checks until `Cargo.toml` exists, so the setup PR is green without pretending to test anything. M0 removes the gate as part of its acceptance criteria.

### 4. Pure logic, I/O at the edge

`tetsu-core` (Rust) and `web/js/core/` (JS) contain all rules and no I/O: no network, storage, DOM, clock or randomness. Adapters (`tetsu-api`'s store and auth, `web/js/io/`) and rendering (`web/js/ui/`) stay thin. This makes records, pre-fill, search and stats testable with plain unit tests, with no AWS and no browser. It is enforced by `tsconfig.core.json` (no DOM lib), a grep test over core, and `make boundary` on the Rust dependency tree.

### 5. Google is the only sign-in, gated by an email allowlist

Cognito user pool (Essentials tier, free to 10,000 MAU) with Google federation through managed login. Sign in with Apple was skipped (it needs a paid developer account), as was email and password. A pre-sign-up Lambda rejects any email not in `ALLOWED_EMAILS`, which comes from a GitHub secret and is never committed. That stops strangers from creating accounts on a public URL.

### 6. API Gateway HTTP API with its JWT authorizer, served under CloudFront `/api/*`

The authorizer validates Cognito access tokens before our code runs, so the Lambda only reads `sub`. Function URLs were rejected because we'd have to write and maintain JWT validation ourselves. Routing `/api/*` through the same CloudFront distribution makes the API same-origin, so there's no CORS to configure (*setup default* for the routing). HTTP API costs about $1 per million requests once outside the 12-month free tier, which is effectively $0 here.

### 7. Local-first in-progress workouts, idempotent saves

The active workout lives in `localStorage` and is written on every change. Finished workouts sit in a pending queue until a `PUT /api/workouts/{id}` with a client-generated UUIDv7 succeeds. History and stats need a network connection. A fully offline-first IndexedDB mirror with sync was rejected as too much machinery for 2–3 users.

### 8. Always-free posture

The account is older than 12 months, so only always-free allowances count:

- **DynamoDB:** provisioned 5 RCU and 5 WCU, inside the always-free 25/25. No autoscaling, no GSIs, PITR off. On-demand mode isn't covered by always-free. (*setup default* for provisioned capacity)
- **Lambda:** arm64.
- **CloudWatch logs:** 14-day retention.
- **CloudFront:** `PriceClass_100`.
- **Cognito:** Essentials.
- **Not free, but pennies:** the S3 storage used (a few MB) and API Gateway requests.

Anything billed by the hour is banned unless a decision is recorded first, and a test guards it.

### 9. Pounds only, stored as numbers rounded to 0.1

The Titan steps in 1 lb increments, and dumbbells need half-pounds. Weights are `weight_lb` everywhere. A kg display toggle is a later idea, and storage stays in lb.

### 10. Exercise catalog from hasaneyldrm/exercises-dataset, text only

The source is MIT for data. Its images and videos are © Gym visual and excluded. We keep cable, bodyweight, dumbbell, barbell, band and kettlebell equipment, which is about 1,080 exercises, rather than a hand-curated short list (maintainer's choice). So the picker needs search, equipment chips and a Recent section. The muscle vocabulary is normalised to 17 regions by a fixed table in PLAN, and an unknown term fails the build. Dataset ids are kept as our exercise ids. The generated JSON is committed, so nothing needs the network at runtime or in tests. The exclusion of `rope`, `leverage machine`, `smith machine` and the rest of the equipment list is a *setup default*.

### 11. Muscle map from react-body-highlighter's MIT polygon data

The polygons are vendored as a plain JS data module, with attribution, and rendered as inline SVG. Only the coordinates are taken, not React. Hand-drawing a body was rejected as hard to do well, and a stylised diagram is enough.

### 12. Changing a set's weight carries forward to later unchecked sets *(setup default)*

When you raise row 2 from 100 to 105, a later unchecked row that also said 100 becomes 105. Checked rows and rows with different weights are untouched. This saves a tap per set when adjusting mid-exercise. It's easy to remove if it surprises.

### 13. Everything is served with `Cache-Control: no-cache`; the service worker does the caching *(setup default)*

With no build step, filenames aren't content-hashed. Rather than invent a hashing pipeline, S3 objects revalidate by ETag on every request (cheap, mostly 304s), and the service worker provides speed and offline. Its cache name is versioned by git SHA.

### 14. Records rules *(setup default for the details)*

The maintainer chose the four records: heaviest, Epley e1RM, per-exercise session volume, and workout volume. The details below are setup defaults in PLAN § Records:

- Epley is computed only for 1–12 reps.
- Ties are not records.
- The first time an exercise is done is a "first", not a record.
- Bodyweight (0 lb) sets track most reps instead.
- Records compare against earlier workouts only.
- Summaries are snapshots taken at save time.

### 15. In MVP: notes, history with edit and delete, and "repeat a past workout"; not in MVP: modes, RPE, warm-ups, rest timer, templates

The maintainer chose this split. "Repeat a past workout" covers most of what templates would and costs almost nothing. The deferred items are in the roadmap's Ideas. *(Rest timer and templates scheduled by D43.)*

### 16. Deploy from GitHub Actions via OIDC on merge to `master`

No long-lived AWS keys. The deploy role is created once by the maintainer in `infra/bootstrap`, and it trusts only `master` of this repository (exact subject: D34). Terraform state lives in S3 with OpenTofu's native lockfile, so there's no lock table. The custom domain is at an external registrar, so ACM validation and the final CNAME are manual steps in `docs/DEPLOY.md`.

### 17. Dev-only npm tooling at the repo root *(setup default)*

Biome (format and lint), TypeScript (`--checkJs`, no emit) and Playwright are devDependencies in a private root `package.json`. JS unit tests use Node's built-in `node --test`, so there's no test-framework dependency. None of this is served.

### 18. M0 toolchain choices

Rust 1.100.1 and Node 24.24.0 (the current stable and the Active LTS; the roadmap's original 1.97.0 and 22.23.5 were stale) are pinned, and the session-start hook installs the pinned Node because the container ships 22, and the release profile is size-optimised (`opt-level = "z"`, LTO, stripped, `panic = "abort"`). npm dev dependencies are saved at exact versions (`package-lock.json` is committed) so nightly runs are reproducible. `make test` passes a glob to `node --test` because Node (22 and 24 alike) rejects a bare directory. `index.html` carries an empty `data:,` favicon so the smoke test's no-console-errors rule isn't tripped by `/favicon.ico`; real icons arrive in M14. The provider lock file lists linux and macOS hashes so it works on the maintainer's machine as well as CI.

### 19. Money-like arithmetic in tenths of a pound

`tetsu-core` sums volume and compares records in whole tenths (`i64`), and Epley is rounded half-up in integer arithmetic. Float sums of 0.1 lb weights drift (0.1 × 3 is 0.30000000000000004), and a drifting number could turn a tie into a "record". Weights round half away from zero (102.25 → 102.3), which matches JS `Math.round` for the non-negative weights we have. Whole-number pounds serialize as `100`, not `100.0`, so payloads match what the browser writes.

### 20. Summary and stats details PLAN left open *(setup default)*

- `last_done_at` is the workout's `started_at`, the same clock records are ordered by.
- `top_set` is the heaviest set, with more reps winning a weight tie, so the most-reps set for bodyweight work.
- A record needs a previous value to beat. An exercise done before but never at a weight (or never at 0 lb) has no previous `heaviest`, `e1rm` or `reps`, so that kind is not a record, same as `workout_volume`.
- A tie keeps the earlier workout as the holder.

### 21. Prior stats come from `Stats::rebuild_before`

"Compare against workouts that started earlier" is a core rule, so core owns it: `rebuild_before(workouts, target)` keeps only workouts ordered before `target` by `(started_at, id)` and never `target`'s own id, so an edited or moved workout is never judged against its old self. The API's slow path calls it rather than reimplementing the filter.

### 22. Catalog build details PLAN left open

- A "v. N" variant counts as having a base only if the base survived the equipment and cardio filters and has the same dataset `equipment` value (not just the same group), so a dropped exercise never causes a kept one to vanish.
- A word that opens a parenthetical counts as "first" in Title Case: "Curl (With Rope)", not "Curl (with Rope)". `pov` and `ez` are written as initialisms.
- Extra dataset quirks handled beyond PLAN's table: a bare trailing "male"/"female", underscores, and the "в°" mis-encoding of "°".
- The committed catalog is 189 KiB of the 200 KiB budget. Adding fields to `exercises.json` means trimming something else first.
- `instructions.json` is English only (`instruction_steps.en`, else the plain `instructions.en`) and about 495 KiB. It is lazily loaded and outside the 200 KB catalog budget.
- Output is one exercise per line, sorted by id, so regenerating is byte-identical and a dataset update diffs readably.

### 23. Store writes are one atomic `commit`, and the fast path is decided from the stats

- PLAN § Storage says "write the workout, then write the stats". Two writes can be split by a crash or a lost conflict. If the workout lands but the stats don't, the client's retry sees an identical workout, writes nothing, and the stats stay wrong for good. So `Store::commit(user, change, stats, expected_version)` applies the workout (put or delete) and the stats together, or neither. `DynamoStore` (M8) does this with one `TransactWriteItems`: still one conditional write per request. PLAN's observable contract is unchanged.
- `Store::load(user, id)` returns stats, version and the existing workout in one call, so the deployed store can keep to one read per request.
- The create fast path needs "is this newer than every saved workout?" without reading workouts. `Stats::latest_sort_key()` answers it from the stats: the maximum `(last_done_at, last_workout_id)` over exercises. That is also correct after a back-dated save, where "the last item by id" would not be.
- Listing is newest by **id** (UUIDv7, so creation order), as PLAN's `sk` ordering implies. A back-dated workout appears by when it was logged, not by when it happened.
- Conflicts retry 3 times by re-reading everything, then 409. The `tetsu-lambda` binary refuses to start until M8 gives it a real store, rather than run on `MemoryStore` and lose data.
- `async-trait` is a dependency of `tetsu-api` only, so `Store` can be `Arc<dyn Store>` and the binaries pick the implementation at startup.

### 24. Client workout state details the roadmap left open

- An in-progress set is `{weight_lb, reps, done}` and keeps wire names (snake_case) throughout, so the object in `localStorage` is the object that gets PUT. `finish` strips `done`. Time enters core as Unix milliseconds (`now`) and is written as RFC 3339 UTC at whole seconds.
- `finish` clamps `ended_at` to between `started_at` and `started_at + 12 h`. A workout left open overnight would otherwise be rejected by the server (`TooLong`) and sit as a failed save for a trivial reason.
- Caps from PLAN § API (30 exercises, 30 sets, 2,000 notes characters counted as code points) stop at the action, so the UI can't build a workout the server will refuse. Out-of-range indexes and non-numeric input return the same object, so a half-typed field never wipes a row.
- Search: every typed word must be a substring; the rank is "name starts with the first word", else "any typed word starts a word", else any match. The equipment chip narrows **Recent** too (PLAN is silent; showing a barbell row under the Cable chip looked wrong). The full catalog is returned for an empty query, so the UI chooses how many rows to draw.
- `io/store.js`: a pending item is `{id, workout, failed?: {status, message}}`; `enqueuePending` replaces by id. Unreadable active or pending JSON is copied to `tetsu.active-corrupt.v1` / `tetsu.pending-corrupt.v1` (first copy wins) before anything can overwrite it, because losing sets to a truncated write is the one thing this app must not do. Writes return `{ok:false, error:{kind:"storage"}}` instead of throwing, so the UI can say the workout is not safe. `finishToPending` enqueues before it clears the active slot: a crash in between leaves the workout in both places, never neither.

### 25. Workout UI details the roadmap left open

- **Start goes straight to the picker**, since an empty workout has nothing to show. Home → first ✓ is Start, pick an exercise, ✓.
- **Value changes repaint in place; structure changes rebuild.** Weight, reps and ✓ update the existing inputs, so a tap on ✓ is never lost to a re-render and a half-typed "10." isn't reformatted. Add, remove and move rebuild the cards. Every change is written to storage before either kind of paint.
- **A set's ✕ is hidden once the set is checked.** Remove set has no confirmation (PLAN) and no undo, so a stray tap must not delete a logged set. Uncheck it first.
- **Numeric fields select their text on focus**, so typing replaces the "0" instead of making "450".
- **Narrow layout is two lines per set** (weight over reps, one tall ✓ beside them). One line cannot hold four 44 px steppers, two 20 px numbers and a 48 px ✓ at 320 px. From 520 px it is one line.
- **The save decision is core's** (`core/pending.js`, `saveOutcome`): 2xx saved; 401 sign-in; 408, 429, 5xx and no response retry; any other 4xx failed. `io/sync.js` only carries it out. A 401 keeps the queue and stops retrying until the next `drain` (M11 triggers that after sign-in).
- **A failed (4xx) workout stays in `pending`** with its error and a Copy workout JSON button on Home and the summary.
- **The M5 summary placeholder asks the server** (`GET /api/workouts/{id}`) when reloaded after the save, so the screen is never blank. M7 replaces the view and keeps the lookup.
- **e2e tests give each test its own dev user** by stubbing `config.js`, because the local server's in-memory store is shared by all tests. Retry timing is driven with `page.clock`, not real 2 s and 4 s waits.
- **Size**: `web/js` is 61,380 of 61,440 bytes after this change. See the open question on M6.


### 26. DynamoStore and presignup details the roadmap left open

- **Reads are strongly consistent.** The stats version check would catch a stale read, but only by failing the save. Three users never approach the 5 RCU, and a history list that omits the workout just saved would look like data loss.
- **`load` is one `BatchGetItem`** (stats + workout). If DynamoDB returns `UnprocessedKeys` (throttling) the request fails with a 500 rather than treating the keys as absent: an absent stats item reads as "new user", and the next commit would write fresh stats over real ones. The client retries a 500.
- **The stats condition uses expression attribute names** (`attribute_not_exists(#pk) OR #version = :expected`), so no attribute can collide with DynamoDB's reserved words. The roadmap spelled it without the `#`; the meaning is identical.
- **A cancelled transaction is a `Conflict` only for `ConditionalCheckFailed` or `TransactionConflict`.** The workout half has no condition, so the first can only be the stats version moving; the second is another transaction on the same item, which a re-read also fixes. Throttling or size errors are `Backend` (500), not a retry loop.
- **Paging.** `list_workouts` passes `after` as `ExclusiveStartKey`, which DynamoDB accepts even for a key that no longer exists. `all_workouts` follows `LastEvaluatedKey`, which is the documented rebuild path.
- **Custom-exercise items are not marshalled yet.** `CustomExercise` and its `Store` methods arrive in M15, which now owns that marshalling and its round-trip test.
- **Release profile** is now `opt-level = "s"`, thin LTO, as the roadmap specified (D18's `z` + fat LTO was a guess). `panic = "abort"` stays, since a panic in a Lambda should end the container, not continue with unknown state.
- **Logs** are JSON via `tracing`. `store error` lines moved from `eprintln!` to `tracing::error!`, and `tetsu-local` prints them with the plain formatter. The presignup trigger logs that a sign-up was refused, never the email.
- **Presignup rejects on every unclear input:** a missing or blank email, or an unset/blank/comma-only `ALLOWED_EMAILS`. Cognito shows the Lambda's error text as "PreSignUp failed with error <text>.", so the message is not shown bare; M11's login screen should show it verbatim as written there.


### 27. Infra for the data, compute and API half (M9)

- **The deploy role cannot make itself or a Lambda more powerful.** The roadmap said "a policy scoped to `tetsu-*`", but the deploy role is itself `tetsu-deploy`, so a `role/tetsu-*` grant would let it rewrite its own permissions. IAM statements are limited to roles named `tetsu-app-*`, and `iam:CreateRole` requires the `tetsu-app-boundary` permissions boundary (table item actions and log writes only). The Lambda roles carry it. The cost is one extra bootstrap policy.
- **Statements that can't be scoped say why.** API Gateway, Cognito, CloudFront and ACM ids are generated, and `logs:DescribeLogGroups` has no resource level. Their grants use `*` or a service-wide path, with a comment where they sit.
- **Policies are written with `jsonencode`, not `aws_iam_policy_document`,** so `tofu test` can parse and assert them. Under `mock_provider` a data source's `json` is a random string.
- **Bootstrap state is local and never committed.** It creates the bucket the app state lives in. The OIDC provider is created, not looked up, and there is one per account: import it if it exists.
- **The Lambda roles get exactly the item actions `DynamoStore` calls** (`GetItem`, `BatchGetItem`, `Query`, `PutItem`, `DeleteItem`). No `Scan`, no `UpdateItem`, no index ARN.
- **Log groups are created by OpenTofu** with 14-day retention. The functions log JSON into them via `logging_config`.
- **The HTTP API has the `$default` stage,** so `/api/...` reaches the Lambda unprefixed. Throttling is 10 rps steady, burst 20. `GET /api/health` is the one open route.
- **`jwt_issuer` and `jwt_audience` are temporary variables** so the authorizer validates before M10's Cognito exists. M10 deleted them (D31).
- **`infra-guard` forbids more than the roadmap listed:** EC2, EIP, KMS keys, Secrets Manager, Route 53 zones, WAF, global tables, plus on-demand billing, autoscaling, GSIs, PITR, log retention other than 14, and a CloudFront price class other than 100. Each bills monthly or breaks D8. It strips comments first, so explanations of why don't trip it.

### 28. No size cap on app JS

The maintainer answered the open question from the M5–M9 nights: remove the 60 KB cap on `web/js` entirely, rather than raising it, splitting generated data out under its own cap, or trimming code to fit. There is no replacement budget or quota. `tests/js/budget.test.js` no longer checks JS. The CSS (15 KB) and catalog (200 KB) caps are unchanged, since the decision covered JS only. Speed still matters (CLAUDE.md priority 3): no framework, no build step, the 16 ms search bar, and class-toggling for the muscle map all stand. This unblocks M6, M7, M11, M13, M14 and M15.

### 29. Muscle map details (M6)

- **Polygons are vendored as data only**, converted from `giavinh79/react-body-highlighter` (MIT) to `web/js/ui/body-data.js` and keyed by our region ids. None of the library's code is used. Head, neck and knees are drawn in the base body colour; left and right soleus are merged into `calves`. The back view's soleus polygons run past y = 2000 and are clipped by the `0 0 1000 2000` viewBox, as in the library.
- **`updateBodyMap` toggles classes and nothing else.** It keeps its own region → polygons index, so an update walks 17 regions and never queries the DOM. Colours are CSS tokens (`--muscle-base`, `--muscle-secondary`, `--muscle-primary`).
- **The preview is a dashed outline for any region the hovered or focused exercise works** (primary or secondary), so it never looks like something already in the workout. On touch there is nothing to preview: a tap adds the exercise and returns to the workout, which is the one-tap flow (priority 2). The picker's map therefore shows the workout so far, and the workout screen shows the result.
- **Each map has a text twin.** `describeLoad` gives "Working: Chest. Also: Front delts, Triceps." in body order. It is the caption beside the map and the map's `aria-label`, so colour is never the only channel.
- **Maps are 9rem tall (about 150 px wide for the pair)** on both screens, so the picker's results start in the top half of a 380×800 phone.


### 30. Summary screen details (M7)

- **Words live in core, the server decides records.** `summaryViewModel` only phrases the server's `Summary`; it never recomputes a record. A tie arrives as no `RecordHit`, so it shows nothing celebratory ("Matched your best (200 lb)").
- **Percentages round down.** 99.6% of your best reads "99%", never "100%" for a workout that is not a tie.
- **`funEquivalent` counts round down** ("about 3 grand pianos" never claims more than was lifted), so 15 lb is exactly one bowling ball, and the largest object by weight whose count is 1–20 wins (so 3,000 lb is one compact car, not three pianos). Beyond 525,000 lb nothing lands in range and the school bus is reported with its real count rather than dropping the line.
- **The headline is "New volume record!" or "Workout saved".** There is no "first workout ever" headline: `previous_best_volume_lb: null` also happens when an edited workout is the earliest, so the comparison line says "Nothing to compare against yet" instead of claiming more than the server knows.
- **The view model is cached in `sessionStorage` (`tetsu.summary.v1`), latest workout only,** so a reload needs no network. It is a convenience, never the only copy, so its failures are quiet. `sync` clears the cache for an id on every 2xx for it, so an edit (which re-saves the same id) can't show old numbers after a reload. A workout still in the queue never shows a cached view.
- **The count-up runs once per visit** (900 ms, ease-out, lands exactly on the volume) and is skipped under `prefers-reduced-motion`. The animating number is outside any live region so a screen reader isn't read every frame.

### 31. Cognito and hosting infra details (M10)

- **The authorizer's issuer and audience come from the pool and client** (`https://<pool endpoint>`, `[tetsu-web client id]`). `jwt_issuer` and `jwt_audience` are gone, so there is nothing to keep in step by hand.
- **The pool is ESSENTIALS with open self-sign-up and Google as the only provider.** Google's first sign-in has to create a user, so admin-only creation would block it. The pre-sign-up trigger is the gate (D5), and a `tofu test` fails if it is unwired. The client lists `Google` alone, so Cognito's own email-and-password sign-up is never offered. Its only non-OAuth auth flow is `ALLOW_REFRESH_TOKEN_AUTH`.
- **The domain prefix is `tetsu-<random_id hex>` as the roadmap said.** This adds the `hashicorp/random` provider (infra only; the browser still ships no dependency). The hex lives in state, so it never changes.
- **The classic hosted UI is used, not managed login v2.** `identity_provider=Google` on the authorize URL (M11) goes straight to Google, so there is no Cognito page to brand, and v2 needs a branding resource for nothing.
- **Managed CloudFront policies are named by their documented ids** (CachingOptimized, CachingDisabled, AllViewerExceptHostHeader), not looked up, so `tofu test` can assert which one `/api/*` uses. Under a mock provider a data source's id is random.
- **The certificate carries `region = "us-east-1"` explicitly.** The provider is already there; stating it on the resource means moving the provider can't silently break CloudFront.
- **The first apply is two-pass.** The domain lives at a registrar, so nothing can add the validation record, and `aws_acm_certificate_validation` waits for it. M12's runbook applies `-target=aws_acm_certificate.site`, then the record is added, then the full apply.
- **The bucket has `force_destroy`.** It only holds a copy of `web/`, which every deploy rewrites.
- **The deploy role's existing grants cover everything created here** (`cognito-idp:*`, `cloudfront:*`, `acm:*`, `tetsu-web-<account>` S3, `lambda:*` on `tetsu-*`), so `infra/bootstrap` is unchanged and need not be re-applied.

### 32. Browser sign-in details (M11)

- **Rules in core, redirects in io.** `core/pkce.js` builds every URL and form body and parses the callback; `core/tokens.js` decides when a token needs refreshing (under 5 minutes left) and `mustSignIn`. `io/auth.js` only redirects, fetches and stores. The S256 challenge is checked against the RFC 7636 Appendix B vector.
- **`tetsu.auth.v1` holds `{access_token, refresh_token, expires_at_ms}`.** The id token is never kept. Tokens are not user data: unreadable JSON means signed out, and nothing here ever touches `tetsu.active.v1` or `tetsu.pending.v1`.
- **The verifier and state wait in `localStorage` (`tetsu.auth-flow.v1`), not `sessionStorage`,** so a home-screen app that is restored between leaving for Google and coming back still completes. It is deleted on the first callback, success or not.
- **Offline is never "signed out".** A refresh that can't reach Cognito (or gets a 5xx) keeps the tokens, and a 401 during it is a retry, not a sign-out. Only a 4xx from the token endpoint drops the tokens. A 401 that survives a successful refresh also drops them (the server will never accept this session), so `#/login` can't loop.
- **A workout in progress is never bounced to `#/login`.** With one active the app stays put and the pending banner shows a Sign in link; the login screen links back to the workout. With none, a signed-out person goes to `#/login`, and the pending queue is shown there with what will happen to it.
- **Cognito's `error_description` is shown as it arrived,** prefixed only by "Couldn't sign you in." So the pre-sign-up message ("This Tetsu is invite-only. Ask the owner to add your email.") reaches the person unedited.
- **Sign out is one tap with no confirmation** (nothing is lost by it) and ends the Cognito session through `/logout`.
- **Not verifiable without AWS:** that Cognito's token endpoint sends CORS headers to the app origin, and the exact shape of the redirect after a pre-sign-up rejection. Both are on M12's smoke-test list.


### 33. Deploy workflow and runbook details (M12)

- **A deploy ships the commit CI tested.** `workflow_run` checks out `workflow_run.head_sha`, not whatever `master` has moved to, and runs only after a successful CI on a push. `workflow_dispatch` is the manual path. Deploys are serialised in the `deploy` concurrency group and never cancelled, since a half-applied stack is worse than a queued one.
- **Two switches keep an unfinished setup green.** (One switch since D34: `AUTO_DEPLOY`.) The job is skipped (not failed) when `AWS_ROLE_ARN` is unset, and the automatic path also needs `AUTO_DEPLOY=true`, set only after the first full deploy. Without the second, a merge between the first pass and DNS validation would hang for up to 90 minutes in `aws_acm_certificate_validation`. Manual dispatch ignores `AUTO_DEPLOY`.
- **The first apply is a `first_pass` input on the workflow, not a laptop command.** It targets `aws_acm_certificate.site` *and* `aws_cognito_user_pool_domain.tetsu`: the roadmap named only the certificate, but the Google OAuth client needs `google_redirect_uri` (which comes from the Cognito domain) before `GOOGLE_CLIENT_ID` can exist. The two Google variables are placeholders until step 4, since neither target uses them. The DNS records and redirect URI are printed in the job summary. Running it in CI means the maintainer needs no local `tofu init` against the state bucket.
- **`config.js` is generated, never committed.** `tools/write-config-lib.mjs` (pure) turns `tofu output -json` plus `DOMAIN_NAME` into the module `io/auth.js` reads, and refuses a missing output, a non-Cognito domain or a malformed app domain, so a bad deploy fails before the sync rather than shipping an app nobody can sign in to. The redirect URI is `https://<DOMAIN_NAME>/` with the slash, matching `callback_urls`.
- **Secrets only ever appear in `env:`** (a test enforces it), `allowed_emails` is a JSON list in its secret, and the only AWS credential is the OIDC role. `tofu_wrapper: false` keeps `tofu output -json` clean.
- **The runbook and the `.tf` files are tied by a test.** `docs/DEPLOY.md` carries a reference table of every variable and output in both stacks, and `tests/js/deploy.test.js` fails if either side is renamed alone. It also checks the workflow's `TF_VAR_*` set against `variables.tf`, its `-target`s against real resources, and its step order.
- **Not verifiable without AWS:** that `tofu output` after a targeted apply returns `acm_validation_records` (it depends only on the certificate, so it should), that `pip install cargo-lambda` brings a working zig on the runner, and the pinned action majors (`aws-actions/configure-aws-credentials@v4`; Dependabot will offer newer). The first real run is the test.

### 34. Deploy path review before the first real apply

- **The deploy role trusts `repo:nmcginn@2986379/iron@1502351334:ref:refs/heads/master`.** Repositories created after 2026-07-15 get GitHub's immutable OIDC subject, which carries the owner and repository ids. This one was created on 2026-12-18, so the plain `repo:nmcginn/iron:…` form would have refused every deploy. The ids are public. `github_repo` rejects a value without them. The trust is narrower than before: someone who later took over the name could not use it.
- **`AWS_ROLE_ARN` and `STATE_BUCKET` are secrets, and the account id is masked.** The repository is public, so its run logs are too, and both values contain the account id. A job's `if` can't read secrets, so `AUTO_DEPLOY` alone now keeps an unfinished setup green, and a manual run without the role fails at the credentials step. `DOMAIN_NAME` stays a variable: certificate transparency logs publish it anyway, and masking it would garble the DNS record in the first-pass summary.
- **The certificate wait is 30 minutes.** The role's credentials last an hour and the provider waits 75 minutes by default, so a slow validation could have ended with OpenTofu unable to save its state.
- **State locking is switched on** (`use_lockfile=true`). D16 assumed it, but S3 locking is opt-in.
- **`aws-actions/configure-aws-credentials` is v6**, which runs on Node 24.
- **Checked:** `pip install cargo-lambda && make lambda` builds both arm64 zips on Linux x86-64 (2.9 MB and 0.7 MB). The rest of D33's "not verifiable without AWS" list still stands.

### 35. First real deploy: what it confirmed

The first pass and the full deploy both succeeded on 2026-12-23, and the maintainer ran the smoke test on the real site.

- **D32's assumptions hold.** Sign-in completes in the browser, which it could not if Cognito's token endpoint refused the app's origin. A Google account that is not on the allowlist is refused correctly.
- **D33's hold too.** A targeted apply does output `acm_validation_records`, and `pip install cargo-lambda` works on the runner.
- **The public run logs were searched after the deploy:** no AWS account id in any ARN or bucket name, and no email address.
- **`AUTO_DEPLOY` is on.** Merging to `master` now changes the live site for real users, so "never leave `master` broken" means production.
- **Not yet reported:** that a second workout compares against the first, and that a set logged offline on the real site survives a reload. Both have e2e tests against the local server.

### 36. History details (M13)

- **An edit has its own storage key, `tetsu.editing.v1`,** not the active slot, so fixing last week's typo mid-workout cannot touch the sets being logged. The workout screen and picker take a `Slot` (`ui/slot.js`) and don't know which one they are changing. One edit at a time. Every change is on disk before the repaint, as for the active workout.
- **A draft counts only once something changed.** Its `changed` flag stops an edit that was opened and left from nagging. A changed one is offered on Home ("Continue editing"), and editing a different workout asks before dropping it.
- **The ✓ still decides what is saved while editing.** Sets start checked, and a set added during an edit starts unchecked like any other. The screen says so, since a set that isn't ticked is dropped.
- **The save queue compares contents, not only ids.** `sync` used to drop the queue entry by id after a 2xx, so an edit made while an older copy of the same workout was on its way was lost. An entry now leaves the queue only if it still holds exactly what was sent.
- **While an edit waits to save,** the detail screen shows the queued sets with no volume or records (the stored ones describe the old sets), and Delete is unavailable, because a delete could overtake the save and the save would bring the workout back. A refused (4xx) edit is never re-sent, so that one can be deleted.
- **Going back to the list restores your place,** by fetching again as many rows as were loaded. Opening it from Home starts at the top.
- **Dates use the phone's locale and time zone** through `Intl`; core takes both as options so tests pin them.

### 37. Service worker details (M14)

- **A release is cached whole and never patched file by file.** The roadmap asked for stale-while-revalidate on static files. With about 40 modules and no bundler, a signal lost half-way through revalidating would leave new modules importing from old ones, and the app would not start offline with a workout in progress (priority 1). So files come from the release's own cache, and what is refreshed in the background is the next release: it installs completely or not at all.
- **`sw.js` is the release marker.** The deploy stamps the commit into it and `core/version.js` (`tools/write-version.mjs`) and uploads `sw.js` last, so a phone can't save a half-uploaded release. It imports nothing, because browsers re-check imports too, so its few routing rules live in it and not in `core/`. It is a classic script, which every browser supports.
- **`index.html` and `config.js` are network-first with a 3 s limit** (PLAN § Risks). After one timeout the next file doesn't wait again, so a weak signal costs 3 s per open, not 6. A fresh `config.js` is kept. A fresh `index.html` is not, since offline it must match the files saved with it. For one visit after a deploy a new `index.html` can therefore run with the old CSS and JS.
- **Only files on the precache list are ever answered from the cache,** matched without the query, so `/api/*` replies and sign-in codes never enter it.
- **The update banner is hidden during a workout and while editing one.** It sticks to the bottom so it never moves a button, and nothing switches until Reload is tapped or every Tetsu tab is closed. The app also looks for a release when it comes back into view, at most hourly, because a home-screen app can go days without a page load.
- **No service worker when the version is `dev`,** so `make run` always shows the file just edited. The e2e tests use a stamped release (`tests/e2e/release-server.js`).
- **Tapping Sign in while offline explains itself.** The app can now be open with no network, and leaving for Google would have landed on the browser's error page.

### 38. Workouts can be shared by public link

The maintainer asked for it in issue #22 and settled the open points on 2026-12-24. This reverses PLAN's original "no sharing" non-goal for one case, a read-only link to one workout. Feeds, friends and profiles stay out. Built in M16 and M17.

- **Links are live and last until the owner stops sharing** or deletes the workout. A frozen copy was rejected: it would go stale after an edit, or make every save update a second item.
- **The workout id is the link's key.** It already has 74 random bits, and nothing is public until the owner shares it. A separate random token would have to be stored on the owner's side too, to be found again. The accepted cost is that sharing the same workout again revives the old link.
- **Previous bests are public, notes are not.** The page is meant to match the summary screen, which shows previous bests and has no notes.
- **The public read makes two single-item reads,** an exception to priority 3's one-query rule. Finding the workout from its id in one read would need an index (D8 has none) or the owner's id in the link.
- **The public route has its own throttle** (2 per second, burst 10), so a stranger can't use up the 5 RCU that saves depend on.
- **A hash route, so chat apps preview the link as plain "Tetsu".** *(Replaced by D41.)* They never see the part after `#`. A preview with the workout's numbers would need HTML rendered on the server, and is out of scope.
- **Sharing comes before custom exercises (M15),** which then also has to send their names and muscles to the shared page.

### 39. Muscle map on the summary (M16)

- **`ui/summary-body.js` draws the summary and `ui/summary.js` decides when.** Saving, offline, failed, "Saved ✓" and Done belong to the person who logged the workout. Everything else is the same for a visitor to a shared link, so M17 uses the same function.
- **A redraw with the same view does nothing.** Sync events redraw the summary, and the ones right after a save used to replace the volume while it was still counting up, which jumped it to the final number. Now the count-up finishes and the map isn't touched.
- **The cached view keeps exercise ids, not the muscle load,** so its key is now `tetsu.summary.v2` (this replaces D30's v1). The colours are worked out from the catalog each time.

### 40. Sharing details (M17)

- **The app's start-up sync waits until a visitor leaves the shared page.** Opening a link must not change anything on the phone (PLAN § Sharing), and start-up normally saves the queue, refreshes the stats and may refresh or drop the sign-in. A waiting workout stays queued, and saves as soon as any other screen opens.
- **A link that can't be a workout id is called dead without asking the server,** and everything under `#/share` is the share screen. Otherwise a link cut short in a chat would show a stranger the sign-in page.
- **History shows a "Shared" badge at the top as well as the panel,** which can be a long way down.
- **`infra-guard` reads every route in `infra/` and fails if one other than health and shared is open.** `tofu test` can only check resources it names, so it would miss a new one.
- **The stage names the shared route by reference,** which is what makes OpenTofu create the route before its throttle.
- **Accepted: a refused (4xx) edit hides the sharing controls,** because the task offers no Share while an edit is unsaved. To stop sharing such a workout, the owner has to delete it.

### 41. Link previews show the muscle map (M18)

The maintainer asked for previews and chose the muscle map from five mocked-up directions (a big number, the map, an iron plate, a fun-fact poster, a logbook page). This replaces D38's "out of scope".

- **An ordinary workout has no headline, and that is the design.** The maintainer asked for the text to cope without a record. A filler line like "Workout complete" says nothing, so the muscles take its place and grow (PLAN § Link previews has the order).
- **The link is a page of its own, `/s/<id>`, that hops to the app.** Serving the app itself there would mean building `index.html` into the Lambda and keeping two copies of a release in step. The hop is a script and not a refresh tag, which some preview readers follow.
- **The Lambda draws the picture when asked and nothing stores it,** so an edit or Stop sharing takes effect at once and there is nothing to clean up. Having the owner's phone draw and upload it was rejected: that needs storage and goes stale.
- **`tiny-skia` and `ttf-parser` draw it, not an SVG renderer.** Lines have to be measured to pick a size that fits, which needs the font anyway, and the shapes are only polygons and glyphs. Both are pure Rust. With the fonts and catalog they add about 330 KB to the zipped Lambda (3.3 to 3.6 MB, measured on an x86 build).
- **Barlow Condensed is built into the Lambda** (two weights, Latin only, SIL OFL). There are no system fonts there. The browser still loads no web font.
- **`make card-data` copies the outlines, labels and colours from `web/`,** and a test fails when the copy is out of date. The catalog is read straight from `web/data/`.
- **The two new open routes allow 1 request a second each.** With the shared route's 2, strangers are held to 4 a second against the table's 5 RCU.
- **The site's address comes from `SITE_URL`.** Picture addresses must be absolute, and CloudFront doesn't pass on the host that was asked for.
- **Accepted: a card already in a chat outlives Stop sharing.** Chat apps keep their own copy. The Share panel says so.
- **The drawing crates are built for speed, not size.** It cut a card from about 88 to 55 ms on a full core. The Lambda's 256 MB gets roughly a seventh of one, so expect around 0.4 s there; this hasn't been measured on AWS.

### 42. Custom exercises (M15)

- **They are local-first, though the roadmap only asked for a cache.** The gym has bad Wi-Fi, and an exercise that can't be made there is no use. The phone keeps a list of what the server hasn't been told, and a fetch never drops those. Saves, fetches and deletes take turns, so a fetch can't lose a new exercise and a late save can't bring back a deleted one.
- **Edit and Delete are in the app too.** The roadmap named only the form for making one, but a typo that can never be fixed would sit in the picker for good. Delete needs a connection: one kept for later could be undone by another phone's edit.
- **Saving goes back to the picker, not straight into the workout.** The new exercise is the top result, so it is one more tap, and the same whether it was made or edited.
- **The body map has the same choices as buttons under it.** Forearms and biceps on a 380 px screen are nowhere near 44 px wide.
- **Names stay out of the card's picture.** Its font has Latin letters only. A name reaches just the preview's description, which the chat app draws in its own fonts, so any script works.
- **A shared workout's own exercises are never added to the visitor's.** They live only on that screen.
- **Accepted: the open routes can now pass 5 RCU.** Each custom exercise in a shared workout costs half a unit more per view, so a workout with two of them costs 2, and 8 a second at the full 4 requests. Only a flood on such a link gets there, and a throttled save stays on the phone and retries. A `Query` over all of the owner's exercises would usually cost less for two or more, but the roadmap asked for `BatchGetItem`, which never reads the ones that aren't shared.
- **Accepted: "Deleted exercise" can flash on a new phone,** until the list arrives a moment after the workout.

### 43. What comes after the MVP (M19 to M26)

With the MVP live, the maintainer picked seven features on 2026-12-24: rest timer, exercise instructions, kg display, named routines, progress charts, data export and a light theme. Gym-floor features go first. Weight suggestions, warm-up sets, Titan modes and Sign in with Apple were offered and stay in Ideas.

**Sets per muscle count a secondary muscle as half a set.** The maintainer decided this on 2026-12-24, replacing a planning default that counted main muscles only. Compound exercises make up much of their training, and counting only the main muscle would understate what the others did.

The details below are *planning defaults*: chosen while writing the tasks, without asking. The maintainer may overrule any of them before its task is built.

- **Rest is on by default, at 1:30, with one length for every exercise.** Per-exercise lengths would need a setting on every card. No sound and no notification (PLAN § Rest timer says why).
- **Preferences stay on the phone.** Syncing them would need a new item and rules for conflicts, to save one or two taps on a new phone.
- **Kilogram steps are 0.5 for cable and 2.5 for the rest.** The Titan's own step in kilograms hasn't been checked.
- **Routines hold exercises only, no target sets or weights.** Targets would be the start of programs, which PLAN rules out, and the last session's sets are already the target.
- **Charts are worked out on the phone from one point per workout.** The server doesn't know the time zone, so it can't say which week a Sunday-night workout belongs to.
- **Light theme has no switch.** It follows the phone, and comes last so that it is checked against every screen once.

### 44. Rest timer and Settings (M19)

- **A set that didn't reach the disk starts no rest.** The warning about it is what needs reading then.
- **The bar keeps its place at the end of the page while idle.** Without that, Skip or an untick at the bottom of the page would shorten it, and the cards would jump. With the timer off there is no gap.
- **The buzz only happens on the workout screen, within 2 seconds of zero.** The timer isn't running on the other screens, and a buzz when a locked phone wakes a minute late would mean nothing.
- **Accepted: the bar can cover the next ✓** when that sits at the bottom edge of the screen. A bar that scrolled the page to avoid it would move the cards under a thumb.

### 45. Exercise instructions (M20)

- **Every exercise in the catalog gets a button, and a test makes that true.** Which ids have steps is only in the 500 KB file, which nothing may load before the first tap. All 1,046 have them, and `catalog.test.js` fails if a regenerated catalog has one that doesn't. The alternative was a flag on each exercise in `exercises.json`, a change to its contract to say the same thing 1,046 times. If the two files ever disagree on a phone, the panel says there are no steps.
- **A screen keeps its open panels and puts the same ones back when it redraws.** Remembering only which were open would load and draw them again, and a load under way would finish in a panel nobody can see.
- **Loading gives up after 20 seconds.** On one bar of signal a request can hang for good, and Try again is better than waiting.
- **The arrow on the button is on the card only.** There the button sits beside plain text of the same colour. In the picker it stands where Edit does, and drawing the arrow 60 times made a page of results about a third slower to draw.

### 46. Named routines (M22)

- **One set of rules keeps both lists in step with the server.** Custom exercises and routines use `core/synced-list.js` and `io/synced-list.js`, and `tests/js/synced-list.test.js` runs every rule for both, so they can't drift apart. Each kind keeps its own storage key and field names.
- **To the picker, a routine is a workout with no sets.** The picker and the exercise form work on it unchanged, apart from two phrases ("In routine", and what to do at 30 exercises) that the slot supplies.
- **Home lists routines by name,** with "Day 2" before "Day 10". The server promises no order, and buttons must not swap places between visits.
- **Home redraws them only when the list really changed:** a new phone's first fetch, a change from another phone, or another person signing in. That can move what is below the section once, but never **Start workout**. The alternative was showing the wrong list until the next visit.
- **Back asks before dropping changes** to a routine, unlike the exercise form, because picking ten exercises again is real work. The phone's own back button doesn't ask, and neither does a reload.
- **Update available stays hidden while a routine is open,** as it does during a workout, because the reload would drop the draft.
- **Save as routine works before the workout has reached the server,** so it can be used in the garage.

### 47. Kilograms (M21)

- **A step counts from the number on the screen, not from the stored pounds.** 100 kg goes to exactly 102.5, and a long run of taps doesn't drift. A weight that is on no step moves by the step and isn't snapped to one: 102.1 goes to 104.6.
- **Accepted: up and back down can land 0.1 lb away.** 225 lb reads 102.1 kg, and coming back to 102.1 stores 225.1 lb. Typing the number already shown does the same. Undoing that would mean remembering where the weight came from.
- **Accepted: sums can look 0.1 kg out,** because the server adds up pounds that were rounded to 0.1. The estimated 1RM of 100 kg × 10 shows as 133.4 kg, not 133.3.
- **Unit labels moved inside the boxes, under the number.** Beside it, they left the number a few pixels at 320 px, and cut off "102.5" on wide screens too. Below 370 px the ✓ gives up some of its width as well, down to 44 px.

### 48. Progress (M23)

- **The kept reply belongs to a sign-in.** It is dropped on every save and delete, after 10 minutes, and when the sign-in changes, which another tab can do without this one reloading. A reply that was on its way when one of those happened is thrown away and asked for again.
- **A reply from the first 5 seconds after a save or delete is shown but not kept.** The query is eventually consistent (PLAN § Storage), so it can miss that change, and keeping it would make the workout look lost for 10 minutes.
- **A workout still waiting to save isn't in the totals, and the screen says so.** Adding it on the phone would mean working out volume in a second place. The totals update by themselves once it saves.
- **Accepted: a workout that started more than a day after its id was made can be left out.** The key range relies on the two times being close, and the app always makes both at Start.
- **Accepted: sets of a deleted exercise count for no muscle,** because nobody knows any more which ones it worked. They still count in the volume.

### 49. Progress for one exercise (M24)

- **In a mixed year, a workout with no value for the measure is left out, and the screen says how many were.** As a 0 it would look like the worst day of the year.
- **Points are placed by day, from the first workout to the last,** not over the whole year. With a full year, someone's first month would be squeezed into a twelfth of a phone screen. Two workouts on one day are one above the other.
- **The axis fits the values and doesn't start at 0,** because a year's progress is often a tenth of the weight. Its steps are never smaller than 1, so a difference of 0.1 doesn't look like a cliff.
- **Records come from the phone's copy, which is fetched again if it is missing or older than the points.** If that fails they still never show less than the line does. With no copy at all there are none, because the year's best may not be the best ever.
- **Back goes to the past workout if that is where the tap was, and otherwise to Progress,** at the same place on the page. After a reload it is always Progress.

### 50. Export (M25)

- **The CSV holds notes and names exactly as typed,** even one that starts with `=`, `+`, `-` or `@`, which a spreadsheet may take for a formula. The usual cure is a `'` in front, which changes the data for every other reader, and "- shoulder sore" is an ordinary note. The danger it guards against is someone else's text in your file. Here the only author is the person whose file it is.
- **The CSV starts with a byte order mark.** Excel needs it to read UTF-8, and iPhones type curly quotes. A script that minds can use the JSON.
- **A phone gets the share sheet and a computer a plain download,** told apart by touch being the main way to point. A Mac's share sheet has nothing that saves a file. If the browser refuses to share the file, which `canShare` can't predict, it is downloaded.
- **The phone notes what is waiting before it asks the server.** A workout saved while the answer is on its way leaves the queue and can be missing from the answer, so looking afterwards would lose it. The server's read is strongly consistent for the same reason, at twice the capacity: a few years of workouts still fit in the table's saved-up burst.
- **One unreadable item means no file,** and the message says so. A backup with a gap would be found out only when it is needed.

### 51. Light theme (M26)

- **The accent is a darker orange with white on it.** The dark theme's `#ff6a1a` reaches only 2.9:1 on white, and text needs 4.5:1. White on the three filled buttons (main, delete and ticked ✓) needs one token, `--accent-text`, as the dark theme's near-black does.
- **Delete is crimson in light.** The orange had to get darker, and next to it an ordinary dark red looked the same.
- **The page is light grey and the cards are white,** with a stronger border than white on white would need, so boxes and steppers stand out as much as they do in dark.
- **The page a shared link opens first follows the phone too** (`preview.rs`), with its own copy of four colours, which a test compares. It would otherwise flash dark before a light app.
- **The preview card reads the first `:root` only.** Otherwise a token removed from the dark theme would quietly be replaced by the light one, and the card would mix the two.
- **The dark theme looks as it did,** apart from the ✕ in the search box and the scrollbars. `color-scheme` makes the browser draw those for a dark page now.
- **`--hint`, for the example text in an empty box, is set in light only.** Some browsers' own grey is too pale on white. In dark each browser keeps its own. In Chrome that reaches 3.4:1 and not 4.5:1; the maintainer finds it legible and chose to leave it.

### 52. One phone, two people or two tabs

An audit found three ways a workout could be lost or land in the wrong place.

- **Someone else signing in sets the last person's things aside, instead of uploading them to the wrong account.** Signing out still leaves the queue alone (D32). The swap happens once, at sign-in, so no other code has to know about owners. Asking first, or refusing the sign-in, would put a question in front of someone who can't answer it.
- **Things from before owners were noted go to the first person seen,** which is whoever is signed in when this release arrives.
- **If the phone is too full to set them aside, the sign-in is refused and says why.** Nothing is moved or sent.
- **A stale tab redraws from storage when another tab changes the workout,** rather than merging the two. One person is logging, so the newest copy is the right one. If the workout was finished in the other tab, this one goes Home.
- **A 409 is retried by the save queue.** The server means "try again in a moment", and the queue already knows how to wait. Deleting and sharing still show the server's words, because someone is looking at the button.
- **Not done: anything for a phone that dies or a crash between two writes.** The maintainer's view is that the phone is the bigger loss, and every set is already on disk before the screen changes.

### 53. The build chain

The maintainer asked for a deploy that a compromised build tool can't turn into control of the AWS account.

- **The deploy is two jobs.** Compiling runs code from dependencies (build scripts and macros) and from cargo-lambda. That job has no secrets and can't ask for the token that assumes the deploy role. The job that can only downloads the zips, and compiles nothing.
- **Every action is pinned to a commit, and cargo-lambda and zig to hashes.** A tag can be moved to other code, and `pip install cargo-lambda` took whatever was newest that day. Rust crates, npm packages and OpenTofu providers already had checksums in their lockfiles.
- **No artifact is made where a secret is.** Artifacts of a public repository can be downloaded by anyone signed in to GitHub. The jobs that upload one (CI's screenshots, the Lambda zips) have no secrets, and the job with secrets uploads none. The zips hold only compiled public code: settings reach the Lambdas from `infra/app` when they are deployed.
- **Dependabot keeps the action pins current, and the version in the comment with them.** `tools/cargo-lambda-requirements.txt` is updated by hand.
- **Accepted: a bad crate would still end up inside the API,** with the API's own access to the table. Splitting the jobs can't help with that. The lockfile and reading dependency updates are the defence.
- **Accepted: Rust, Node and OpenTofu are pinned by version, not hash.** They come from their own projects over HTTPS.

### 54. Muscle map in more places, and a menu on Home (M27)

The maintainer asked for the map on past workouts and on Progress, and for Progress, Settings and Sign out to be reachable without scrolling Home.

- **On Progress the map is shaded by sets, not by main and also-worked.** Over a week nearly every muscle is the main one of something, so two colours would light the whole body and say little. The steps compare with the week's most-worked muscle, as the bars do. So a light week can look as strong as a hard one, and the numbers beside the bars tell them apart. A fixed scale would need a view on how many sets are enough, which is the maintainer's to give.
- **Four steps, because a glance can't tell more apart.** They are mixed in CSS from the two colours the map already has, so both themes get them without new tokens. A test keeps each step 1.25:1 from the next.
- **The menu is on Home only.** Every other screen already has its way back in that corner.
- **A tap beside the open menu only closes it.** Start workout and the routines are right under it, and closing a menu must not start a workout.
- **The version is the one this phone is running,** which can be older than the one deployed, and that is when it is worth looking at. The deploy stamps `<date>-<commit>` in the one place it stamped the commit, so the service worker's cache is named after it too. The date is the commit's, in UTC, so deploying a commit again gives the same release. `/api/health` still answers with the commit alone.
