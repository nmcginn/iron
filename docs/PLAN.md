# Plan

This plan comes from the maintainer's brief and a design Q&A held during setup, recorded in `docs/DECISIONS.md`. Where this file and a roadmap task disagree, this file wins. Flag the conflict in the PR.

## Goal

Tetsu (鉄, "iron") is a progressive web app for logging strength workouts, mostly done on a FitTransformer Titan. The Titan is a digital-resistance cable machine that adjusts in 1 lb steps up to 264 lb. Using the app should feel like this: open it, tap **Start workout**, pick exercises (a body diagram lights up the muscles you're about to hit), then work through sets. Each set is pre-filled with what you did last time, so logging one is a single tap. Finish, and get a short, satisfying summary: total volume against your best, new records, and first-time exercises.

It is in the same family as Liftosaur, but much smaller: no programming language, no periodisation engine, no social network. Just fast, friction-free logging that never loses a set.

## Non-goals

- **Programs and periodisation.** No scripted progressions, no planned weeks. The closest features are "repeat a past workout" and routines, which are a name and a list of exercises, with no weights, reps or schedule (§ Routines).
- **Exercise media.** The dataset's images and GIFs are © Gym visual and are **not** licensed for reuse. The app shows text and its own muscle diagram, never those files.
- **Cardio, nutrition, bodyweight tracking, wearables, Apple Health or Google Fit.**
- **Social features:** feeds, friends, profiles, comments, leaderboards. Users' data is fully separate. The one exception is a read-only link to a single workout, which exists only while its owner shares it (§ Sharing, D38).
- **Native apps.** It is a PWA only.
- **Languages other than English.**
- **Titan resistance modes** (eccentric, chains and so on), RPE and warm-up flags. All are deliberately deferred (see Ideas in the roadmap).
- **Kilograms in storage or the API.** The app can show and take them (M21), but a stored weight is always pounds.
- **Scale.** This app is for 2–3 people. Never trade simplicity for scale.

## Who it's for

The maintainer and one or two friends, in a home gym, holding a phone in one hand between sets. Garage Wi-Fi is often bad. They have about 60 seconds between sets and sweaty thumbs. They want to tap ✓ and get back to the machine. Afterwards they want to know whether today was a good day.

## Design

### Screens (hash-routed, one `index.html`)

| Route | Screen |
|---|---|
| `#/` | Home. Shows **Start workout** (or **Resume workout** if one is in progress), the person's routines (M22), **Repeat a past workout**, the last 3 workouts, and any pending-save banner. A ☰ menu at the top right has Progress (M23), Settings (M19), **Sign out** and the build version (M27). |
| `#/workout` | The active workout: exercise cards with set rows, a notes field, an elapsed timer and **Finish**. |
| `#/workout/add` | Exercise picker: search box, equipment chips, a Recent section, results list, **New exercise**, and a live muscle map of the workout's selected exercises. |
| `#/workout/add/new`, `#/workout/add/<c_uuid>` | Make an exercise, or change or delete one of your own (M15, § Custom exercises). Both go back to the picker. |
| `#/summary/<id>` | End-of-workout summary, with the muscle map of what was worked (M16) and **Share** (M17). Shows "Saving…" until the server responds. |
| `#/history` | Paginated list of past workouts. |
| `#/history/<id>` | Workout detail, with the muscle map of what was worked (M27), **Edit**, **Delete**, **Repeat** and **Share** (M17). |
| `#/history/<id>/edit` | The workout screen, editing that past workout. `…/edit/add` is its exercise picker, and `…/edit/add/new` and `…/edit/add/<c_uuid>` its exercise form. |
| `#/share/<id>` | One shared workout, read-only, for anyone with the link. The only screen besides `#/login` that works signed out (M17, § Sharing). |
| `#/settings` | Rest length (M19), pounds or kilograms (M21) and **Export data** (M25). In Home's menu. |
| `#/routine/<id>` | Make, change or delete a routine (M22, § Routines). `…/add` is its exercise picker, and `…/add/new` and `…/add/<c_uuid>` its exercise form. |
| `#/progress` | Volume per week, sets per muscle for one week (M23, § Progress), and the exercises done in the year (M24). |
| `#/progress/<exercise id>` | One exercise over the last year (M24). |
| `#/login` | Sign-in landing page (Cognito managed login with Google). |

### Workout behaviour

- **Start** creates an in-progress workout: `{id: uuidv7, started_at, notes: "", exercises: []}`. It is persisted to `localStorage` immediately and after **every** change.
- **Adding an exercise**:
  - If it is already in the workout, nothing is added and the view scrolls to its card.
  - Otherwise its rows are pre-filled from `stats.exercises[id].last_sets`. Every set from the last session is copied as an unchecked row.
  - If there is no history, it gets one row with `{weight_lb: 0, reps: 10}`.
- **A set row** has a weight stepper, a reps stepper and a ✓ toggle. The numbers can also be typed directly (`inputmode="decimal"` for weight, `inputmode="numeric"` for reps).
  - Weight step is **1 lb for cable** and **5 lb for everything else**.
  - Reps step is 1.
  - Weight is clamped to 0–1000 and rounded to 0.1. Reps are clamped to 0–100.
- **Changing a row's weight** also changes the weight of every *later, unchecked* row of the same exercise that had the same old weight (setup default, D12). Example: rows are 100/100/100 and the first is checked. Changing row 2 to 105 makes row 3 105 too. While a weight is being typed, the rows that follow are the ones that matched before the first digit, so typing 102.5 never picks up a set of 10 on the way.
- **Add set** appends a copy of the exercise's last row, unchecked. **Remove set** and **remove exercise** need no confirmation. Undo is not in scope.
- **Reorder exercises** with up and down buttons. Drag-and-drop is not needed.
- **Finish**:
  - Only checked sets with `reps ≥ 1` are kept. Exercises with no kept sets are dropped.
  - If nothing is left, show "Nothing to save. Discard workout?".
  - Otherwise set `ended_at` and move the workout from `active` to the `pending` queue, then route to `#/summary/<id>`.
- **Discard** asks for confirmation and deletes the active workout.
- **Repeat a past workout** starts a new workout with that workout's exercises in the same order, each pre-filled by the normal rule. That means the latest `last_sets`, not the old workout's sets.

### Rest timer (M19)

- **Ticking ✓ starts a countdown** on the workout screen, and ticking another starts it again. It never runs while editing a past workout.
- **One length for every exercise:** off, 1:00, 1:30 (the default), 2:00, 3:00 or 5:00, chosen in Settings.
- **The bar at the bottom** shows the time left, **+30 s** and **Skip**. At zero it says the rest is over and for how long, until the next ✓, Skip, or 10 minutes.
- **At zero the phone vibrates once,** if it can and the app is on screen. iPhones can't do that from a web app. There is no sound, which could interrupt music, and no notification: a web app can't send one on time from a locked phone without a push service.
- **It is worked out from the clock,** so a locked phone or a reload shows the right time. It is stored apart from the workout, and nothing about it can delay or fail the saving of a set.
- Unticking a set, Finish and Discard end it.

### Settings (M19)

Preferences belong to the phone, not the account. They are kept in `tetsu.prefs.v1` and never sent to the server. Each field is read on its own, and a missing or unreadable one takes its default, so adding a field needs no new version. They are not in `tetsu.settings.v1`, which despite its name holds custom exercises: a bad preference must not cost anyone an exercise that isn't saved yet.

### Exercise instructions (M20)

A **How to** button in the picker and on the workout card opens an exercise's steps in place, from `data/instructions.json`. The file is fetched on the first tap, and works offline because the installed app saves it. Custom exercises have no steps and no button. Text only: never the dataset's images or videos.

### Never lose a set: local-first saving

- `localStorage` keys are all versioned. Each is JSON:
  - `tetsu.active.v1`: in-progress workout or absent.
  - `tetsu.editing.v1`: unsaved changes to one past workout, or absent (D36).
  - `tetsu.pending.v1`: array of finished workouts waiting for a successful save.
  - `tetsu.stats.v1`: last `GET /api/stats` response.
  - `tetsu.auth.v1`: tokens.
  - `tetsu.settings.v1`: the person's custom exercises, and which of them the server doesn't have yet (M15).
  - `tetsu.prefs.v1`: `{"rest_s": 90, "unit": "lb"}` (M19, M21). `rest_s` is 0 when off.
  - `tetsu.rest.v1`: `{"workout_id", "started_at_ms", "rest_s"}`, the rest being counted, or absent (M19).
  - `tetsu.routines.v1`: `{"routines": [Routine], "unsaved_routine_ids": [string]}` (M22).
  - `tetsu.owner.v1`: whose things these are, as Cognito's `sub`. `tetsu.parked.v1`: the same things of anyone else who has signed in on this phone, by `sub` (D52).
- **A workout only ever saves to the account it was logged in.** When someone else signs in, everything above except tokens and preferences is set aside, and comes back when its owner signs in again (D52).
- **Two tabs show the same workout.** A change made in one is picked up by the other before it can write over it (D52).
- Saving is `PUT /api/workouts/{id}`, which is idempotent: retrying a save never duplicates a workout.
  - Retries use backoff of 2, 4, 8, 16, 32, then 60 s, capped while the page is open. A retry also fires on the `online` event and on app start.
  - A workout leaves `pending` only after a 2xx.
- **Unrecoverable 4xx responses** (any 4xx except 401, 408, 409 and 429): the item stays in `pending`, marked `failed`. The UI shows the error and a **Copy workout JSON** button. Data is never silently dropped.
- **401**: start sign-in, keep the queue.
- **Offline**:
  - The app shell, the exercise catalog and the in-progress workout all work offline once the service worker is installed (M14).
  - History, the server summary, Progress, export and shared workouts need a network connection.
  - The summary screen says "Saved offline. Stats will appear when you're back online."

### Units and numbers

- Weights are pounds, stored as JSON numbers rounded to 0.1 (`weight_lb`). Reps are integers.
- Display weights without a trailing `.0`: `102.5 lb`, `100 lb`. Display volume with thousands separators: `12,340 lb`.
- **Kilograms (M21)** are a way of showing pounds, chosen in Settings:
  - 1 kg = 2.20462262 lb. Weights show to 0.1 kg and volumes to the whole kg. A typed weight is turned into pounds and rounded to 0.1 lb, which always shows as the same 0.1 kg again.
  - The stepper moves 0.5 kg for cable and 2.5 kg for everything else.
  - Looking at a weight never changes it. Only typing or stepping does.
  - The API, storage, exports and link-preview cards stay in pounds.
  - Accepted: two weights 0.1 lb apart can both read as the same kilograms, so a record can look like a tie.
- **Volume** = Σ `weight_lb × reps` over kept sets. Zero-weight (bodyweight) sets add 0.
- **Estimated 1RM (Epley)** = `weight_lb × (1 + reps / 30)`. It is only computed for `1 ≤ reps ≤ 12` and `weight_lb > 0`. At `reps == 1` it equals `weight_lb`. Round to 0.1.

### Records

Computed **server-side** in `tetsu-core` and returned with each save. Per exercise:

| Record | Counts sets where | Value |
|---|---|---|
| `heaviest` | `weight_lb > 0` | max `weight_lb` |
| `e1rm` | `weight_lb > 0 && 1 ≤ reps ≤ 12` | max Epley |
| `volume` | any | that exercise's volume in one workout, if > 0 |
| `reps` | `weight_lb == 0` | max reps in one set |

Plus, per user, `workout_volume`: the best total volume of any workout.

- A record is broken only when the new value is **strictly greater** than the previous one. Ties are not records.
- The first time an exercise is ever done, it is listed under `firsts` and produces **no** record entries.
- `workout_volume` is a record only if a previous workout exists with volume > 0 and the new volume is strictly greater.
- Records are relative to **workouts that started earlier** than this one (ordered by `(started_at, id)`). So editing an old workout compares it against what came before it, not after.
- A saved workout's summary is a snapshot taken at save time and stored with the workout. Editing workout A recomputes A's summary only. Later workouts' snapshots are not rewritten.

### Exercise catalog

Built by `tools/build-catalog.mjs` from a local clone of `hasaneyldrm/exercises-dataset` (MIT for data). The output is committed, so tests and the app never need the network.

- **Equipment kept.** Each dataset `equipment` value maps to a group:
  - `cable`: `cable`
  - `bodyweight`: `body weight`, `weighted`
  - `dumbbell`: `dumbbell`
  - `barbell`: `barbell`, `ez barbell`, `olympic barbell`, `trap bar`
  - `band`: `band`, `resistance band`
  - `kettlebell`: `kettlebell`

  Everything else is dropped, and so is any exercise whose `category` is `cardio`. That leaves about 1,080 before dedupe.
- **Name cleanup, in order:**
  1. Strip ` (male)` and ` (female)`.
  2. Apply a small typo table (`revers ` → `reverse `, `sitted` → `seated`; extend it as needed).
  3. If a name ends in ` v. N` and the stripped base name exists with the same equipment, drop the variant. Otherwise strip the suffix.
  4. If two entries share a final name, keep the lowest `id`.
  5. Title Case, keeping `a an and at for in of on the to with` lowercase unless they come first.
- **IDs**: the dataset's 4-digit `id`, kept stable because workouts reference it. Custom exercises use `c_<uuid>`.
- **Muscles.** `target` gives the **primary** regions and `secondary_muscles` gives the **secondary** regions. Both go through the vocabulary table below. A region that is primary is removed from secondary. The dataset's `muscle_group` field is unreliable and ignored. An unknown vocabulary term **fails the build**, so a dataset update can never silently drop muscles. Every kept exercise must end up with at least one primary region, or the build fails.

The 17 regions are `chest, front_delts, rear_delts, biceps, triceps, forearms, abs, obliques, traps, upper_back, lower_back, glutes, quads, hamstrings, adductors, abductors, calves`.

| Dataset terms | Regions |
|---|---|
| abs, abdominals, lower abs | abs |
| core | abs, obliques |
| obliques, serratus anterior | obliques |
| pectorals, chest, upper chest | chest |
| delts, shoulders, deltoids | front_delts, rear_delts |
| rear deltoids, rotator cuff | rear_delts |
| biceps, brachialis | biceps |
| triceps | triceps |
| forearms, wrists, wrist flexors, wrist extensors, hands, grip muscles | forearms |
| traps, trapezius, levator scapulae | traps |
| lats, latissimus dorsi, upper back, rhomboids | upper_back |
| back | upper_back, lower_back |
| spine, lower back | lower_back |
| glutes | glutes |
| quads, quadriceps, hip flexors | quads |
| hamstrings | hamstrings |
| adductors, groin, inner thighs | adductors |
| abductors | abductors |
| calves, soleus | calves |
| cardiovascular system, ankles, ankle stabilizers, feet, shins, sternocleidomastoid | *(ignored)* |

- **Output files:**
  - `web/data/exercises.json`, at most 200 KB: `{"version":1,"exercises":[{"id":"0007","name":"Cable Lateral Raise","equipment":"cable","equipment_detail":"cable","target":"delts","primary":["front_delts","rear_delts"],"secondary":["traps"]}]}`.
  - `web/data/instructions.json`, loaded lazily: `{"0007":["Step one.","Step two."]}`.
- **Picker ranking**:
  - With an empty query, the **Recent** section shows up to 10 exercises with stats, newest `last_done_at` first. The list below is alphabetical, filtered by the selected equipment chip (default **All**).
  - With a query, it is split on whitespace and lowercased. Every token must appear in the lowercased name.
  - Results rank by: name starts with the first token, then a token matches a word start, then any match. Ties break on `times_done` descending, then name.

### Custom exercises (M15, D42)

People can make their own exercises and use them everywhere a catalog one works: search, pre-fill, the muscle map, records, the summary and sharing.

- **An exercise** has a name (1–60 characters, on one line), one of the six equipment groups, at least one primary region and any number of secondary ones. A region that is primary is removed from secondary. Its id is `c_<uuid>`, made on the phone.
- **Local-first, like a workout.** A new or changed exercise is on the phone, and usable, before the server hears of it. It is sent with the same backoff as workouts, and again on the `online` event and on app start. The server's list, fetched on start, replaces the phone's, except for what the server hasn't been told yet.
- **The picker** shows **New exercise** after the results, so with no results it is right there. What was typed in the search becomes the name. Saving goes back to the picker with the exercise found. Your own exercises have **Edit** beside them.
- **The form** takes the muscles on a tappable body: one tap for a main muscle, two for one that also works, three to clear. The same choices are buttons under it, at least 44 px tall, because some muscles on the map are far smaller.
- **Deleting** asks first and needs the server. Workouts keep their sets, stats and records, and show "Deleted exercise".

### Routines (M22)

A routine is a name and an ordered list of exercises. It holds no sets, weights or schedule: starting one pre-fills each exercise from its last session, exactly as **Repeat** does, so it never goes stale.

- **It has** a name (1–60 characters, on one line) and 1–30 different exercises. Its id is a UUIDv7 made on the phone. Two routines may share a name.
- **Local-first, by the same rules as custom exercises** (§ Custom exercises), and deleting needs the server for the same reason.
- **Home lists them** by name under **Start workout**, each with one tap to start and an **Edit** beside it. With a workout in progress, starting one asks before replacing it, as Repeat does.
- **Make one** with **New routine** on Home, or **Save as routine** on a summary or past workout. Both open the form, which saves nothing until **Save**.
- **Changing a routine never changes a workout,** and finishing a workout never changes the routine it came from.
- A deleted custom exercise stays in the routine as "Deleted exercise" until it is removed.

### Progress (M23, M24)

- **The server sends one small point per workout and the phone draws the charts.** Weeks depend on the person's time zone, which the server doesn't know. The numbers in each point come from the same code as records.
- **It covers the last 52 weeks.** Weeks start on Monday, in the phone's time zone.
- **Volume per week** is Σ volume of the workouts that started in it, for the last 12 weeks. A week with none is a 0, not a gap.
- **Sets per muscle** counts each saved set as 1 for every **primary** region of its exercise and 0.5 for every **secondary** one, and the screen says so. Totals show a half when there is one: "7.5 sets", "8 sets". A muscle map over the list shows the same week (M27, § Muscle map).
- **One exercise** shows its best estimated 1RM per workout. If no workout in the year has one, it shows the heaviest weight, and if there is none of that either, the most reps.
- Every chart has the same numbers as text beside or under it. Colour and shape are never the only way to read one.

### Export (M25)

- **JSON** is everything: `{"version": 1, "exported_at", "workouts": [Workout], "custom_exercises": [CustomExercise], "routines": [Routine]}`.
- **CSV** is one row per set, oldest first, quoted as in RFC 4180: `workout_id, started_at, ended_at, exercise_id, exercise, equipment, set, weight_lb, reps, notes`. Notes repeat on every row of their workout.
- What is still waiting to save on this phone is included, and replaces the server's copy of the same workout.
- There is no import.

### Muscle map

- The source is the polygon data from `giavinh79/react-body-highlighter` (MIT): front and back views in a `0 0 1000 2000` viewBox. It is vendored as a plain JS data module with the licence notice, and the SVG is built at runtime. Neither React nor any npm runtime dependency is used.
- The highlighter's muscle names map to our regions:
  - `chest` → chest
  - `obliques` → obliques
  - `abs` → abs
  - `biceps` → biceps
  - `triceps` → triceps
  - `front-deltoids` → front_delts
  - `back-deltoids` → rear_delts
  - `trapezius` → traps
  - `upper-back` → upper_back
  - `lower-back` → lower_back
  - `forearm` → forearms
  - `gluteal` → glutes
  - `quadriceps` → quads
  - `hamstring` → hamstrings
  - `adductor` → adductors
  - `abductors` → abductors
  - `calves`, `left-soleus`, `right-soleus` → calves
  - `head`, `neck`, `knees` → not a region, drawn in the base body colour
- Front and back views are shown side by side, and the pair fits in 360 px.
- A region is `primary` if any selected exercise has it as primary. Otherwise it is `secondary` if any has it as secondary. Otherwise it is unhighlighted.
- On the summary, share and past-workout screens, the map shows the saved workout's exercises, with the same two levels. It is not shaded by volume or set count. If none of the exercises has a known region, the map is left out (M16).
- **On Progress the map is shaded by sets** (M27): four steps, each a quarter of what the week's most-worked muscle did, so it agrees with the bars under it. A week with no sets shows the body unlit.
- In the picker, the map shows the workout's exercises plus the one under the cursor or tap, previewed with a dashed outline. Updating it on selection must take under 16 ms.

### Sharing (M17, D38)

The owner of a saved workout can turn on a link that anyone can open without signing in. It shows effectively the summary screen.

- **The link is `<site>/s/<workout id>`,** which chat apps can preview and which sends people on to `#/share/<workout id>` (§ Link previews). Links sent before previews existed, straight to `#/share/<workout id>`, keep working. The workout id is the only key. It carries 74 random bits, so it can't be guessed, and it opens nothing unless the owner has shared that workout.
- **It is live.** The page reads the current workout, so an edit shows up on the next load. It lasts until the owner taps **Stop sharing** or deletes the workout. There is no expiry. Sharing the same workout again brings back the same link.
- **Public:** the start time, the `Summary`, which includes previous bests, and the custom exercises that workout uses (M15). **Never public:** the notes, the full set list, the owner's id, name or email, their stats, their other custom exercises, or any other workout.
- **Every dead link looks the same.** Malformed, unknown, never shared, no longer shared and deleted all give the same 404 body, so a reply never confirms that a workout exists.
- **Only the owner can share or stop sharing**, and only a workout the server already has. A workout still in the pending queue offers no Share button.
- **Sharing is never a side effect of looking.** The history detail screen says whether a workout is shared without the person having to tap Share.
- **Opening a shared link never changes the visitor's device state:** not their in-progress workout, pending queue, edit draft or cached summary.

### Link previews (M18, D41)

A shared link shows as a card in chat apps: the muscle map of what was worked, with a few words beside it.

- **`GET /s/{id}` is a small HTML page** with Open Graph tags, and a script that goes on to `#/share/{id}`. `GET /s/{id}/card.png` is the 1200 × 630 picture it names. Both work only while the owner is sharing, and both are `no-store`.
- **What the card leads with.** The first of these that applies, and the line is left out when none does:
  1. "New volume record!"
  2. "New exercise record!", or "3 exercise records!" (counted by exercise, not by kind of record)
  3. "Matched their best" (the same volume as their best, above 0 lb)
- **With no headline, the main muscles move up into its place and grow.** With no exercise it knows (in the catalog, or one of the owner's own), the amount lifted leads and there is no map. "Workout complete" is never used: it is true of every workout.
- **The amount is the volume, or the total reps when the volume is 0 lb.** Duration and set count come under it.
- **The title under the picture follows the same order:** "New volume record: 14,585 lb", "Upper back, Glutes: 11,015 lb", "Workout: 1,350 lb".
- **No date on the card.** The server knows the time in UTC but not the owner's time zone, so it could name the wrong day.
- **A dead link's page is the same for every kind of dead link**, a 404 with no tags. It leads to the share screen, which explains.
- **A chat app keeps its own copy of a card**, so one already sent stays after Stop sharing. The Share panel says so.

### API

Base path is `/api`, all JSON in snake_case. Every route except `GET /api/health`, `GET /api/shared/{id}` and the two under `/s/` needs an authenticated user. Error bodies look like `{"error": "<human message>"}`. Status codes: 400 validation, 401 no user, 404 not found, 409 stats version conflict after 3 retries (or, for sharing, a link already held by another account), 429 throttled by API Gateway, 413 body over 256 KB, 500 otherwise.

| Method & path | Body → Response |
|---|---|
| `GET /api/health` | → `{"ok":true,"version":"<git sha or dev>"}`. No auth. |
| `GET /api/stats` | → `Stats` (below). An empty account returns empty maps and `null`s, not 404. |
| `PUT /api/workouts/{id}` | `Workout` → `{"workout":Workout,"summary":Summary}`. Creates or replaces. If the stored workout is identical, it returns the stored summary with no writes. `{id}` must equal `body.id`. |
| `GET /api/workouts?limit=20&cursor=<c>` | → `{"items":[WorkoutListItem],"next_cursor":string\|null}`, newest first. `limit` is 1–50. |
| `GET /api/workouts/{id}` | → `{"workout":Workout,"summary":Summary,"shared":bool}`. `shared` (M17) is on this route only, not on `PUT` or the list. |
| `DELETE /api/workouts/{id}` | → 204, and stats are rebuilt. Deleting a missing workout returns 204 (idempotent). |
| `PUT /api/workouts/{id}/share` | no body → 204 (M17). Turns the link on. Idempotent. 404 if the caller has no such workout, 409 if another account already holds a link for that id. |
| `DELETE /api/workouts/{id}/share` | → 204 (M17). Turns the link off. Idempotent, including when there is no link. Another account's link is left alone, and the reply is still 204. |
| `GET /api/shared/{id}` | → `SharedWorkout` (M17). **No auth**, and any `Authorization` header is ignored. 404 for every kind of dead link, a malformed id included. `Cache-Control: no-store` on every reply. |
| `GET /s/{id}` | → HTML with preview tags (M18, § Link previews). **No auth.** 404 for every kind of dead link, 500 if the store fails; both still lead into the app. `Cache-Control: no-store`. |
| `GET /s/{id}/card.png` | → the preview's picture (M18). **No auth.** 404 for a dead link. `Cache-Control: no-store`. |
| `GET /api/exercises/custom` | → `{"items":[CustomExercise]}` (M15) |
| `PUT /api/exercises/custom/{id}` | `CustomExercise` → `CustomExercise` as stored (M15). Creates or replaces. `{id}` must equal `body.id`. |
| `DELETE /api/exercises/custom/{id}` | → 204 (M15). Idempotent. Workouts keep referencing the id, and the UI shows "Deleted exercise". |
| `GET /api/routines` | → `{"items":[Routine]}` (M22) |
| `PUT /api/routines/{id}` | `Routine` → `Routine` as stored (M22). Creates or replaces. `{id}` must equal `body.id`. |
| `DELETE /api/routines/{id}` | → 204 (M22). Idempotent. |
| `GET /api/progress?since=<RFC 3339>` | → `{"items":[ProgressPoint]}` (M23), oldest first, for workouts with `started_at ≥ since`. `since` is required. |
| `GET /api/export` | → `{"workouts":[Workout],"custom_exercises":[CustomExercise],"routines":[Routine]}` (M25). `Cache-Control: no-store`. |

**Shapes**:

```jsonc
// Workout (validated server-side)
{
  "id": "0193d2c4-...",            // UUIDv7, client-generated at Start
  "started_at": "2026-12-18T17:00:00Z", // RFC 3339 UTC
  "ended_at": "2026-12-18T18:02:00Z",   // ≥ started_at, ≤ started_at + 12 h
  "notes": "felt strong",           // ≤ 2000 chars
  "exercises": [                    // 1–30 entries, exercise_id unique
    { "exercise_id": "0007",        // 4 digits or c_<uuid>
      "sets": [ { "weight_lb": 25, "reps": 12 } ] }  // 1–30 sets; weight 0–1000 (finite, rounded to 0.1); reps 1–100
  ]
}

// WorkoutListItem
{ "id": "...", "started_at": "...", "ended_at": "...", "exercise_ids": ["0007"],
  "set_count": 3, "volume_lb": 900, "notes": "felt strong" }

// Stats
{ "workouts": 12,
  "best_workout_volume_lb": { "value": 15000, "workout_id": "..." } | null,
  "exercises": { "0007": {
      "times_done": 5, "last_done_at": "...", "last_workout_id": "...",
      "last_sets": [ { "weight_lb": 25, "reps": 12 } ],
      "heaviest_lb":    { "value": 30,   "workout_id": "..." } | null,
      "best_e1rm_lb":   { "value": 40.0, "workout_id": "..." } | null,
      "best_volume_lb": { "value": 900,  "workout_id": "..." } | null,
      "most_reps":      { "value": 20,   "workout_id": "..." } | null } } }

// Summary
{ "workout_id": "...", "duration_s": 3720, "set_count": 14, "rep_count": 140,
  "volume_lb": 12340,
  "previous_best_volume_lb": 11200 | null,
  "is_volume_record": true,
  "records": [ { "exercise_id": "0007", "kind": "heaviest" | "e1rm" | "volume" | "reps",
                 "value": 30, "previous": 25 } ],
  "firsts": [ "0123" ],
  "per_exercise": [ { "exercise_id": "0007", "volume_lb": 900, "top_set": { "weight_lb": 30, "reps": 10 } } ] }

// SharedWorkout (M17): its own type, never a serialised Workout with fields removed
{ "started_at": "2026-12-18T17:00:00Z",
  "summary": Summary,
  "custom_exercises": [CustomExercise] }  // M15: only the ones this workout uses, minus any deleted

// CustomExercise (M15)
{ "id": "c_0193d2c4-...",
  "name": "Titan Belt Squat",       // 1–60 chars, whitespace collapsed
  "equipment": "cable",             // cable, bodyweight, dumbbell, barbell, band or kettlebell
  "primary": ["quads"],             // 1+ of the 17 regions
  "secondary": ["glutes"] }         // regions, minus primary

// Routine (M22)
{ "id": "0193d2c4-...",             // UUIDv7, client-generated
  "name": "Push day",               // 1–60 chars, whitespace collapsed
  "exercise_ids": ["0007"] }        // 1–30, unique, in order; 4 digits or c_<uuid>

// ProgressPoint (M23): null means the same as in Stats, no set that counts
{ "started_at": "2026-12-18T17:00:00Z", "volume_lb": 12340,
  "exercises": [ { "exercise_id": "0007", "set_count": 3, "heaviest_lb": 30 | null,
                   "best_e1rm_lb": 40 | null, "most_reps": 20 | null } ] }
```

**Auth**:

- **Deployed**: API Gateway's JWT authorizer validates the Cognito **access token**. The Lambda reads the user id from `requestContext.authorizer.jwt.claims.sub`.
- **Local only** (`tetsu-local`): the header `Authorization: Bearer dev:<name>` makes the user `dev:<name>`. The Lambda binary never accepts it, and a test proves that.

### Storage (DynamoDB, single table `tetsu`)

`pk` and `sk` are strings. The table uses **provisioned** capacity of 5 RCU and 5 WCU, with no autoscaling and no GSIs. That is inside the always-free allowance (D8).

| pk | sk | Attributes |
|---|---|---|
| `USER#<sub>` | `WORKOUT#<id>` | `workout` (JSON string), `summary` (JSON string), `started_at`, `volume_lb`, `set_count`, `exercise_ids` (list) |
| `USER#<sub>` | `STATS` | `stats` (JSON string), `version` (number, used for optimistic locking with a conditional put) |
| `USER#<sub>` | `CUSTOMEX#<id>` | `exercise` (JSON string) (M15) |
| `USER#<sub>` | `ROUTINE#<id>` | `routine` (JSON string) (M22) |
| `SHARE#<workout id>` | `SHARE` | `owner` (the `sub` of the user who shared it) (M17) |

- UUIDv7 ids sort by creation time, so listing is a `Query` with `ScanIndexForward=false` and `begins_with(sk, "WORKOUT#")`.
- **Create fast path**: if the new workout's `(started_at, id)` comes after the latest existing workout, `prior = current stats`. Apply it incrementally, write the workout, then write the stats with a version check.
- **Otherwise** (an edit, a delete, or a back-dated create): query all the user's workouts and rebuild stats from scratch with `tetsu-core`. A few hundred items is cheap at this scale.

- **Sharing** (M17). The share item only points at the workout, so it never goes stale and saves don't touch it.
  - Turn on: read the caller's workout, then put the item if `attribute_not_exists(pk) OR owner = <caller>`.
  - Turn off: delete the item if `owner = <caller>`. A failed condition means there is nothing of the caller's to delete, which is a success.
  - `GET /api/workouts/{id}` reads the workout and its share item in one `BatchGetItem`. `shared` is true only if `owner` is the caller.
  - `GET /api/shared/{id}` reads the share item, then the workout. That is **two single-item reads**, a deliberate exception to the one-query rule (D38). Both are eventually consistent, which halves what a stranger's request costs. A workout with custom exercises in it adds a third, a `BatchGetItem` of just those (M15).
  - `GET /s/{id}` and its `card.png` make the same reads (D41).
  - Deleting a workout leaves its share item behind. It points at nothing, so the link is a 404.
- **Progress** (M23) is one `Query` over a year of `WORKOUT#` keys, eventually consistent. At three workouts a week and 2–3 KB each that is about 50 RCU, which comes out of the table's saved-up burst (up to 1,500). So the phone keeps the reply rather than asking on every screen.
- **Export** (M25) is one `Query` on `pk` alone. It reads everything the person has and is only ever run by hand.

### Look and feel

- Dark theme, steel greys with one hot accent (molten orange). All colours, spacing and radii are CSS custom properties in `web/css/app.css`'s `:root`. No literal colours anywhere else.
- A light theme follows the phone's setting (M26). It overrides colour tokens and nothing else, and there is no switch in the app. Text reaches 4.5:1 in both, except the example text in an empty box in dark, which is the browser's own grey (D51). The installed app's splash screen and the link-preview card stay dark.
- Mobile first: designed at 380 px wide, and it must also look intentional at 1280 px (centred column, max-width 560 px). No horizontal scrolling at 320 px.
- Touch targets are at least 44×44 CSS px. Steppers and ✓ are at least 48 px tall. Number text is at least 20 px.
- System font stack. No web fonts, so first paint never waits on a font.
- `prefers-reduced-motion` disables all transitions, including the summary's count-up animation.

### Summary screen fun

A pure function `funEquivalent(volume_lb)` returns, for example, "about 3 grand pianos". It picks the object from a fixed table whose count lands in 1–20, preferring the largest object that does. The table: bowling ball 15 lb, golden retriever 70, vending machine 600, grand piano 990, polar bear 1,000, giraffe 2,600, compact car 2,900, African elephant 13,000, blue whale heart 400, school bus 25,000. Below 15 lb it returns `null`.

## Intended architecture

Logic is pure, and I/O lives at the edge (D4).

- **`crates/tetsu-card`** (Rust lib, M18): the link-preview card, its words and its picture. As pure as `tetsu-core`.
- **`crates/tetsu-core`** (Rust lib): domain types, validation, volume, Epley, stats `apply` and `rebuild`, and `summarize`. No async, no I/O, no AWS, no HTTP, no clock (time is passed in).
- **`crates/tetsu-api`** (Rust lib + 2 bins):
  - axum router and handlers over a `Store` trait.
  - `MemoryStore` for tests and local dev, and `DynamoStore`, the only module importing `aws-sdk-dynamodb`.
  - `bin/lambda.rs` wraps the router with `lambda_http`, using API Gateway auth.
  - `bin/local.rs` serves `web/` plus `/api` on `:8080` with `MemoryStore` and dev auth.
- **`crates/tetsu-presignup`** (Rust bin): Cognito pre-sign-up trigger. It rejects emails not in `ALLOWED_EMAILS`.
- **`web/`** is served as-is with no build step:
  - `js/core/`: pure ES modules. No DOM, `fetch`, `localStorage`, `Date.now()`, `new Date()` without arguments, `Math.random` or `crypto`. Time and randomness are passed in.
  - `js/io/`: `api.js`, `store.js` (localStorage), `auth.js`.
  - `js/ui/`: views and DOM helpers.
  - `main.js`: boot and router.
- **`tools/`**: Node scripts with no dependencies (catalog build, icon render).
- **`infra/bootstrap`** (OpenTofu, applied once by hand): the state bucket and the GitHub OIDC deploy role.
- **`infra/app`** (OpenTofu, applied by CI): everything else.

## Testing strategy

- **Rust core:**
  - Unit tests with sentence names for every rule in **Records** and **Units**, including ties, firsts, `reps == 13`, zero weight and back-dated workouts.
  - A `proptest` invariant: applying workouts incrementally in order equals `rebuild` over the same workouts.
- **Rust API:**
  - Handler tests through `tower::ServiceExt::oneshot` against `MemoryStore`: every status code in the API table, and idempotent PUT.
  - Dynamo item marshalling as pure functions with round-trip tests. No live DynamoDB.
- **JS core:** `node --test` in `tests/js/`. Covers workout actions, pre-fill, finish filtering, search ranking, muscle-load aggregation, formatting, `funEquivalent` and backoff schedule.
- **Boundary and budget tests:**
  - `tests/js/boundary.test.js` greps `web/js/core` for forbidden APIs.
  - `tests/js/budget.test.js` fails if `app.css` is over 15 KB or `exercises.json` is over 200 KB (uncompressed). App JS has no size cap (D28).
- **E2E:**
  - Playwright against `tetsu-local` at 380×800 and 1280×800, saving screenshots to `test-results/`.
  - Flows: full workout (start, add, check, finish, summary), and reload mid-workout restoring state.
  - Sharing (M17): a signed-out visitor opens a link, and it stops working once unshared.
  - Offline: `context.setOffline(true)` → finish → pending banner → back online → saved.
- **Infra:**
  - `tofu fmt -check`, `tofu validate`.
  - `tofu test` with `mock_provider "aws"` to assert free-tier guards: DynamoDB `PROVISIONED` 5/5, Lambda `arm64`, log retention 14 days, no NAT or VPC, CloudFront `/api/*` behaviour with caching disabled.
- **Not verifiable offline**, so the maintainer checks these on first deploy via `docs/DEPLOY.md`: the Cognito plus Google login round trip, ACM validation, and real DynamoDB.

## Risks and unknowns

- **Cognito with Google federation, and ACM with an external registrar**, can't be exercised in tests. M10–M12 lean on `tofu test` mocks plus a careful runbook. The first real deploy (after M12) is where problems surface.
- **A public route (M17).** `GET /api/shared/{id}` is the first route that reads user data without a token. It returns its own narrow type, has its own throttle so strangers can't use up the capacity that saves need, and a test pins the exact list of open routes. M18 adds two more that show less. The three together are held to 4 requests a second, which is under the table's 5 RCU unless the workout uses custom exercises (D42).
- **Chat apps' preview readers (M18)** can't be exercised in tests. Each reads the tags its own way, so the maintainer checks real chats after a deploy (`docs/DEPLOY.md`).
- **Dataset quality.** Muscle vocabulary or names may surprise us. M2's fail-on-unknown-term rule and the at-least-one-primary-region rule catch this at build time.
- **Service worker staleness.** A bad cache strategy can pin users to an old app. M14 uses network-first for HTML and config, plus a versioned cache name. Everything is served with `Cache-Control: no-cache` and revalidated by ETag (D13).
- **OpenTofu providers in cloud sessions.** `tofu init` needs `registry.opentofu.org`. If the session's network blocks it, `make check` fails at the infra step. The routine's environment must allow it.
- **CSS budget.** It is all but used up: about 40 bytes are left under the 15 KB cap after M27. Raising it is the maintainer's call.
- **Saving a file from an installed iPhone app (M25)** can't be tested here, and has long been the least reliable part of web apps on iOS. The maintainer checks it after the deploy.
- **Executor capacity.** Tasks are written for a smaller model. If a night's PR shows the task was under-specified, tighten the task text rather than letting the agent guess.

## Milestones

The task-level breakdown, with Needs and acceptance criteria, is in `docs/ROADMAP.md`. In brief:

- **M0**: Bootstrap the toolchain (Rust workspace, `web/` skeleton, dev-only npm tooling, `infra/` skeleton, `make check`, CI on).
- **M1**: Workout domain and records in `tetsu-core`.
- **M2**: Exercise catalog generator and committed catalog.
- **M3**: HTTP API over an in-memory store, plus the `tetsu-local` dev server.
- **M4**: Client workout state (pure JS core) and local persistence.
- **M5**: Workout UI vertical slice: start, pick, log, finish, save with retry.
- **M6**: Muscle map.
- **M7**: End-of-workout summary screen.
- **M8**: DynamoDB store, Lambda entrypoint and pre-sign-up allowlist.
- **M9**: OpenTofu: bootstrap stack, data, compute and API.
- **M10**: OpenTofu: Cognito with Google, and hosting (S3, CloudFront, ACM).
- **M11**: Browser sign-in (OAuth code + PKCE).
- **M12**: Deploy workflow and runbook. **After this, Tetsu is live.**
- **M13**: History: list, detail, edit, delete, repeat.
- **M14**: PWA: manifest, icons, service worker, offline.
- **M16**: Muscle map on the summary screen.
- **M17**: Share a workout by public link.
- **M18**: Link previews for shared workouts.
- **M15**: Custom exercises (after M17, D38).
- **M19**: Rest timer, and a Settings screen.
- **M20**: Exercise instructions.
- **M21**: Show weights in kilograms.
- **M22**: Named routines.
- **M23**: Progress: weekly volume and sets per muscle.
- **M24**: Progress for one exercise.
- **M25**: Export as JSON or CSV.
- **M26**: Light theme.
- **M27**: Muscle map on past workouts and Progress, and a menu on Home.
