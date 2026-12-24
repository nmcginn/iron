// What the two Progress screens share: a heading and a way back, loading the year of points,
// saying why that failed, and saying what isn't in it yet.

import { lastYear } from "../core/progress.js";
import { h } from "./dom.js";
import { loadFailed } from "./history-row.js";
import { pendingBanner } from "./pending.js";

/** @typedef {import("../core/progress.js").ProgressPoint} ProgressPoint */

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {{
 *   title: () => string,
 *   back: {label: string, path: string},
 *   content: (points: ProgressPoint[], area: {width: number, reload: () => void}) => Node[],
 *   prepare?: (points: ProgressPoint[]) => Promise<unknown>,
 *   onFirstDraw?: () => void,
 * }} screen `content` is drawn again whenever its numbers or an exercise's name may have changed.
 *   `prepare` gets whatever else it needs, before new points are shown.
 * @returns {() => void} unmount
 */
export function mountProgressPage(root, ctx, { title, back, content, prepare, onFirstDraw }) {
  const banner = pendingBanner(ctx);
  const heading = h("h1", null);
  const uncounted = h("p", { class: "dim" }, "What isn't saved yet isn't counted here.");
  const body = h("div", null);
  let loads = 0;
  let unmounted = false;
  let points = /** @type {ProgressPoint[] | null} */ (null);
  let error = /** @type {import("../io/api.js").ApiError | null} */ (null);

  function draw() {
    heading.textContent = title();
    uncounted.hidden = ctx.store.loadPending().length === 0;
    if (error) body.replaceChildren(loadFailed(error, reload));
    else if (!points) body.replaceChildren(h("p", { class: "dim", role: "status" }, "Loading…"));
    else body.replaceChildren(...content(points, { width: body.clientWidth, reload }));
  }

  /** What is on screen stays until the new numbers are here. */
  async function load() {
    const mine = ++loads;
    error = null;
    if (!points) draw();
    const res = await ctx.progress.load();
    const loaded = res.ok ? lastYear(res.value, { now: ctx.now() }) : null;
    if (loaded && prepare) await prepare(loaded);
    if (unmounted || mine !== loads) return; // left, or a later load has newer numbers
    const first = !points && loaded;
    points = loaded;
    error = res.ok ? null : res.error;
    draw();
    if (first) onFirstDraw?.();
  }
  const reload = () => void load();

  root.replaceChildren(
    h(
      "header",
      { class: "bar" },
      heading,
      h("a", { class: "btn btn-secondary", href: `#${back.path}` }, back.label),
    ),
    banner.el,
    uncounted,
    body,
  );
  reload();
  const offSaved = ctx.sync.onSaved(reload);
  const offExercises = ctx.customExercises.subscribe(draw);
  return () => {
    unmounted = true;
    offSaved();
    offExercises();
    banner.destroy();
  };
}
