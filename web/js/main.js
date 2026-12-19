// Boot and the hash router (PLAN § Screens). What the screens share lives in `ctx`.

import { mustSignIn } from "./core/tokens.js";
import { api } from "./io/api.js";
import { auth } from "./io/auth.js";
import { loadCatalog } from "./io/catalog.js";
import { createStore, store } from "./io/store.js";
import { createSync } from "./io/sync.js";
import { btn, h } from "./ui/dom.js";
import { mountHome } from "./ui/home.js";
import { mountLogin } from "./ui/login.js";
import { mountPicker } from "./ui/picker.js";
import { mountSummary } from "./ui/summary.js";
import { mountWorkout } from "./ui/workout.js";

/**
 * @typedef {{
 *   store: ReturnType<typeof createStore>,
 *   api: typeof api,
 *   sync: ReturnType<typeof createSync>,
 *   auth: typeof auth,
 *   authMessage: string | null,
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
  // Before anything else: a sign-in callback's code is single-use and must leave the address bar.
  const signedIn = await auth.handleCallback();
  const loaded = await loadCatalog();
  if (!loaded.ok) return showFailure(loaded.message);

  const sync = createSync({ store, api });
  /** @type {Ctx} */
  const ctx = {
    store,
    api,
    sync,
    auth,
    authMessage: signedIn && !signedIn.ok ? signedIn.message : null,
    catalog: loaded.catalog,
    byId: loaded.byId,
    now: () => Date.now(),
    randomBytes16: () => crypto.getRandomValues(new Uint8Array(16)),
    navigate: (path) => {
      location.hash = `#${path}`;
    },
    scrollTo: null,
  };

  /** @param {string} path */
  const needsLogin = (path) =>
    mustSignIn({
      mode: auth.mode,
      signedIn: auth.isSignedIn(),
      hasActiveWorkout: ctx.store.loadActive() !== null,
      path,
    });
  const currentPath = () => location.hash.replace(/^#/, "") || "/";

  /** @type {() => void} */
  let unmount = () => {};
  function route() {
    unmount();
    unmount = () => {};
    const keepScroll = ctx.scrollTo !== null;
    const path = location.hash.replace(/^#/, "") || "/";
    if (needsLogin(path)) {
      location.replace("#/login"); // hashchange runs route() again
      return;
    }
    const summary = /^\/summary\/([^/]+)$/.exec(path);
    try {
      if (path === "/login") unmount = mountLogin(root, ctx);
      else if (path === "/workout") unmount = mountWorkout(root, ctx);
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
  // A 401 that a refresh couldn't fix drops the tokens (io/api.js); go to sign-in unless a
  // workout is in progress. The pending queue stays where it is.
  sync.subscribe(() => {
    if (sync.status().signIn && needsLogin(currentPath())) route();
  });
  // Retry on app start and whenever the network comes back (PLAN § local-first).
  window.addEventListener("online", () => void sync.drain());
  route();
  void sync.drain();
  void sync.refreshStats();
}

void boot();
