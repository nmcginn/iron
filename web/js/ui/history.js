// #/history: every past workout, newest first, loading older pages as you scroll.

import { MAX_PAGE_SIZE, PAGE_SIZE } from "../core/history-view.js";
import { btn, h } from "./dom.js";
import { historyRow, loadFailed } from "./history-row.js";
import { pendingBanner } from "./pending.js";

/** @typedef {import("../core/history-view.js").WorkoutListItem} WorkoutListItem */

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @returns {() => void} unmount
 */
export function mountHistory(root, ctx) {
  const banner = pendingBanner(ctx);
  const list = h("div", { class: "history" });
  const footer = h("div", { class: "history-footer" });
  /** @type {WorkoutListItem[]} */
  let items = [];
  const { unit } = ctx.store.loadPrefs();
  let cursor = /** @type {string | null} */ (null);
  let unmounted = false;
  let loading = false;
  let stale = false; // a save landed during a load, so what is arriving may be old

  // Coming back from a workout puts you where you were, not at the top (Home forgets the place).
  let place = ctx.historyPlace;

  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore();
    },
    { rootMargin: "300px" },
  );

  function draw() {
    const waiting = new Set(ctx.store.loadPending().map((i) => i.id));
    list.replaceChildren(...items.map((item) => historyRow(item, waiting.has(item.id), unit)));
    observer.disconnect();
    if (cursor !== null) {
      // The button is the way in for a keyboard; scrolling near it does the same.
      const more = btn("btn-secondary btn-block", "Load older workouts", () => void loadMore());
      footer.replaceChildren(more);
      observer.observe(more);
    } else if (items.length === 0) {
      footer.replaceChildren(
        h("p", { class: "dim" }, "No workouts yet. Finish one and it will show up here."),
      );
    } else {
      footer.replaceChildren();
    }
  }

  /**
   * @param {() => Promise<import("../io/api.js").ApiError | null>} work fills `items` and `cursor`
   * @param {() => void} retry
   */
  async function run(work, retry) {
    if (loading) return;
    loading = true;
    observer.disconnect();
    footer.replaceChildren(h("p", { class: "dim", role: "status" }, "Loading…"));
    const error = await work();
    loading = false;
    if (unmounted) return;
    draw();
    if (error) {
      observer.disconnect();
      footer.replaceChildren(loadFailed(error, retry));
    }
    if (stale) {
      stale = false;
      void reload();
    }
  }

  const loadMore = () =>
    run(async () => {
      const res = await ctx.api.listWorkouts({ limit: PAGE_SIZE, cursor });
      if (!res.ok) return res.error;
      items = [...items, ...res.value.items];
      cursor = res.value.next_cursor;
      return null;
    }, loadMore);

  /** Fetches again everything already on screen (or, coming back, everything that was). */
  function reload() {
    if (loading) {
      stale = true;
      return Promise.resolve();
    }
    const wanted = Math.max(PAGE_SIZE, items.length, place?.count ?? 0);
    return run(async () => {
      /** @type {WorkoutListItem[]} */
      const fresh = [];
      let next = /** @type {string | null} */ (null);
      do {
        const limit = Math.min(MAX_PAGE_SIZE, wanted - fresh.length);
        const res = await ctx.api.listWorkouts({ limit, cursor: next });
        if (!res.ok) return res.error;
        fresh.push(...res.value.items);
        next = res.value.next_cursor;
      } while (next !== null && fresh.length < wanted);
      items = fresh;
      cursor = next;
      return null;
    }, reload);
  }

  root.replaceChildren(
    h(
      "header",
      { class: "bar" },
      h("h1", null, "History"),
      h("a", { class: "btn btn-secondary", href: "#/" }, "Home"),
    ),
    banner.el,
    list,
    footer,
  );
  void reload().then(() => {
    if (!unmounted && place) window.scrollTo(0, place.scrollY);
    place = null;
  });
  const unsubscribe = ctx.sync.onSaved(() => void reload());

  return () => {
    ctx.historyPlace = { count: items.length, scrollY: window.scrollY };
    unmounted = true;
    observer.disconnect();
    unsubscribe();
    banner.destroy();
  };
}
