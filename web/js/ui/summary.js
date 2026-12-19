// The end-of-workout summary (PLAN § Summary screen fun). The words come from core's
// summaryViewModel; this file only picks which state to show and draws it.
//
// States: saving (in the queue), saved offline, failed (the banner explains), then the full
// view once the server's Summary is known. That is from this session's save, from the
// sessionStorage cache, or, after a reload with no cache, from GET /api/workouts/{id}.

import { countUpValue, summaryViewModel } from "../core/summary-view.js";
import { formatVolume } from "../core/format.js";
import { h } from "./dom.js";
import { pendingBanner } from "./pending.js";

const COUNT_UP_MS = 900;

/** @returns {boolean} */
function prefersReducedMotion() {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** @param {string} title @param {Node[]} items @returns {HTMLElement} */
function section(title, items) {
  return h(
    "section",
    { class: "summary-section" },
    h("h2", null, title),
    h("ul", { class: "stat-list" }, items),
  );
}

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {string} id the workout id from the route
 * @returns {() => void} unmount
 */
export function mountSummary(root, ctx, id) {
  const banner = pendingBanner(ctx);
  const body = h("div", { class: "summary" });
  let unmounted = false;
  let view = ctx.store.loadSummaryView(id);
  let lookup = /** @type {"idle" | "running" | "failed"} */ ("idle");
  let counted = false;
  let adoptedFrom = /** @type {unknown} */ (null);
  let frame = /** @type {number | null} */ (null);

  /** @param {any} summary the server's Summary */
  function adopt(summary) {
    view = summaryViewModel(summary, ctx.byId);
    ctx.store.saveSummaryView(id, view);
  }

  /** Counts the volume up once per visit; every later redraw shows the final number. */
  function countUp(/** @type {HTMLElement} */ el, /** @type {number} */ volumeLb) {
    el.textContent = formatVolume(volumeLb);
    if (counted || prefersReducedMotion()) {
      counted = true;
      return;
    }
    counted = true;
    const start = performance.now();
    const tick = (/** @type {number} */ now) => {
      el.textContent = formatVolume(countUpValue(volumeLb, now - start, COUNT_UP_MS));
      frame = now - start < COUNT_UP_MS ? requestAnimationFrame(tick) : null;
    };
    el.textContent = formatVolume(0);
    frame = requestAnimationFrame(tick);
  }

  /** @param {import("../core/summary-view.js").SummaryView} v @returns {(Node | null)[]} */
  function fullView(v) {
    const volume = h("p", { class: "volume" });
    countUp(volume, v.volumeLb);
    return [
      h("p", { class: "saved" }, "Saved ✓"),
      h("h2", { class: v.isRecord ? "headline headline-record" : "headline" }, v.headline),
      volume,
      h("p", { class: "dim" }, "total volume"),
      h("p", { class: "comparison" }, v.comparison),
      h(
        "p",
        { class: "totals" },
        h("span", null, v.totals.duration),
        h("span", null, v.totals.sets),
        h("span", null, v.totals.reps),
      ),
      v.fun ? h("p", { class: "fun" }, `That's ${v.fun}.`) : null,
      v.records.length
        ? section(
            "Records",
            v.records.map((r) =>
              h("li", { class: "stat-row" }, h("strong", null, r.label), h("span", null, r.detail)),
            ),
          )
        : null,
      v.firsts.length
        ? section(
            "First time",
            v.firsts.map((name) => h("li", { class: "stat-row" }, h("strong", null, name))),
          )
        : null,
      section(
        "Exercises",
        v.perExercise.map((e) =>
          h(
            "li",
            { class: "stat-row" },
            h("strong", null, e.name),
            h("span", null, `Top set ${e.topSet}`),
            h("span", { class: "dim" }, e.volume),
          ),
        ),
      ),
    ];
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
        if (res.ok) adopt(res.value.summary);
        else lookup = "failed";
        render();
      });
    }
    /** @type {(Node | null)[]} */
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
      content = fullView(view);
    }
    body.replaceChildren(
      ...content.filter((n) => n !== null),
      h("a", { class: "btn btn-primary btn-big", href: "#/" }, "Done"),
    );
  }

  root.replaceChildren(h("h1", null, "Summary"), banner.el, body);
  render();
  const unsubscribe = ctx.sync.subscribe(render);
  return () => {
    unmounted = true;
    if (frame !== null) cancelAnimationFrame(frame);
    unsubscribe();
    banner.destroy();
  };
}
