# Tetsu: working agreement

Tetsu (鉄, "iron") is a workout logger for a FitTransformer Titan home gym, used by two or three people with a phone in one hand between sets. Good means this: between sets you glance at the phone and tap ✓, because the right weight and reps are already there. A workout logged in a garage with no signal is never lost. Finishing gives you a summary that makes you want to come back tomorrow. It's what Liftosaur would be with everything but the logging taken out: plain HTML, a Rust Lambda, and an AWS bill that rounds to zero.

Most work here is done by Claude, one pull request per night, reviewed by the maintainer in the morning. That cadence shapes everything below: each change must stand on its own and be verifiable without the reviewer setting anything up.

`docs/PLAN.md` is the design, and it holds the exact contracts: data shapes, API, records rules and the catalog pipeline. `docs/ROADMAP.md` is what's next. `docs/DECISIONS.md` is why things are the way they are. Read the relevant parts before changing anything. When a roadmap task and PLAN disagree, PLAN wins. Say so in the PR.

## Priorities

In this order, when they conflict:

1. **Never lose a set.** Every change to the in-progress workout is written to `localStorage` before the UI re-renders. A finished workout leaves the device's pending queue only after the server returns 2xx. Saves are idempotent `PUT`s, so retrying is always safe. Reloading, killing the tab or going offline mid-workout must restore every row and check state exactly, and there is an e2e test proving it. If a feature makes this harder, the feature loses.
2. **No friction on the gym floor.** Logging a pre-filled set is **one tap**. From Home to the first set takes **three taps plus choosing exercises**. Touch targets are **at least 44×44 CSS px** (steppers and ✓ at least 48 px tall), numbers are **at least 20 px**, and it works one-handed at **380 px** with no horizontal scroll down to 320 px. No confirmation dialogs except for discarding or deleting data.
3. **Snappy.** No framework and no build step. Budgets: **CSS ≤ 15 KB, catalog ≤ 200 KB** uncompressed, enforced by a test. App JS has no size cap (D28). Search re-filters about 1,100 exercises in **under 16 ms** per keystroke. The muscle map updates by toggling classes, never by rebuilding the SVG. No web fonts. On the server, the Lambda is Rust on arm64 with a size-optimised release profile, and no request does more than one DynamoDB query plus one conditional write, except the documented rebuild path.
4. **Free tier.** The monthly AWS bill for three users stays **under $1**. Use only always-free or pay-per-request-pennies services. Nothing that bills by the hour: no NAT gateway, load balancer, RDS, ElastiCache, VPC endpoint or provisioned concurrency. DynamoDB stays provisioned at 5/5 and log retention at 14 days. A test greps `infra/` for the forbidden resources.
5. **Plain and legible.** The files in `web/` are exactly the files served: hand-written HTML, CSS and ES modules, typed with JSDoc and checked by `tsc`. No runtime npm dependency ever ships. A newcomer should be able to open any file and follow it without a tour.

## Architecture

**Logic is pure, and I/O lives at the edge.**

- In Rust, `crates/tetsu-core` holds every rule about workouts, records and stats, with no async, no AWS, no HTTP and no clock.
- In the browser, `web/js/core/` holds every rule about the in-progress workout, pre-fill, search, muscle load and formatting. It has no DOM, `fetch`, `localStorage`, `Date.now()` or randomness, so time and randomness are passed in.

This rule is what lets the whole app be tested without AWS, a browser or the network, and what makes each nightly change reviewable.

- `crates/tetsu-api` is HTTP-to-core translation over a `Store` trait.
  - `MemoryStore` is used for tests and `make run`.
  - `DynamoStore` is the only code that imports the AWS SDK.
  - `bin/lambda.rs` and `bin/local.rs` are thin shells.
- `web/js/io/` is the only browser code that touches `fetch`, `localStorage` or Cognito.
- `web/js/ui/` renders and wires events. It calls core actions and never re-implements their rules.
- `infra/` is OpenTofu. `infra/bootstrap` is applied once by hand; `infra/app` is applied by CI.

It's enforced:

- `tsconfig.core.json` has no DOM lib.
- `tests/js/boundary.test.js` greps core for forbidden APIs.
- `make boundary` fails if `tetsu-core` or `tetsu-card` depends on tokio, axum, hyper, lambda or aws.

`docs/ARCHITECTURE.md` has the module map.

## Commands

- `make install`: install dependencies (`cargo fetch`, `npm ci`; dev tooling only)
- `make run`: local server on http://localhost:8080 serving `web/` and `/api` with an in-memory store and dev auth
- `make check`: everything CI runs. **Must pass before anything is pushed.**
- `make test`: Rust and JS unit tests only. `make e2e`: Playwright only. `make infra-check`: `tofu fmt`, `validate` and `test`.
- `make catalog DATASET=/path/to/exercises-dataset`: regenerate `web/data/` from a local clone of the dataset
- `make lambda`: build Lambda zips with cargo-lambda (deploy only, not part of `check`)

Until milestone M0 lands, these commands do not exist yet. Creating them is M0's job.

## Testing standards

- Every bug fix starts with a failing test.
- Test behaviour, not implementation. Test names are sentences describing the guarantee: `tie_is_not_a_record`, `reload_restores_checked_sets`, not `test_records_2`.
- Always include the awkward cases:
  - the first workout ever (no stats)
  - an exercise done for the first time
  - ties
  - 0-weight bodyweight sets
  - `reps` of 1, 12 and 13 (the Epley edges)
  - 102.25 lb rounding
  - an empty workout at Finish
  - reload mid-workout
  - offline at Finish
  - a 500 then a success on save
  - a second user's data
  - a back-dated or edited workout
  - corrupt `localStorage` JSON
  - 380 px and 1280 px viewports
- No test needs live credentials, the network, or a real AWS account. External responses (Cognito, DynamoDB, API errors) are fixtures, `MemoryStore`, `page.route` stubs, or `mock_provider` in `tofu test`.
- Never weaken, skip, or delete a test to get to green. If a test is genuinely wrong, change it deliberately and say so in the PR.

## Conventions

- **Rust:** edition 2024, toolchain pinned in `rust-toolchain.toml` so CI and local agree. `thiserror` in libraries, `anyhow` only in bins. No `unwrap`, `expect` or `panic!` outside tests (denied by workspace lints).
- **JavaScript:** ES2023 modules, JSDoc types checked by `tsc --checkJs`, formatted and linted by Biome. Node is pinned in `.nvmrc` and used only for tests and tools. OpenTofu is pinned in `.opentofu-version`.
- **Units in names:** `weight_lb`, `volume_lb`, `duration_s`, `delay_ms`. Weights are pounds everywhere.
- **Styling:** colours, spacing and radii come only from the CSS custom properties in `web/css/app.css`'s `:root`.
- **JSON** on the wire and in storage is snake_case. JS variables are camelCase and translate at the `io/` edge.
- **`localStorage` keys** are `tetsu.<name>.v<N>`. Changing a stored shape means a new version and a migration function in core.
- Add a dependency only when it earns its place, and record anything notable in `docs/DECISIONS.md`. The browser gets **no** runtime dependencies.
- Comments explain *why*. The code already says what.
- **Error messages** are written for a user having a bad day: say what failed and what to do next. Example: "Couldn't save. You're offline. We'll retry automatically; your workout is safe on this phone."
- **People:** in committed text, commit messages, PRs and PR comments, refer to people by role ("the maintainer", "the reviewer"), never by name. This repository is public.

## Guardrails

- Never push to `master`. Never merge your own PR. Never force-push a branch with an open PR.
- Never leave `master` broken.
- **Never use the exercise dataset's `images/` or `videos/`.** They are © Gym visual and not licensed to us. Only the MIT text data is used, with attribution in `THIRD_PARTY_NOTICES.md`.
- **No frameworks, bundlers, or transpilers for `web/`.** No React, Vue, Lit, htmx, Vite, esbuild, or Tailwind. Dev tooling in `package.json` (Biome, TypeScript for checking, Playwright) is fine; anything that runs in the user's browser is hand-written.
- **No AWS resource that bills hourly or breaks the free-tier posture** without a decision recorded first, via an open question. The cost guard test must keep passing.
- **Never commit secrets or personal data.** That includes OAuth client secrets, the email allowlist, AWS account ids, tfstate and the maintainer's domain. They arrive as `TF_VAR_*` from GitHub secrets and variables.
- **Never weaken auth.** Never accept the dev bearer token outside `tetsu-local`, never make the pre-sign-up allowlist fail open, and never widen the deploy role's trust beyond `master` of this repo.
- **No live AWS calls from a session or a test.** Sessions have no credentials. `tofu plan` and `apply` belong to CI and the maintainer.
- Never change a records or Epley rule just to make a test pass. Those rules are PLAN's and change only through PLAN.

## The nightly loop

Each night a fresh session picks up the next task. The full procedure is in `.claude/commands/nightly.md`: run `/nightly`. In short:

1. Read the **Status** and **Open questions** in `docs/ROADMAP.md`, and check open PRs. Review feedback comes first.
2. Take the first unchecked task whose **Needs** have merged and that is not waiting on an open question.
3. Branch from `master` as `nightly/<yyyy-mm-dd>-<slug>`.
4. Build it with tests, run `make check`, and check the thing itself, not just the checks.
5. Open one PR that explains what changed, how each acceptance criterion was verified, and what deserves the closest look. Update the roadmap, decisions, and architecture docs in the same PR.

### What one pull request means

One complete change, not one line count. There is no line target, and size is not the test. The reviewer should be able to read it over coffee and see a whole thought. So the first question is "is this finished?", and only then "is this small?".

A PR carries whatever it takes to be complete: the change, its tests, fixtures, and docs. Tests often run several times the length of the code they cover, and a change is never worth splitting because its tests are long.

Splitting is a claim, and a follow-up has to earn it. One of these must be true:

- it lands on a surface this PR does not touch, such as another screen, another route, or a module that does not exist yet;
- it turns on a decision that is the maintainer's to make, so building it now would be guessing at the answer;
- it is a night's work on its own.

Finishing what you just built is none of those. If a follow-up exists only because the change stops short of the priorities above, it is not a follow-up. It is the rest of the task, and it ships now. Two thirds of a change tonight and the last third tomorrow costs the reviewer two readings of the same paragraph.

The tell is in your own writing: when the review notes say "the cost is that…", what follows is usually the half you should have finished.

### When blocked

If a decision belongs to the maintainer (product behaviour, feel, an ambiguous spec, anything that changes the architecture or the plan), don't guess:

1. Add it to **Open questions for the maintainer** in `docs/ROADMAP.md`. Give the question, the options you see, your recommendation, and the task it blocks.
2. Move on to the next task that doesn't depend on it.
3. If nothing else can proceed, open a PR titled `[BLOCKED] <question>` containing only the roadmap change, so the question reaches the maintainer in the morning.

When the maintainer answers, in the roadmap or a PR comment, the next session records the answer in `docs/DECISIONS.md`, adds a *Decided* note to the task it unblocks, and deletes the question.
