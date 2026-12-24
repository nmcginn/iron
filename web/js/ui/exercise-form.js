// Make an exercise, or change one you made (PLAN § Custom exercises). It is reached from the
// picker and goes back there, with the exercise in the search results, one tap from the workout.

import {
  buildExercise,
  cycleRegion,
  deleteErrorText,
  EQUIPMENT,
  isCustomId,
  MAX_NAME_CHARS,
} from "../core/custom-exercises.js";
import { describeLoad, muscleLoad } from "../core/muscles.js";
import { REGIONS } from "../core/regions.js";
import { NEW_EXERCISE } from "../core/routes.js";
import { uuidv7 } from "../core/uuid7.js";
import { renderBodyMap, updateBodyMap } from "./bodymap.js";
import { createConfirm } from "./confirm.js";
import { btn, h } from "./dom.js";

/** @typedef {import("../core/regions.js").Region} Region */

/** What the Titan is, so the likeliest answer is already there. */
const DEFAULT_EQUIPMENT = "cable";

const PRESSED = { primary: "true", secondary: "mixed" };

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {import("./slot.js").Slot} slot the workout the picker is adding to
 * @param {string} exerciseId NEW_EXERCISE, or one of this person's own
 * @returns {() => void} unmount
 */
export function mountExerciseForm(root, ctx, slot, exerciseId) {
  if (!slot.load()) {
    ctx.navigate(slot.exitPath);
    return () => {};
  }
  const isNew = exerciseId === NEW_EXERCISE;
  const existing = isCustomId(exerciseId) ? ctx.byId.get(exerciseId) : undefined;
  const header = h(
    "header",
    { class: "bar" },
    h("h1", null, isNew ? "New exercise" : "Edit exercise"),
    h("a", { class: "btn btn-secondary", href: `#${slot.pickerPath}` }, "Back"),
  );
  if (!isNew && !existing) {
    root.replaceChildren(
      header,
      h("p", { class: "notice" }, "This exercise isn't on this phone. It may have been deleted."),
    );
    return () => {};
  }

  // Made once per visit, so a double tap on Save can't create two.
  const id = existing?.id ?? `c_${uuidv7(ctx.now(), ctx.randomBytes16())}`;
  const searched = ctx.search ?? { query: "", equipment: "all" };
  let equipment =
    existing?.equipment ?? (searched.equipment === "all" ? DEFAULT_EQUIPMENT : searched.equipment);
  /** @type {ReturnType<typeof muscleLoad>} */
  let load = muscleLoad(existing ? [id] : [], ctx.byId);
  let unmounted = false;

  const name = h("input", {
    class: "search",
    type: "text",
    value: existing?.name ?? searched.query,
    maxlength: MAX_NAME_CHARS,
    autocomplete: "off",
    autocapitalize: "words",
  });
  const error = h("p", { class: "notice notice-error", role: "alert", hidden: true });
  const confirm = createConfirm();
  // For a thumb. The same choices are the buttons under it, which are big enough for the small
  // muscles and work with a keyboard and a screen reader.
  const map = h("div", {
    class: "bodymap-pick",
    "aria-hidden": "true",
    onclick: (/** @type {Event} */ e) => {
      const muscle = /** @type {Element} */ (e.target).closest("[data-region]");
      if (muscle) tap(/** @type {Region} */ (muscle.getAttribute("data-region")));
    },
  });
  renderBodyMap(map);
  const words = h("p", { class: "dim", role: "status" });

  /** @param {string} id @param {string} label @param {() => void} onclick */
  const chip = (id, label, onclick) =>
    h("button", { class: "chip", type: "button", dataset: { id }, onclick }, label);
  const groups = EQUIPMENT.map((group) =>
    chip(group.id, group.label, () => {
      equipment = group.id;
      paint();
    }),
  );
  const muscles = REGIONS.map((region) => chip(region.id, region.label, () => tap(region.id)));

  /** @param {Region} region */
  function tap(region) {
    load = cycleRegion(load, region);
    paint();
  }

  function paint() {
    for (const el of groups) {
      el.setAttribute("aria-pressed", String(el.dataset.id === equipment));
    }
    for (const el of muscles) {
      const level = load.get(/** @type {Region} */ (el.dataset.id));
      el.setAttribute("aria-pressed", level ? PRESSED[level] : "false");
    }
    updateBodyMap(map, load);
    words.textContent = describeLoad(load, "Main");
  }

  /** @param {string} message */
  function showError(message) {
    error.textContent = message;
    error.hidden = false;
    error.scrollIntoView({ block: "nearest" });
  }

  /** Back to the picker, leaving no form behind for the phone's Back button to reopen. */
  const leave = () => location.replace(`#${slot.pickerPath}`);

  function onSave() {
    const built = buildExercise({ id, name: name.value, equipment, load });
    if (!built.ok) return showError(built.message);
    if (!ctx.customExercises.save(built.exercise).ok) {
      return showError(
        "Couldn't save on this phone. Its storage is full or blocked. Free some space, then tap Save again.",
      );
    }
    if (isNew || searched.query) ctx.search = { query: built.exercise.name, equipment: "all" };
    leave();
  }

  const save = btn("btn-primary btn-big", "Save", onSave);
  const del = btn("btn-quiet", "Delete exercise", () =>
    confirm.ask({
      question: "Delete this exercise? Workouts that use it keep their sets, without its name.",
      yes: "Delete exercise",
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
    const res = await ctx.customExercises.remove(id);
    if (unmounted) return;
    if (res.ok) {
      ctx.search = null;
      return leave();
    }
    save.disabled = false;
    del.disabled = false;
    del.textContent = "Delete exercise";
    showError(deleteErrorText(res.error));
  }

  root.replaceChildren(
    header,
    h("label", null, h("span", { class: "dim" }, "Name"), name),
    h("h2", null, "Equipment"),
    h("div", { class: "chips", role: "group", "aria-label": "Equipment" }, groups),
    h("h2", null, "Muscles"),
    h(
      "p",
      { class: "dim" },
      "Tap once for a main muscle, twice for one that also works, again to clear.",
    ),
    map,
    h("div", { class: "chips", role: "group", "aria-label": "Muscles" }, muscles),
    words,
    error,
    save,
    ...(isNew ? [] : [del]),
    confirm.el,
  );
  paint();
  return () => {
    unmounted = true;
  };
}
