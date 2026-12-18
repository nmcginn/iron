---
description: Pick the next roadmap task and land it as one reviewable pull request
---

You are doing tonight's increment of work on Tetsu. The maintainer reviews it in the morning, so the deliverable is **one pull request they can review over coffee**, and that PR is one complete change.

Read `CLAUDE.md` first. It holds the priorities and rules this project is built around. Then read the parts of `docs/PLAN.md` that bear on the task you choose.

## 1. Choose the work

Read `docs/ROADMAP.md`: its **Status**, its **Open questions for the maintainer**, and its tasks. Then check open pull requests (`gh pr list` and the review comments on each; where `gh pr` is unavailable, use REST: `gh api 'repos/nmcginn/iron/pulls?state=open'`, `.../pulls/<n>/comments` and `.../issues/<n>/comments`). Before choosing anything:

- **A previous night's PR has review comments.** Address them first, pushing to that PR's own branch. An unaddressed review is the most valuable thing on the table.
- **The maintainer has answered an open question**, in the roadmap or in a PR comment. Record the answer in `docs/DECISIONS.md`, add a *Decided* note to the task it unblocks, and delete the question. That goes in tonight's PR.
- **A previous night's PR is open and unreviewed.** Prefer the next task whose **Needs** are already merged, branched from `master`. If the next task genuinely needs the open PR's work, you may stack one deep: branch from that PR's branch, open your PR against it, and make the first line of the description `Stacked on #N. Review that first.` Never stack two deep. If that would be the only option, spend the night improving the open PR (see "If you finish early") and open nothing new.

Then take the first unchecked task whose Needs are met and that is not waiting on an open question.

Read `CLAUDE.md`'s "What one pull request means" before you size anything. There is no line target, and tests run several times the length of the code they cover. Judging a task by its total diff is what makes a night's work look too big when it is not.

If the task really is too large, take the smallest **complete** slice, one the maintainer meets as a finished change rather than a staging post. Split the rest into new roadmap tasks. Slice at a seam: another surface, another module, an open design question. Never slice a single behaviour into an honest half tonight and a useful half tomorrow.

Watch for taking *too little*, not too much. That is the usual failure.

**If there is nothing you may start** (everything is done, in review, or waiting on a question), open no PR. End the session with a short summary of why, and update nothing.

## 2. Build it

```sh
git fetch origin master
git checkout -b nightly/$(date +%Y-%m-%d)-<short-slug> origin/master
```

The session-start hook has already installed dependencies in cloud sessions. Re-run `make install` only if you change the lockfile.

Work to the task's acceptance criteria. The non-negotiables from `CLAUDE.md`:

- Tests come with the change, covering the acceptance criteria plus the awkward cases: first workout ever, first time doing an exercise, ties, 0-weight sets, reps 1/12/13, 102.25 lb rounding, empty workout at Finish, reload mid-workout, offline at Finish, a 500 then success on save, a second user's data, a back-dated or edited workout, corrupt `localStorage` JSON, 380 px and 1280 px.
- Put rules in `tetsu-core` or `web/js/core/`. Never put them in handlers, `io/` or `ui/`. Core never touches the DOM, network, storage, the clock or randomness; pass them in.
- Implement PLAN's contracts exactly: field names, status codes, error bodies, records rules, localStorage keys. If the task text and PLAN disagree, follow PLAN and say so in the PR.
- Write units into names (`weight_lb`, `duration_s`, `delay_ms`). Take colours and spacing only from the CSS variables in `web/css/app.css`.
- Add no browser runtime dependencies and no build step for `web/`. Add nothing to `infra/` that bills by the hour. Never use the exercise dataset's images or videos.
- Never let the in-progress workout or pending queue be dropped. Any change near saving keeps the reload and offline e2e tests green.
- If a requirement is ambiguous in a way that changes behaviour, architecture, or the plan, do not guess. Follow `CLAUDE.md`'s "When blocked".

## 3. Validate

```sh
make check
```

Everything must pass. If a test fails, fix the cause. Never weaken, skip, or delete a test to get to green, and never loosen a tolerance without saying why in the PR.

Then check the thing itself, not just the checks:

- **Anything visible:** open every screenshot Playwright wrote to `test-results/` (both 380 px and 1280 px) and say in the PR what each shows. Look for cramped or overlapping controls, text under 20 px for numbers, horizontal scroll, and colours that aren't from the palette.
- **Anything that computes numbers** (volume, Epley, records, summaries): work one example by hand from PLAN's rules and confirm the code agrees. For example, 3 sets of 100 lb × 10 is 3,000 lb volume, and Epley(100, 10) is 133.3. A test that passes against the wrong number is worse than no test.
- **API changes:** `make run`, then exercise the route with `curl -H 'Authorization: Bearer dev:me'` and paste the request and response in the PR.
- **Catalog changes:** spot-check five exercises by name in the regenerated JSON (for example "Cable Lateral Raise", "Dumbbell Bench Press", "Push-Up") and say whether their primary and secondary regions look right to a lifter.
- **Infra changes:** read the `tofu test` output, and name every new resource with its free-tier status in the PR.

If a check cannot run in this environment, for example because a browser won't launch, say so in the PR rather than skipping it silently.

## 4. Audit your own follow-ups

Before you write the PR, read every roadmap entry you are about to add and ask one question of it: **would the maintainer expect this to be in the PR already?**

- *"The other view should do this too"* is a real follow-up. That surface is not built yet, so there is nothing here to finish.
- *"This message should also say what to do about it"* is not a follow-up. It is tonight's change, still short of the bar in `CLAUDE.md`. Go and finish it.

An entry that fails the question is not an entry. Delete it and do the work now, however large that makes the PR. Whether the extra work is small is not the test. Whether it completes a thought this PR started is.

Keep the entries that pass, and in the PR give each one a sentence saying why it is separate. If you cannot write that sentence, it was not a follow-up.

## 5. Ship it

In the same PR:

- Move the finished task to **Done** in `docs/ROADMAP.md` as **one line** naming what landed and its decision numbers. Update **Status**. Add the follow-ups that survived the audit.
- Record notable choices in `docs/DECISIONS.md` in a few lines each: what was decided and why. Numbers are never reused or renumbered, since code comments cite them.
- Update **Shape** in `docs/ARCHITECTURE.md` for every module added, moved, or removed.

The long explanation belongs in the PR description, not in those files. They are read every night and must stay short.

Commit, push, and open a PR against `master` (or the PR you stacked on) using `.github/pull_request_template.md`.

The PR description is the handover, and the maintainer has no other context. Say what changed, why, how you verified each acceptance criterion, and what deserves the closest look. Call out anything you were unsure about. A flagged uncertainty is far more useful than a confident-sounding guess.

## If you finish early

Do not start the next task. In order:

1. **Finish this one.** Re-run the audit in step 4 over the follow-ups you wrote, and fold in anything that fails it. This is the best use of the time, every time.
2. **Improve what you built.** Add a test for a case you did not cover, write a clearer error message, or add a doc comment explaining something non-obvious.

The goal is consistent, well-reviewed progress, not volume. Neither is a PR that stops at the first defensible boundary.
