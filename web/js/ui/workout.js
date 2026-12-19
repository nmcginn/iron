// The active workout. Every change goes core action → `store.saveActive` → paint, so the
// screen is never ahead of the disk (CLAUDE.md priority 1). *Value* changes (weight, reps, ✓)
// repaint the existing inputs in place, so a tap on ✓ is never lost to a re-render and a
// half-typed number isn't clobbered. *Structure* changes (add/remove/move) rebuild the cards.

import { formatClock } from "../core/format.js";
import {
  addSet,
  finish,
  moveExercise,
  removeExercise,
  removeSet,
  setNotes,
  setReps,
  setWeight,
  toggleDone,
  weightStep,
} from "../core/workout.js";
import { muscleLoad } from "../core/muscles.js";
import { createBodyMapPanel } from "./bodymap.js";
import { btn, h } from "./dom.js";

/** @typedef {import("../core/workout.js").ActiveWorkout} ActiveWorkout */

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @returns {() => void} unmount
 */
export function mountWorkout(root, ctx) {
  let w = ctx.store.loadActive();
  if (!w) {
    ctx.navigate("/");
    return () => {};
  }

  /** @type {{weight: HTMLInputElement, reps: HTMLInputElement, check: HTMLButtonElement, remove: HTMLButtonElement, row: HTMLElement}[][]} */
  let rows = [];
  const cards = h("div", { class: "cards" });
  const map = createBodyMapPanel();
  const error = h("p", { class: "notice notice-error", role: "alert", hidden: true });
  const panel = h("section", { class: "notice", role: "alertdialog", hidden: true });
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
   */
  function commit(next, kind) {
    if (!w || next === w) return;
    // Disk first. If it fails the workout carries on in memory, with a warning.
    const saved = ctx.store.saveActive(next);
    w = next;
    showError(saved.ok ? null : saved.error.message);
    if (kind === "structure") buildCards();
    else paint();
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
        ? setWeight(w, ei, si, set.weight_lb + delta * weightStep(equipment))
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
        if (document.activeElement !== r.weight) r.weight.value = String(set.weight_lb);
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
   * @param {string} unit
   */
  function field(ei, si, field, unit) {
    const input = h("input", {
      class: "num",
      type: "text",
      inputmode: field === "weight" ? "decimal" : "numeric",
      autocomplete: "off",
      "aria-label": `${field === "weight" ? "Weight in pounds" : "Reps"}, set ${si + 1}`,
      oninput: () => {
        const n = Number(input.value.replace(",", "."));
        if (!w || input.value.trim() === "") return;
        commit(field === "weight" ? setWeight(w, ei, si, n) : setReps(w, ei, si, n), "values");
      },
      // Typing replaces the old number instead of appending to "0".
      onfocus: () => input.select(),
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
      h("span", { class: "unit" }, unit),
    );
    return { group, input };
  }

  function buildCards() {
    rows = [];
    cards.replaceChildren();
    const current = w;
    if (!current) return;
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
      const name = info?.name ?? "exercise";
      /** @type {typeof rows[number]} */
      const exRows = [];
      const list = h("ol", { class: "sets" });
      ex.sets.forEach((_, si) => {
        const weight = field(ei, si, "weight", "lb");
        const reps = field(ei, si, "reps", "reps");
        const check = h(
          "button",
          {
            class: "check",
            type: "button",
            "aria-pressed": "false",
            "aria-label": `Set ${si + 1} done`,
            onclick: change((x) => toggleDone(x, ei, si), "values"),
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
              h("h2", null, info?.name ?? "Unknown exercise"),
              info ? h("p", { class: "dim" }, info.equipment) : null,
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

  /** @param {"empty" | "discard"} kind */
  function showPanel(kind) {
    const discard = btn("btn-danger", "Discard workout", () => {
      ctx.store.clearActive();
      ctx.navigate("/");
    });
    const keep = btn("btn-secondary", "Keep logging", () => {
      panel.hidden = true;
    });
    panel.replaceChildren(
      h(
        "p",
        null,
        kind === "empty"
          ? "Nothing to save. Tick ✓ on at least one set with reps first, or discard this workout."
          : "Discard this workout? Every set you logged will be deleted from this phone.",
      ),
      h("div", { class: "row" }, discard, keep),
    );
    panel.hidden = false;
    panel.scrollIntoView({ block: "center" });
  }

  function onFinish() {
    if (!w) return;
    const result = finish(w, ctx.now());
    if (!result.ok) return showPanel("empty");
    // Queue first, clear the active slot second (store.finishToPending), then start a save.
    const queued = ctx.store.finishToPending(result.workout);
    if (!queued.ok) return showError(queued.error.message);
    void ctx.sync.drain();
    ctx.navigate(`/summary/${result.workout.id}`);
  }

  const tick = () => {
    if (w) timer.textContent = formatClock((ctx.now() - Date.parse(w.started_at)) / 1000);
  };
  tick();
  const interval = setInterval(tick, 1000);

  root.replaceChildren(
    h("header", { class: "bar" }, h("h1", null, "Workout"), timer),
    error,
    map.el,
    cards,
    h("a", { class: "btn btn-secondary btn-block", href: "#/workout/add" }, "Add exercise"),
    h("label", { class: "notes" }, h("span", { class: "dim" }, "Notes"), notes),
    btn("btn-primary btn-big", "Finish", onFinish),
    btn("btn-quiet", "Discard workout", () => showPanel("discard")),
    panel,
  );
  notes.value = w.notes;
  buildCards();
  return () => clearInterval(interval);
}
