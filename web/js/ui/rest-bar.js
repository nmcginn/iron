// The rest countdown at the bottom of the workout screen. It draws and stores itself and never
// touches the rows, so a tick can't disturb a tap or a half-typed number.

import { formatClock } from "../core/format.js";
import { extendRest, justEnded, restView, startRest } from "../core/rest.js";
import { btn, h } from "./dom.js";

/** @typedef {import("../core/rest.js").Rest} Rest */

const EXTEND_S = 30;
const BUZZ_MS = 300;
// Several times a second, so zero comes on time however the ticks line up with the rest.
const TICK_MS = 250;

/**
 * @param {import("../main.js").Ctx} ctx
 * @param {string} workoutId
 * @returns {{el: HTMLElement, start: () => void, clear: () => void, destroy: () => void}}
 *   `start` a full rest. `clear` ends it. `destroy` stops the ticking and leaves the rest stored
 */
export function createRestBar(ctx, workoutId) {
  const { rest_s: restS } = ctx.store.loadPrefs();
  let rest = restS > 0 ? ctx.store.loadRest() : null;
  /** @type {ReturnType<typeof restView>} */
  let shown = null;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let interval;

  // The words are there from the start so that an idle bar is as tall as a running one.
  const label = h("span", { class: "dim", role: "status" }, "Rest");
  const clock = h("span", { class: "rest-clock" }, formatClock(restS));
  const el = h(
    "section",
    { class: "notice rest", "aria-label": "Rest timer", hidden: restS === 0 },
    h("div", null, label, clock),
    h(
      "div",
      { class: "row" },
      btn("btn-secondary", `+${EXTEND_S} s`, () => {
        if (rest) set(extendRest(rest, EXTEND_S, ctx.now()));
      }),
      btn("btn-secondary", "Skip", () => set(null)),
    ),
  );

  /** @param {Rest | null} next */
  function set(next) {
    rest = next;
    // If this can't be stored the countdown still runs. Only a reload would lose it, which isn't
    // worth an error between sets.
    if (next) ctx.store.saveRest(next);
    else ctx.store.clearRest();
    run();
  }

  function run() {
    clearInterval(interval);
    if (rest) interval = setInterval(paint, TICK_MS);
    paint();
  }

  function paint() {
    const view = restView(rest, { workoutId, now: ctx.now() });
    // iPhones have no `vibrate`.
    if (justEnded(shown, view) && !document.hidden) navigator.vibrate?.(BUZZ_MS);
    shown = view;
    el.classList.toggle("is-idle", !view);
    if (!view) return clearInterval(interval);
    const over = view.state === "over";
    el.classList.toggle("is-over", over);
    write(label, over ? "Rest over" : "Rest");
    write(clock, over ? `${formatClock(view.seconds)} ago` : formatClock(view.seconds));
  }

  run();
  return {
    el,
    start: () => set(startRest({ workoutId, now: ctx.now(), restS })),
    clear: () => set(null),
    destroy: () => clearInterval(interval),
  };
}

/**
 * Only when it differs: a screen reader may read the label again on every write.
 * @param {HTMLElement} el @param {string} text
 */
function write(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
