// Exercise picker. Search is core's `searchExercises`; this file draws what it returns, one
// page at a time, because building 1,000 buttons per keystroke is slower than the search.

import { EQUIPMENT } from "../core/custom-exercises.js";
import { REGIONS } from "../core/regions.js";
import { muscleLoad } from "../core/muscles.js";
import { NEW_EXERCISE } from "../core/routes.js";
import { searchExercises } from "../core/search.js";
import { addExercise } from "../core/workout.js";
import { createBodyMapPanel } from "./bodymap.js";
import { btn, h } from "./dom.js";
import { createHowTos } from "./how-to.js";

const DEBOUNCE_MS = 50;
const PAGE = 60;
const CHIPS = [{ id: "all", label: "All" }, ...EQUIPMENT];
const REGION_LABEL = new Map(REGIONS.map((r) => [r.id, r.label]));

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {import("./slot.js").Slot} slot
 * @returns {() => void} unmount
 */
export function mountPicker(root, ctx, slot) {
  const active = slot.load();
  if (!active) {
    ctx.navigate(slot.exitPath);
    return () => {};
  }
  const initial = active;
  const stats = ctx.store.loadStats();
  // Coming back from the exercise form, carry on with the same search.
  let { query, equipment } = ctx.search ?? { query: "", equipment: "all" };
  ctx.search = null;
  let shown = PAGE;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let debounce;

  const message = h("p", { class: "notice notice-error", role: "alert", hidden: true });
  /** @param {string} text */
  const warn = (text) => {
    message.textContent = text;
    message.hidden = false;
  };
  const list = h("div", { class: "results" });
  const map = createBodyMapPanel();
  const howTo = createHowTos();
  const loadOfWorkout = () =>
    muscleLoad(
      initial.exercises.map((e) => e.exercise_id),
      ctx.byId,
    );
  let inWorkoutLoad = loadOfWorkout();
  const search = h("input", {
    class: "search",
    value: query,
    type: "search",
    placeholder: "Search exercises",
    "aria-label": "Search exercises",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
    oninput: () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        query = search.value;
        shown = PAGE;
        draw();
      }, DEBOUNCE_MS);
    },
  });
  const chipBar = h("div", { class: "chips", role: "group", "aria-label": "Equipment" });
  for (const { id, label } of CHIPS) {
    chipBar.append(
      h(
        "button",
        {
          class: "chip",
          type: "button",
          "aria-pressed": String(id === equipment),
          dataset: { equipment: id },
          onclick: () => {
            equipment = id;
            shown = PAGE;
            for (const chip of chipBar.children) {
              chip.setAttribute(
                "aria-pressed",
                String(/** @type {HTMLElement} */ (chip).dataset.equipment === equipment),
              );
            }
            draw();
          },
        },
        label,
      ),
    );
  }

  /** @param {string} id */
  function pick(id) {
    const w = slot.load();
    if (!w) return ctx.navigate(slot.exitPath);
    const next = addExercise(w, id, ctx.store.loadStats());
    if (next === w && !w.exercises.some((e) => e.exercise_id === id)) {
      return warn("A workout can have up to 30 exercises. Finish this one, then start another.");
    }
    if (next !== w) {
      const saved = slot.save(next);
      if (!saved.ok) {
        return warn(saved.error.message);
      }
    }
    ctx.scrollTo = id;
    ctx.navigate(slot.path);
  }

  /** @param {import("../io/catalog.js").Exercise} e */
  function preview(e) {
    map.update(inWorkoutLoad, muscleLoad([e.id], ctx.byId));
  }
  function clearPreview() {
    map.update(inWorkoutLoad);
  }

  /** @param {string} exerciseId one of theirs, or NEW_EXERCISE */
  function openForm(exerciseId) {
    ctx.search = { query: search.value.trim(), equipment };
    ctx.navigate(`${slot.pickerPath}/${encodeURIComponent(exerciseId)}`);
  }

  /**
   * @param {import("../io/catalog.js").Exercise} e
   * @param {boolean} inWorkout
   * @param {string} [section] an exercise can be under Recent and in the list below it
   */
  function result(e, inWorkout, section) {
    const regions = e.primary.map((r) => REGION_LABEL.get(r) ?? r).join(", ");
    const pickIt = h(
      "button",
      {
        class: "result",
        type: "button",
        dataset: { id: e.id },
        onclick: () => pick(e.id),
        // Hover or keyboard focus previews what this exercise adds; a tap just picks it.
        onpointerenter: () => preview(e),
        onfocus: () => preview(e),
        onpointerleave: clearPreview,
        onblur: clearPreview,
      },
      h("span", { class: "result-name" }, e.name),
      h("span", { class: "dim" }, `${e.equipment} · ${regions}`),
      ...(inWorkout ? [h("span", { class: "tag" }, "In workout")] : []),
    );
    const steps = howTo(e, section);
    if (steps) return h("div", { class: "result-row" }, pickIt, steps.button, steps.panel);
    const edit = btn("btn-quiet result-side", "Edit", () => openForm(e.id));
    edit.setAttribute("aria-label", `Edit ${e.name}`);
    return h("div", { class: "result-row" }, pickIt, edit);
  }

  function draw() {
    // A redraw removes the result under the pointer without a pointerleave.
    clearPreview();
    const inWorkout = new Set((slot.load() ?? initial).exercises.map((e) => e.exercise_id));
    const { recent, results } = searchExercises(ctx.catalog, query, { equipment, stats });
    list.replaceChildren();
    if (recent.length > 0) {
      list.append(
        h("h2", null, "Recent"),
        ...recent.map((r) => result(r, inWorkout.has(r.id), "recent")),
      );
    }
    const heading = query.trim()
      ? `${results.length} result${results.length === 1 ? "" : "s"}`
      : "All exercises";
    list.append(h("h2", null, heading));
    if (results.length === 0) {
      list.append(
        h(
          "p",
          { class: "dim" },
          "Nothing matches. Try fewer letters, pick All equipment, or make your own.",
        ),
      );
    }
    for (const r of results.slice(0, shown)) {
      list.append(result(r, inWorkout.has(r.id)));
    }
    if (results.length > shown) {
      list.append(
        btn(
          "btn-secondary btn-block",
          `Show ${Math.min(PAGE, results.length - shown)} more`,
          () => {
            shown += PAGE;
            draw();
          },
        ),
      );
    }
    list.append(btn("btn-secondary btn-block", "New exercise", () => openForm(NEW_EXERCISE)));
  }

  root.replaceChildren(
    h(
      "header",
      { class: "bar" },
      h("h1", null, "Add exercise"),
      h("a", { class: "btn btn-secondary", href: `#${slot.path}` }, "Back"),
    ),
    map.el,
    search,
    chipBar,
    message,
    list,
  );
  draw();
  const offExercises = ctx.customExercises.subscribe(() => {
    inWorkoutLoad = loadOfWorkout();
    draw();
  });
  return () => {
    clearTimeout(debounce);
    offExercises();
  };
}
