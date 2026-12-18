## What changed

<!-- The change in a couple of sentences. What can someone do now that they could not before? -->

## Why

Roadmap task:

## How it was verified

<!-- Each acceptance criterion and how it was checked. Paste output or describe screenshots for anything visible. -->

- [ ] `make check` passes
- [ ] Tests cover the task's acceptance criteria
- [ ] Tests cover the awkward cases (first-ever workout, ties, 0 lb sets, reps 12/13, reload mid-workout, offline Finish, second user, 380 px)
- [ ] Rules live in `tetsu-core` / `web/js/core/`; no `unwrap`/`expect`/`panic!` outside tests; no browser runtime dependency added
- [ ] Every Playwright screenshot opened and described below (if anything visible changed)
- [ ] No new AWS resource that bills hourly; any new resource's free-tier status noted (if `infra/` changed)
- [ ] `docs/ROADMAP.md` Status and Done updated; `docs/ARCHITECTURE.md` Shape updated if modules changed

## Review notes

<!-- What deserves the closest look? Anything you were unsure about, or deliberately left out? -->

<!-- Added roadmap follow-ups? One sentence each on why it is a separate PR rather than part of this one. If it finishes something this PR started, it is not a follow-up. -->
