// Boot and the hash router (PLAN § Screens). What the screens share lives in `ctx`.

import { api } from "./io/api.js";
import { loadCatalog } from "./io/catalog.js";
import { createSync } from "./io/sync.js";
import { createStore, store } from "./io/store.js";
import { btn, h } from "./ui/dom.js";
import { mountHome } from "./ui/home.js";
import { mountPicker } from "./ui/picker.js";
import { mountSummary } from "./ui/summary.js";
import { mountWorkout } from "./ui/workout.js";

/**
 * @typedef {{
 *   store: ReturnType<typeof createStore>,
 *   api: typeof api,
 *   sync: ReturnType<typeof createSync>,
 *   catalog: import("./io/catalog.js").Exercise[],
 *   byId: Map<string, import("./io/catalog.js").Exercise>,
 *   now: () => number,
 *   randomBytes16: () => Uint8Array,
 *   navigate: (path: string) => void,
 *   scrollTo: string | null,
 * }} Ctx
 */

const root = /** @type {HTMLElement} */ (document.getElementById("app"));

/** @param {string} message @param {string} [action] */
function showFailure(message, action = "Reload") {
  root.replaceChildren(
    h("h1", null, "鉄 Tetsu"),
    h("p", { class: "notice notice-error", role: "alert" }, message),
    btn("btn-primary", action, () => location.reload()),
  );
}

async function boot() {
  const loaded = await loadCatalog();
  if (!loaded.ok) return showFailure(loaded.message);

  const sync = createSync({ store, api });
  /** @type {Ctx} */
  const ctx = {
    store,
    api,
    sync,
    catalog: loaded.catalog,
    byId: loaded.byId,
    now: () => Date.now(),
    randomBytes16: () => crypto.getRandomValues(new Uint8Array(16)),
    navigate: (path) => {
      location.hash = `#${path}`;
    },
    scrollTo: null,
  };

  /** @type {() => void} */
  let unmount = () => {};
  function route() {
    unmount();
    unmount = () => {};
    const keepScroll = ctx.scrollTo !== null;
    const path = location.hash.replace(/^#/, "") || "/";
    const summary = /^\/summary\/([^/]+)$/.exec(path);
    try {
      if (path === "/workout") unmount = mountWorkout(root, ctx);
      else if (path === "/workout/add") unmount = mountPicker(root, ctx);
      else if (summary?.[1]) unmount = mountSummary(root, ctx, decodeURIComponent(summary[1]));
      else unmount = mountHome(root, ctx);
    } catch (err) {
      console.error(err);
      showFailure(
        "Something went wrong drawing this screen. Your workout is safe on this phone. Reload to carry on.",
      );
    }
    if (!keepScroll) window.scrollTo(0, 0);
    document.body.dataset.ready = "true";
  }

  window.addEventListener("hashchange", route);
  // Retry on app start and whenever the network comes back (PLAN § local-first).
  window.addEventListener("online", () => void sync.drain());
  route();
  void sync.drain();
  void sync.refreshStats();
}

void boot();
