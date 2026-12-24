// The end-of-workout summary (PLAN § Summary screen fun), for the person who logged it. This file
// picks which state to show; ui/summary-body.js draws the summary itself.
//
// States: saving (in the queue), saved offline, failed (the banner explains), then the full
// view once the server's Summary is known. That is from this session's save, from the
// sessionStorage cache, or, after a reload with no cache, from GET /api/workouts/{id}.

import { summaryViewModel } from "../core/summary-view.js";
import { btn, h } from "./dom.js";
import { pendingBanner } from "./pending.js";
import { newRoutine } from "./routine-form.js";
import { createSharePanel } from "./share-panel.js";
import { createSummaryBody } from "./summary-body.js";

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {string} id the workout id from the route
 * @returns {() => void} unmount
 */
export function mountSummary(root, ctx, id) {
  const banner = pendingBanner(ctx);
  const body = h("div", { class: "summary" });
  const { unit } = ctx.store.loadPrefs();
  const summaryBody = createSummaryBody(ctx, unit);
  // Always starts from Share, even if the link is already on: turning it on again is harmless, and
  // the summary usually comes from the save, which doesn't say (PLAN § API).
  const sharePanel = createSharePanel({ api: ctx.api, id });
  let unmounted = false;
  let view = ctx.store.loadSummaryView(id);
  let lookup = /** @type {"idle" | "running" | "failed"} */ ("idle");
  let adoptedFrom = /** @type {unknown} */ (null);
  let fetched = /** @type {unknown} */ (null);

  /** @param {any} summary the server's Summary */
  function adopt(summary) {
    view = summaryViewModel(summary, ctx.byId, { unit });
    ctx.store.saveSummaryView(id, view);
  }

  function render() {
    if (unmounted) return;
    const item = ctx.store.loadPending().find((i) => i.id === id);
    const summary = ctx.sync.summaryFor(id);
    // A workout still in the queue has no server numbers yet, whatever an older cache says.
    if (summary && !item && summary !== adoptedFrom) {
      adoptedFrom = summary;
      adopt(summary);
    }
    if (!item && !view && lookup === "idle") {
      // Reloaded after the save, with nothing cached: ask the server.
      lookup = "running";
      void ctx.api.getWorkout(id).then((res) => {
        if (res.ok) {
          fetched = res.value.summary;
          adopt(fetched);
        } else lookup = "failed";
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
        h("h2", { "aria-live": "polite" }, offline ? "Saved offline." : "Saving…"),
        h(
          "p",
          { class: "dim" },
          offline
            ? "Stats will appear when you're back online."
            : "Your workout is safe on this phone.",
        ),
      ];
    } else if (!view) {
      const failed = lookup === "failed";
      content = [
        h("h2", { "aria-live": "polite" }, failed ? "Couldn't load this workout." : "Loading…"),
        h("p", { class: "dim" }, failed ? "Check your connection and reload." : ""),
      ];
    } else {
      summaryBody.update(view);
      content = [h("p", { class: "saved" }, "Saved ✓"), summaryBody.el, sharePanel.el];
    }
    // From whichever copy there is, so it works before the save goes through too.
    const exercises =
      item?.workout.exercises ?? view?.exerciseIds.map((exercise_id) => ({ exercise_id }));
    if (exercises) {
      content.push(
        btn("btn-secondary btn-block", "Save as routine", () =>
          newRoutine(ctx, { exercises }, `/summary/${id}`),
        ),
      );
    }
    body.replaceChildren(
      ...content,
      h("a", { class: "btn btn-primary btn-big", href: "#/" }, "Done"),
    );
  }

  root.replaceChildren(h("h1", null, "Summary"), banner.el, body);
  render();
  const unsubscribe = ctx.sync.subscribe(render);
  const offExercises = ctx.customExercises.subscribe(() => {
    // The view holds names, so one drawn before the exercises arrived has to be made again.
    const summary = adoptedFrom ?? fetched;
    if (summary) adopt(summary);
    render();
  });
  return () => {
    unmounted = true;
    summaryBody.destroy();
    unsubscribe();
    offExercises();
    banner.destroy();
  };
}
