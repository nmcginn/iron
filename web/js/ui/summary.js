// Placeholder summary (M5): "Saved ✓" and the volume. The full summary arrives in M7.

import { formatVolume } from "../core/format.js";
import { h } from "./dom.js";
import { pendingBanner } from "./pending.js";

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {string} id the workout id from the route
 * @returns {() => void} unmount
 */
export function mountSummary(root, ctx, id) {
  const banner = pendingBanner(ctx);
  const body = h("div", { class: "summary", "aria-live": "polite" });
  let unmounted = false;
  /** @type {number | null} */
  let volume = null;
  let lookup = /** @type {"idle" | "running" | "failed"} */ ("idle");

  function render() {
    if (unmounted) return;
    const item = ctx.store.loadPending().find((i) => i.id === id);
    const summary = ctx.sync.summaryFor(id);
    if (summary) volume = summary.volume_lb;
    if (!item && volume === null && lookup === "idle") {
      // Reloaded after the save: ask the server.
      lookup = "running";
      void ctx.api.getWorkout(id).then((res) => {
        if (res.ok) volume = res.value.summary.volume_lb;
        else lookup = "failed";
        render();
      });
    }
    /** @type {Node[]} */
    let content = [];
    if (item?.failed) {
      // The banner explains it.
    } else if (item) {
      const offline = ctx.sync.status().offline || !navigator.onLine;
      content = [
        h("h2", null, offline ? "Saved offline." : "Saving…"),
        h(
          "p",
          { class: "dim" },
          offline
            ? "Stats will appear when you're back online."
            : "Your workout is safe on this phone.",
        ),
      ];
    } else if (volume === null) {
      const failed = lookup === "failed";
      content = [
        h("h2", null, failed ? "Couldn't load this workout." : "Loading…"),
        h("p", { class: "dim" }, failed ? "Check your connection and reload." : ""),
      ];
    } else {
      content = [
        h("h2", { class: "saved" }, "Saved ✓"),
        h("p", { class: "volume" }, formatVolume(volume)),
        h("p", { class: "dim" }, "total volume"),
      ];
    }
    body.replaceChildren(
      ...content,
      h("a", { class: "btn btn-primary btn-big", href: "#/" }, "Done"),
    );
  }

  root.replaceChildren(h("h1", null, "Summary"), banner.el, body);
  render();
  const unsubscribe = ctx.sync.subscribe(render);
  return () => {
    unmounted = true;
    unsubscribe();
    banner.destroy();
  };
}
