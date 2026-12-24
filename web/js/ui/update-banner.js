// "Update available." It sits after the screen and sticks to the bottom edge, so when it appears
// nothing already under a thumb moves.

import { mayOfferUpdate } from "../core/updates.js";
import { btn, h } from "./dom.js";

/**
 * @param {{
 *   updates: ReturnType<typeof import("../io/updates.js").createUpdates>,
 *   hasActiveWorkout: () => boolean,
 *   path: () => string,
 * }} deps
 * @returns {{el: HTMLElement, render: () => void}} call `render` when the screen changes
 */
export function createUpdateBanner({ updates, hasActiveWorkout, path }) {
  const reload = btn("btn-secondary", "Reload", () => {
    render(); // a workout may have been started in another tab since this was drawn
    if (el.hidden) return;
    reload.disabled = true;
    updates.apply();
  });
  const el = h(
    "div",
    { class: "notice update", role: "status", hidden: true },
    h("span", null, "Update available."),
    reload,
  );

  function render() {
    el.hidden = !mayOfferUpdate({
      updateReady: updates.isReady(),
      hasActiveWorkout: hasActiveWorkout(),
      path: path(),
    });
  }
  return { el, render };
}
