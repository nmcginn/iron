// #/share/<id>: one shared workout, for anyone with the link. The visitor may have no account and
// may have never heard of Tetsu, so this screen only reads: it sends no token, stores nothing, and
// leaves whatever is on their phone alone (PLAN § Sharing).

import { customExercisesFrom, mergeCatalog } from "../core/custom-exercises.js";
import { formatDay } from "../core/format.js";
import { DEAD_LINK, isWorkoutId, sharedErrorView } from "../core/share.js";
import { summaryViewModel } from "../core/summary-view.js";
import { btn, h } from "./dom.js";
import { createSummaryBody } from "./summary-body.js";

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {string} id the workout id from the link
 * @returns {() => void} unmount
 */
export function mountShare(root, ctx, id) {
  const title = h("h1", null, "Shared workout");
  const body = h("div", { class: "summary" });
  let summaryBody = /** @type {ReturnType<typeof createSummaryBody> | null} */ (null);
  let unmounted = false;

  /** @param {string} message @param {boolean} canRetry */
  function showProblem(message, canRetry) {
    body.replaceChildren(
      h("p", { class: "notice", role: "alert" }, message),
      ...(canRetry ? [btn("btn-secondary btn-block", "Try again", () => void load())] : []),
    );
  }

  async function load() {
    if (!isWorkoutId(id)) return showProblem(DEAD_LINK, false);
    body.replaceChildren(h("p", { class: "dim", role: "status" }, "Loading…"));
    const res = await ctx.api.getShared(id);
    if (unmounted) return;
    if (!res.ok) {
      const { message, canRetry } = sharedErrorView(res.error);
      return showProblem(message, canRetry);
    }
    title.textContent = formatDay(res.value.started_at);
    // The owner's own exercises come with the workout, and are known on this screen only.
    const exercises = mergeCatalog(ctx.catalog, customExercisesFrom(res.value.custom_exercises));
    const { unit } = ctx.store.loadPrefs(); // the visitor's own, if they use Tetsu
    summaryBody = createSummaryBody(exercises, unit);
    summaryBody.update(
      summaryViewModel(res.value.summary, exercises.byId, { unit, voice: "visitor" }),
    );
    body.replaceChildren(summaryBody.el);
  }

  root.replaceChildren(
    title,
    body,
    // Nothing for someone signed out: sign-in is invite-only, so offering it would be a dead end.
    ...(ctx.auth.hasAccess()
      ? [h("a", { class: "btn btn-primary btn-big", href: "#/" }, "Done")]
      : []),
  );
  void load();
  return () => {
    unmounted = true;
    summaryBody?.destroy();
  };
}
