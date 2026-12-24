// Make a routine, or change one (PLAN § Routines). Nothing is saved until Save. Until then the
// draft lives in `ctx`, so it is still there after a trip to the exercise picker, and a reload
// drops it.

import { exerciseName, MAX_NAME_CHARS } from "../core/custom-exercises.js";
import { buildRoutine, moveInRoutine, removeFromRoutine, routineFrom } from "../core/routines.js";
import { routinePath } from "../core/routes.js";
import { deleteErrorText } from "../core/synced-list.js";
import { uuidv7 } from "../core/uuid7.js";
import { createConfirm } from "./confirm.js";
import { btn, h } from "./dom.js";
import { openRoutine, routineSlot } from "./slot.js";

/** @typedef {import("../core/routines.js").Routine} Routine */

/**
 * Opens the form on a new routine.
 * @param {import("../main.js").Ctx} ctx
 * @param {{exercises: readonly {exercise_id: string}[]}} workout whose exercises to start with
 * @param {string} from the screen that Back goes to
 */
export function newRoutine(ctx, workout, from) {
  const id = uuidv7(ctx.now(), ctx.randomBytes16());
  ctx.routineDraft = { routine: routineFrom(workout, { id, name: "" }), from, changed: false };
  ctx.navigate(routinePath(id));
}

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {string} id
 * @returns {() => void} unmount
 */
export function mountRoutineForm(root, ctx, id) {
  ctx.search = null; // the picker starts afresh from here
  const opened = openRoutine(ctx, id);
  if (!opened) return mountMissing(root, ctx, id);

  let draft = opened;
  let unmounted = false;
  const isNew = !ctx.routines.all().some((r) => r.id === id);
  const error = h("p", { class: "notice notice-error", role: "alert", hidden: true });
  const confirm = createConfirm();
  const list = h("div", { class: "cards" });
  const name = h("input", {
    class: "search",
    type: "text",
    value: draft.routine.name,
    maxlength: MAX_NAME_CHARS,
    placeholder: "Push day",
    autocomplete: "off",
    autocapitalize: "words",
    oninput: () => keep({ ...draft.routine, name: name.value }),
  });

  /** @param {Routine} routine */
  function keep(routine) {
    draft = { ...draft, routine, changed: true };
    ctx.routineDraft = draft;
  }

  /** @param {Routine} routine */
  function rearrange(routine) {
    keep(routine);
    drawList();
  }

  /** @param {string} label @param {string} text @param {() => void} onclick */
  const icon = (label, text, onclick) =>
    h("button", { class: "icon-btn", type: "button", "aria-label": label, onclick }, text);

  const names = () => draft.routine.exercise_ids.map((e) => exerciseName(e, ctx.byId));
  let drawnWith = "";

  function drawList() {
    drawnWith = names().join("\n");
    const cards = names().map((label, i) => {
      const exerciseId = draft.routine.exercise_ids[i] ?? "";
      const equipment = ctx.byId.get(exerciseId)?.equipment;
      return h(
        "article",
        { class: "card", dataset: { exerciseId } },
        h(
          "header",
          { class: "card-head" },
          h("div", null, h("h2", null, label), equipment && h("p", { class: "dim" }, equipment)),
          h(
            "div",
            { class: "card-actions" },
            icon(`Move ${label} up`, "↑", () => rearrange(moveInRoutine(draft.routine, i, -1))),
            icon(`Move ${label} down`, "↓", () => rearrange(moveInRoutine(draft.routine, i, 1))),
            icon(`Remove ${label}`, "✕", () => rearrange(removeFromRoutine(draft.routine, i))),
          ),
        ),
      );
    });
    list.replaceChildren(
      ...(cards.length ? cards : [h("p", { class: "dim empty" }, "No exercises yet. Add one.")]),
    );
  }

  /** @param {string} message */
  function showError(message) {
    error.textContent = message;
    error.hidden = false;
    error.scrollIntoView({ block: "nearest" });
  }

  /** Leaves no form behind for the phone's Back button to reopen. @param {string} path */
  function leave(path) {
    ctx.routineDraft = null;
    location.replace(`#${path}`);
  }

  function onBack() {
    if (!draft.changed) return leave(draft.from);
    confirm.ask({
      question: isNew ? "Discard this routine?" : "Discard your changes to this routine?",
      yes: "Discard",
      no: "Keep editing",
      onYes: () => leave(draft.from),
    });
  }

  function onSave() {
    const built = buildRoutine(draft.routine);
    if (!built.ok) return showError(built.message);
    if (!ctx.routines.save(built.routine).ok) {
      return showError(
        "Couldn't save on this phone. Its storage is full or blocked. Free some space, then tap Save again.",
      );
    }
    leave("/"); // where it can be seen, one tap from starting
  }

  const save = btn("btn-primary btn-big", "Save", onSave);
  const del = btn("btn-quiet", "Delete routine", () =>
    confirm.ask({
      question: "Delete this routine? The workouts you did with it are kept.",
      yes: "Delete routine",
      no: "Cancel",
      onYes: () => void remove(),
    }),
  );

  async function remove() {
    confirm.close();
    error.hidden = true;
    save.disabled = true; // saving now would bring it back
    del.disabled = true;
    del.textContent = "Deleting…";
    const res = await ctx.routines.remove(id);
    if (unmounted) return;
    if (res.ok) return leave("/");
    save.disabled = false;
    del.disabled = false;
    del.textContent = "Delete routine";
    showError(deleteErrorText(res.error));
  }

  root.replaceChildren(
    header(isNew ? "New routine" : "Edit routine", btn("btn-secondary", "Back", onBack)),
    h("label", null, h("span", { class: "dim" }, "Name"), name),
    h("h2", null, "Exercises"),
    list,
    h(
      "a",
      { class: "btn btn-secondary btn-block", href: `#${routineSlot(ctx, id).pickerPath}` },
      "Add exercise",
    ),
    error,
    save,
    ...(isNew ? [] : [del]),
    confirm.el,
  );
  drawList();
  if (ctx.scrollTo) {
    list
      .querySelector(`[data-exercise-id="${CSS.escape(ctx.scrollTo)}"]`)
      ?.scrollIntoView({ block: "center" });
    ctx.scrollTo = null;
  }
  const offExercises = ctx.customExercises.subscribe(() => {
    if (names().join("\n") !== drawnWith) drawList();
  });
  return () => {
    unmounted = true;
    offExercises();
  };
}

/** @param {string} title @param {HTMLElement} back */
const header = (title, back) => h("header", { class: "bar" }, h("h1", null, title), back);

/**
 * No such routine here: it was deleted, a reload dropped it before it was saved, or this phone
 * hasn't fetched the list yet. In that last case the form opens as soon as it arrives.
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {string} id
 * @returns {() => void} unmount
 */
function mountMissing(root, ctx, id) {
  root.replaceChildren(
    header("Routine", h("a", { class: "btn btn-secondary", href: "#/" }, "Back")),
    h(
      "p",
      { class: "notice" },
      "This routine isn't on this phone. It may have been deleted, or never saved.",
    ),
  );
  let unmount = ctx.routines.subscribe(() => {
    if (!openRoutine(ctx, id)) return;
    unmount();
    unmount = mountRoutineForm(root, ctx, id);
  });
  return () => void unmount();
}
