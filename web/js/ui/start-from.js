// Starting a workout from a list of exercises: Repeat on a past workout, and a routine on Home.
// Both pre-fill from the last session, and both ask before replacing a workout in progress.

import { uuidv7 } from "../core/uuid7.js";
import { repeatFrom } from "../core/workout.js";

/**
 * @param {import("../main.js").Ctx} ctx
 * @param {{exercises: {exercise_id: string}[]}} source a past workout, or a routine as one
 * @param {{
 *   confirm: ReturnType<typeof import("./confirm.js").createConfirm>,
 *   showError: (message: string) => void,
 *   hasLeft: () => boolean,
 * }} screen where to ask, and `hasLeft`: has the person gone to another screen since?
 */
export function startFrom(ctx, source, { confirm, showError, hasLeft }) {
  /** @param {boolean} mayReplace */
  async function start(mayReplace) {
    if (ctx.store.loadActive() && !mayReplace) return ask();
    if (!ctx.store.loadStats()) {
      // A phone that has never loaded stats would pre-fill every row with 0 lb.
      await ctx.sync.refreshStats();
      if (hasLeft()) return;
      // Another tab may have started one while this waited.
      if (ctx.store.loadActive() && !mayReplace) return ask();
    }
    const now = ctx.now();
    const id = uuidv7(now, ctx.randomBytes16());
    const saved = ctx.store.saveActive(repeatFrom(source, { id, now }, ctx.store.loadStats()));
    if (!saved.ok) return showError(saved.error.message);
    ctx.navigate("/workout");
  }

  function ask() {
    confirm.ask({
      question:
        "Replace your in-progress workout? Every set you've logged in it will be deleted from this phone.",
      yes: "Replace it",
      no: "Cancel",
      onYes: () => void start(true),
    });
  }

  void start(false);
}
