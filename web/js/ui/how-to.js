// The How to button and the panel of steps it opens in place, for the picker and the workout
// screen. Opening one only ever changes its own panel, so it can't disturb a number being typed.

import { isCustomId } from "../core/custom-exercises.js";
import { loadInstructions } from "../io/catalog.js";
import { btn, h } from "./dom.js";

/** @typedef {{button: HTMLButtonElement, panel: HTMLElement}} HowTo placed by the screen */

/** @param {import("../io/catalog.js").Exercise} exercise @param {(open: boolean) => void} onToggle */
function createHowTo({ id, name }, onToggle) {
  const panel = h("div", { class: "how-to", "aria-live": "polite", hidden: true });
  const button = btn("btn-quiet result-side", "How to", () => {
    panel.hidden = !panel.hidden;
    button.setAttribute("aria-expanded", String(!panel.hidden));
    onToggle(!panel.hidden);
    if (!panel.hidden) void load();
  });
  button.setAttribute("aria-label", `How to do ${name}`);
  button.setAttribute("aria-expanded", "false");

  async function load() {
    // Once the file is here this is replaced before the browser paints.
    panel.replaceChildren(h("p", { class: "dim" }, "Loading steps…"));
    const result = await loadInstructions();
    if (!result.ok) {
      const again = btn("btn-secondary", "Try again", () => {
        // This button is about to go, and with it a keyboard's or screen reader's place.
        button.focus({ preventScroll: true });
        void load();
      });
      panel.replaceChildren(h("p", null, result.message), again);
      return;
    }
    const steps = result.value[id] ?? [];
    panel.replaceChildren(
      steps.length > 0
        ? h("ol", null, ...steps.map((step) => h("li", null, step)))
        : // A test keeps this from shipping. It takes files from two different deploys to get here.
          h("p", { class: "dim" }, "There are no steps for this exercise."),
    );
  }

  return { button, panel };
}

/**
 * One screen's How to buttons.
 * @returns {(exercise: import("../io/catalog.js").Exercise, place?: string) => HowTo | null}
 *   null for an exercise someone made, which has no steps. `place` tells apart two copies of
 *   the same exercise on one screen.
 */
export function createHowTos() {
  // The open ones are handed out again when the screen redraws, so a redraw never closes a panel
  // and a load that was under way finishes in the panel being looked at.
  /** @type {Map<string, HowTo>} */
  const open = new Map();
  return (exercise, place = "") => {
    if (isCustomId(exercise.id)) return null;
    const key = `${place}:${exercise.id}`;
    const existing = open.get(key);
    if (existing) return existing;
    const howTo = createHowTo(exercise, (isOpen) => {
      if (isOpen) open.set(key, howTo);
      else open.delete(key);
    });
    return howTo;
  };
}
