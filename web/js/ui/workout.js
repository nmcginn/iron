// The workout screen, for the workout in progress and for editing a past one (ui/slot.js says
// which). Every change goes core action → storage → paint, so the
// screen is never ahead of the disk (CLAUDE.md priority 1). *Value* changes (weight, reps, ✓)
// repaint the existing inputs in place, so a tap on ✓ is never lost to a re-render and a
// half-typed number isn't clobbered. *Structure* changes (add/remove/move) rebuild the cards.

import { exerciseName } from "../core/custom-exercises.js";
import { formatClock, formatDay, lbToUnit, unitToLb } from "../core/format.js";
import {
  addSet,
  followersOf,
  moveExercise,
  nudgeWeight,
  removeExercise,
  removeSet,
  setNotes,
  setReps,
  setWeight,
  toggleDone,
} from "../core/workout.js";
import { muscleLoad } from "../core/muscles.js";
import { createBodyMapPanel } from "./bodymap.js";
import { createConfirm } from "./confirm.js";
import { btn, h } from "./dom.js";
import { createHowTos } from "./how-to.js";
import { createRestBar } from "./rest-bar.js";

/** @typedef {import("../core/workout.js").ActiveWorkout} ActiveWorkout */

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {import("./slot.js").Slot} slot
 * @returns {() => void} unmount
 */
export function mountWorkout(root, ctx, slot) {
  ctx.search = null; // the picker starts afresh from here
  let w = slot.load();
  if (!w) {
    ctx.navigate(slot.exitPath);
    return () => {};
  }

  const { unit } = ctx.store.loadPrefs(); // for the inputs only: `w` is always in pounds
  /** @type {{weight: HTMLInputElement, reps: HTMLInputElement, check: HTMLButtonElement, remove: HTMLButtonElement, row: HTMLElement}[][]} */
  let rows = [];
  const cards = h("div", { class: "cards" });
  const map = createBodyMapPanel();
  const howTo = createHowTos();
  const error = h("p", { class: "notice notice-error", role: "alert", hidden: true });
  const confirm = createConfirm();
  const rest = slot.editing ? null : createRestBar(ctx, w.id);
  const timer = h("span", { class: "timer", "aria-label": "Time since you started" });
  const notes = h("textarea", {
    rows: 2,
    maxlength: 2000,
    placeholder: "How did it feel?",
    "aria-label": "Notes",
    oninput: () => w && commit(setNotes(w, notes.value), "values"),
  });

  /** @param {string | null} message */
  function showError(message) {
    error.textContent = message ?? "";
    error.hidden = !message;
  }

  /**
   * @param {NonNullable<typeof w>} next
   * @param {"values" | "structure"} kind
   * @returns {boolean} is it on disk?
   */
  function commit(next, kind) {
    if (!w || next === w) return true;
    // Disk first. If it fails the workout carries on in memory, with a warning.
    const saved = slot.save(next);
    w = next;
    showError(saved.ok ? null : saved.error.message);
    if (kind === "structure") buildCards();
    else paint();
    return saved.ok;
  }

  /** ✓. The set comes first: its rest starts once it is on disk. @param {number} ei @param {number} si */
  function toggle(ei, si) {
    if (!w) return;
    const saved = commit(toggleDone(w, ei, si), "values");
    if (!w.exercises[ei]?.sets[si]?.done) rest?.clear();
    else if (saved) rest?.start();
  }

  /**
   * A click handler that applies a core action to the current workout.
   * @param {(w: ActiveWorkout) => ActiveWorkout} action
   * @param {"values" | "structure"} [kind]
   */
  const change =
    (action, kind = "structure") =>
    () =>
      w && commit(action(w), kind);

  /** @param {number} ei @param {number} si @param {"weight" | "reps"} field @param {number} delta */
  function nudge(ei, si, field, delta) {
    const set = w?.exercises[ei]?.sets[si];
    if (!w || !set) return;
    const equipment = ctx.byId.get(w.exercises[ei]?.exercise_id ?? "")?.equipment ?? "";
    commit(
      field === "weight"
        ? setWeight(w, ei, si, nudgeWeight(set.weight_lb, delta, equipment, unit))
        : setReps(w, ei, si, set.reps + delta),
      "values",
    );
  }

  /** Updates inputs and ✓ states from `w` without replacing any element. */
  function paint() {
    if (!w) return;
    rows.forEach((exRows, ei) => {
      exRows.forEach((r, si) => {
        const set = w?.exercises[ei]?.sets[si];
        if (!set) return;
        // Never overwrite the field being typed in.
        if (document.activeElement !== r.weight) {
          r.weight.value = String(lbToUnit(set.weight_lb, unit));
        }
        if (document.activeElement !== r.reps) r.reps.value = String(set.reps);
        r.check.setAttribute("aria-pressed", String(set.done));
        r.row.classList.toggle("is-done", set.done);
        r.remove.hidden = set.done;
      });
    });
    if (document.activeElement !== notes && notes.value !== w.notes) notes.value = w.notes;
  }

  /**
   * @param {string} cls @param {string} label @param {() => void} onTap @param {string} text
   */
  function stepButton(cls, label, onTap, text) {
    return h("button", { class: cls, type: "button", "aria-label": label, onclick: onTap }, text);
  }

  /**
   * @param {number} ei @param {number} si @param {"weight" | "reps"} field
   */
  function field(ei, si, field) {
    const isWeight = field === "weight";
    /** @type {number[] | undefined} who follows this weight, settled before the first digit */
    let followers;
    const name = isWeight ? `Weight in ${unit === "kg" ? "kilograms" : "pounds"}` : "Reps";
    const input = h("input", {
      class: "num",
      type: "text",
      inputmode: isWeight ? "decimal" : "numeric",
      autocomplete: "off",
      "aria-label": `${name}, set ${si + 1}`,
      oninput: () => {
        const n = Number(input.value.replace(",", "."));
        if (!w || input.value.trim() === "") return;
        commit(
          isWeight ? setWeight(w, ei, si, unitToLb(n, unit), followers) : setReps(w, ei, si, n),
          "values",
        );
      },
      onfocus: () => {
        if (w && isWeight) followers = followersOf(w, ei, si);
        input.select(); // typing replaces the old number instead of appending to "0"
      },
      // Else the mouse-up ending the tap moves the caret and drops the selection.
      onmouseup: (/** @type {Event} */ e) => e.preventDefault(),
      // Leaving the field shows the cleaned value (clamped, rounded) instead of what was typed.
      onblur: paint,
    });
    const group = h(
      "div",
      { class: `field field-${field}` },
      stepButton("step", `Decrease ${field}, set ${si + 1}`, () => nudge(ei, si, field, -1), "−"),
      input,
      stepButton("step", `Increase ${field}, set ${si + 1}`, () => nudge(ei, si, field, 1), "+"),
      h("span", { class: "unit" }, isWeight ? unit : "reps"),
    );
    return { group, input };
  }

  /** What the cards show that isn't in the workout itself. */
  const exerciseFacts = () =>
    JSON.stringify(w?.exercises.map((e) => ctx.byId.get(e.exercise_id) ?? null));
  let drawnWith = "";

  function buildCards() {
    rows = [];
    cards.replaceChildren();
    const current = w;
    if (!current) return;
    drawnWith = exerciseFacts();
    // Only structure changes (add, remove, reorder) can change which muscles are worked.
    map.update(
      muscleLoad(
        current.exercises.map((e) => e.exercise_id),
        ctx.byId,
      ),
    );
    if (current.exercises.length === 0) {
      cards.append(h("p", { class: "dim empty" }, "No exercises yet. Add one to start logging."));
    }
    current.exercises.forEach((ex, ei) => {
      const info = ctx.byId.get(ex.exercise_id);
      const name = exerciseName(ex.exercise_id, ctx.byId);
      const steps = info && howTo(info);
      /** @type {typeof rows[number]} */
      const exRows = [];
      const list = h("ol", { class: "sets" });
      ex.sets.forEach((_, si) => {
        const weight = field(ei, si, "weight");
        const reps = field(ei, si, "reps");
        const check = h(
          "button",
          {
            class: "check",
            type: "button",
            "aria-pressed": "false",
            "aria-label": `Set ${si + 1} done`,
            onclick: () => toggle(ei, si),
          },
          "✓",
        );
        const remove = stepButton(
          "icon-btn",
          `Remove set ${si + 1}`,
          change((x) => removeSet(x, ei, si)),
          "✕",
        );
        const row = h(
          "li",
          { class: "set" },
          h("div", { class: "set-index" }, h("span", null, String(si + 1)), remove),
          weight.group,
          reps.group,
          check,
        );
        exRows.push({ weight: weight.input, reps: reps.input, check, remove, row });
        list.append(row);
      });
      rows.push(exRows);
      cards.append(
        h(
          "article",
          { class: "card", dataset: { exerciseId: ex.exercise_id } },
          h(
            "header",
            { class: "card-head" },
            h(
              "div",
              null,
              h("h2", null, name),
              info
                ? h(
                    "div",
                    { class: "row" },
                    h("p", { class: "dim" }, info.equipment),
                    steps?.button,
                  )
                : null,
            ),
            h(
              "div",
              { class: "card-actions" },
              stepButton(
                "icon-btn",
                `Move ${name} up`,
                change((x) => moveExercise(x, ei, -1)),
                "↑",
              ),
              stepButton(
                "icon-btn",
                `Move ${name} down`,
                change((x) => moveExercise(x, ei, 1)),
                "↓",
              ),
              stepButton(
                "icon-btn",
                `Remove ${name}`,
                change((x) => removeExercise(x, ei)),
                "✕",
              ),
            ),
          ),
          steps?.panel,
          list,
          btn(
            "btn-secondary",
            "Add set",
            change((x) => addSet(x, ei)),
          ),
        ),
      );
    });
    paint();
    if (ctx.scrollTo) {
      const target = cards.querySelector(`[data-exercise-id="${CSS.escape(ctx.scrollTo)}"]`);
      ctx.scrollTo = null;
      target?.scrollIntoView({ block: "start" });
    }
  }

  function discard() {
    slot.clear();
    rest?.clear();
    ctx.navigate(slot.exitPath);
  }

  /** @param {string} question */
  function askDiscard(question) {
    confirm.ask({
      question,
      yes: slot.editing ? "Discard changes" : "Discard workout",
      no: slot.editing ? "Keep editing" : "Keep logging",
      onYes: discard,
    });
  }

  function onDiscard() {
    if (!slot.hasChanges()) return discard();
    askDiscard(
      slot.editing
        ? "Discard your changes? The workout stays as it was saved."
        : "Discard this workout? Every set you logged will be deleted from this phone.",
    );
  }

  function onFinish() {
    if (!w) return;
    const result = slot.finish(w);
    if (!result.ok) {
      return askDiscard(
        slot.editing
          ? "Nothing to save. Tick ✓ on at least one set with reps, or discard your changes. To remove the whole workout, delete it from its page."
          : "Nothing to save. Tick ✓ on at least one set with reps first, or discard this workout.",
      );
    }
    // Queue first, clear the slot second (io/store.js), then start a save.
    const queued = slot.queue(result.workout);
    if (!queued.ok) return showError(queued.error.message);
    rest?.clear();
    void ctx.sync.drain();
    ctx.navigate(slot.donePath(result.workout.id));
  }

  /** @type {ReturnType<typeof setInterval> | undefined} */
  let interval;
  if (!slot.editing) {
    const tick = () => {
      if (w) timer.textContent = formatClock((ctx.now() - Date.parse(w.started_at)) / 1000);
    };
    tick();
    interval = setInterval(tick, 1000);
  }

  root.replaceChildren(
    h(
      "header",
      { class: "bar" },
      h("h1", null, slot.editing ? "Edit workout" : "Workout"),
      ...(slot.editing ? [] : [timer]),
    ),
    ...(slot.editing
      ? [h("p", { class: "dim" }, `${formatDay(w.started_at)}. Only sets ticked ✓ are saved.`)]
      : []),
    error,
    map.el,
    cards,
    h("a", { class: "btn btn-secondary btn-block", href: `#${slot.pickerPath}` }, "Add exercise"),
    h("label", { class: "notes" }, h("span", { class: "dim" }, "Notes"), notes),
    btn("btn-primary btn-big", slot.editing ? "Save" : "Finish", onFinish),
    btn("btn-quiet", slot.editing ? "Discard changes" : "Discard workout", onDiscard),
    confirm.el,
    ...(rest ? [rest.el] : []), // last, so nothing is ever stuck under it
  );
  notes.value = w.notes;
  buildCards();
  const offExercises = ctx.customExercises.subscribe(() => {
    // Rebuilding could lose a tap or a half-typed number, so only if a card here is now wrong.
    if (exerciseFacts() !== drawnWith) buildCards();
  });
  return () => {
    clearInterval(interval);
    rest?.destroy();
    offExercises();
  };
}
