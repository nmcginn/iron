// Boot and the hash router (PLAN § Screens). What the screens share lives in `ctx`.

import { mergeCatalog } from "./core/custom-exercises.js";
import { isEditScreen, NEW_EXERCISE, parseRoute } from "./core/routes.js";
import { SHARED_UNAVAILABLE } from "./core/share.js";
import { mustSignIn } from "./core/tokens.js";
import { maySaveOffline } from "./core/updates.js";
import { api } from "./io/api.js";
import { auth } from "./io/auth.js";
import { loadCatalog } from "./io/catalog.js";
import { createCustomExercises } from "./io/custom-exercises.js";
import { createProgress } from "./io/progress.js";
import { createRoutines } from "./io/routines.js";
import { createStore, KEYS, store } from "./io/store.js";
import { createSync } from "./io/sync.js";
import { createUpdates } from "./io/updates.js";
import { btn, h } from "./ui/dom.js";
import { mountExerciseForm } from "./ui/exercise-form.js";
import { mountHistory } from "./ui/history.js";
import { mountHistoryDetail } from "./ui/history-detail.js";
import { mountHome } from "./ui/home.js";
import { mountLogin } from "./ui/login.js";
import { mountPicker } from "./ui/picker.js";
import { mountProgress } from "./ui/progress.js";
import { mountProgressExercise } from "./ui/progress-exercise.js";
import { mountSettings } from "./ui/settings.js";
import { mountRoutineForm } from "./ui/routine-form.js";
import { mountShare } from "./ui/share.js";
import { activeSlot, editingSlot, routineSlot } from "./ui/slot.js";
import { mountSummary } from "./ui/summary.js";
import { createUpdateBanner } from "./ui/update-banner.js";
import { mountWorkout } from "./ui/workout.js";

/**
 * @typedef {{
 *   store: ReturnType<typeof createStore>,
 *   api: typeof api,
 *   sync: ReturnType<typeof createSync>,
 *   auth: typeof auth,
 *   authMessage: string | null,
 *   customExercises: ReturnType<typeof createCustomExercises>,
 *   progress: ReturnType<typeof createProgress>,
 *   routines: ReturnType<typeof createRoutines>,
 *   catalog: import("./io/catalog.js").Exercise[],
 *   byId: Map<string, import("./io/catalog.js").Exercise>,
 *   now: () => number,
 *   randomBytes16: () => Uint8Array,
 *   navigate: (path: string) => void,
 *   scrollTo: string | null,
 *   search: {query: string, equipment: string} | null,
 *   historyPlace: {count: number, scrollY: number} | null,
 *   progressPlace: {weeksBack: number, scrollY: number} | null,
 *   cameFrom: string,
 *   routineDraft: import("./ui/slot.js").RoutineDraft | null,
 * }} Ctx
 *   `catalog` and `byId` hold the built-in exercises and this person's own. They are replaced when
 *   those change, so read them from `ctx` each time. `search` is what the picker was looking for,
 *   for the exercise form to start from and to come back to. `cameFrom` is the path of the screen
 *   before this one, or "" for the first.
 */

const PHONE_FULL =
  "Couldn't sign you in. Someone else's workouts are on this phone and there's no room to keep them apart from yours. Free some space, then try again.";

const root = /** @type {HTMLElement} */ (document.getElementById("app"));
const currentPath = () => location.hash.replace(/^#/, "") || "/";
const onSharedPage = () => parseRoute(currentPath()).screen === "share";
const updates = createUpdates();
const updateBanner = createUpdateBanner({
  updates,
  hasActiveWorkout: () => store.loadActive() !== null,
  path: currentPath,
});
root.after(updateBanner.el);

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
  let signedIn = await auth.handleCallback();
  // And before anything on this phone is read or sent: it may be the last person's.
  const person = auth.person();
  if (person && !store.switchTo(person).ok) {
    auth.invalidate();
    signedIn = { ok: false, message: PHONE_FULL };
  }
  const loaded = await loadCatalog();
  if (!loaded.ok) {
    if (onSharedPage()) return showFailure(SHARED_UNAVAILABLE, "Try again");
    return showFailure(loaded.message);
  }

  const sync = createSync({ store, api });
  const customExercises = createCustomExercises({ store, api });
  const progress = createProgress({ api, auth });
  const routines = createRoutines({ store, api });
  /** @type {Ctx} */
  const ctx = {
    store,
    api,
    sync,
    auth,
    authMessage: signedIn && !signedIn.ok ? signedIn.message : null,
    customExercises,
    progress,
    routines,
    ...mergeCatalog(loaded.catalog, customExercises.all()),
    now: () => Date.now(),
    randomBytes16: () => crypto.getRandomValues(new Uint8Array(16)),
    navigate: (path) => {
      location.hash = `#${path}`;
    },
    scrollTo: null,
    search: null,
    historyPlace: null,
    progressPlace: null,
    cameFrom: "",
    routineDraft: null,
  };
  // First to subscribe, so by the time a screen hears of a change, `ctx` has it.
  sync.onSaved(progress.drop);
  customExercises.subscribe(() => {
    Object.assign(ctx, mergeCatalog(loaded.catalog, customExercises.all()));
  });

  /** @param {string} path */
  const needsLogin = (path) => {
    const to = parseRoute(path);
    // Someone part-way through an edit is no more to be bounced than someone mid-workout.
    const editing = isEditScreen(to) && ctx.store.loadEditing()?.id === to.id;
    return mustSignIn({
      mode: auth.mode,
      signedIn: auth.isSignedIn(),
      hasActiveWorkout: ctx.store.loadActive() !== null || editing,
      path,
    });
  };

  /** @param {import("./core/routes.js").Route} route @returns {() => void} unmount */
  function mount({ screen, id, exerciseId = NEW_EXERCISE }) {
    switch (screen) {
      case "login":
        return mountLogin(root, ctx);
      case "workout":
        return mountWorkout(root, ctx, activeSlot(ctx));
      case "picker":
        return mountPicker(root, ctx, activeSlot(ctx));
      case "exercise":
        return mountExerciseForm(root, ctx, activeSlot(ctx), exerciseId);
      case "summary":
        return mountSummary(root, ctx, id);
      case "history":
        return mountHistory(root, ctx);
      case "history-detail":
        return mountHistoryDetail(root, ctx, id);
      case "edit":
        return mountWorkout(root, ctx, editingSlot(ctx, id));
      case "edit-picker":
        return mountPicker(root, ctx, editingSlot(ctx, id));
      case "edit-exercise":
        return mountExerciseForm(root, ctx, editingSlot(ctx, id), exerciseId);
      case "settings":
        return mountSettings(root, ctx);
      case "progress":
        return mountProgress(root, ctx);
      case "progress-exercise":
        return mountProgressExercise(root, ctx, exerciseId);
      case "routine":
        return mountRoutineForm(root, ctx, id);
      case "routine-picker":
        return mountPicker(root, ctx, routineSlot(ctx, id));
      case "routine-exercise":
        return mountExerciseForm(root, ctx, routineSlot(ctx, id), exerciseId);
      case "share":
        return mountShare(root, ctx, id);
      default:
        return mountHome(root, ctx);
    }
  }

  // Retry on app start and whenever the network comes back (PLAN § local-first). For someone who
  // opened a shared link the app starts when they leave that page: looking at someone else's
  // workout must not change anything on this phone, or depend on this phone's session.
  let syncing = false;
  function startSync() {
    if (syncing) return;
    syncing = true;
    window.addEventListener("online", () => {
      void sync.drain();
      void customExercises.sync();
      void routines.sync();
    });
    void sync.drain();
    void customExercises.sync();
    void routines.sync();
    void sync.refreshStats();
  }

  /** @type {() => void} */
  let unmount = () => {};
  let shown = "";
  function route() {
    unmount();
    unmount = () => {};
    const keepScroll = ctx.scrollTo !== null;
    const path = currentPath();
    if (needsLogin(path)) {
      location.replace("#/login"); // hashchange runs route() again
      return;
    }
    if (path !== shown) ctx.cameFrom = shown;
    shown = path;
    try {
      unmount = mount(parseRoute(path));
    } catch (err) {
      console.error(err);
      if (onSharedPage()) showFailure(SHARED_UNAVAILABLE, "Try again");
      else
        showFailure(
          "Something went wrong drawing this screen. Your workout is safe on this phone. Reload to carry on.",
        );
    }
    updateBanner.render();
    if (!keepScroll) window.scrollTo(0, 0);
    document.body.dataset.ready = "true";
    if (!onSharedPage()) startSync();
  }

  window.addEventListener("hashchange", route);
  // Another tab changed the workout on this screen. Show that one, or the next tap here would
  // write this tab's older copy over it. Picking an exercise reads the workout afresh anyway.
  window.addEventListener("storage", ({ key }) => {
    const { screen } = parseRoute(shown);
    const showing = screen === "workout" ? KEYS.active : screen === "edit" ? KEYS.editing : null;
    if (key !== null && key === showing) route();
  });
  // A 401 that a refresh couldn't fix drops the tokens (io/api.js); go to sign-in unless a
  // workout is in progress. The pending queue stays where it is.
  sync.subscribe(() => {
    if (sync.status().signIn && needsLogin(currentPath())) route();
  });
  route();
}

// After boot, so saving about 50 files never competes with the first paint. Whatever boot did:
// if this release can't start, the next one still has to be able to arrive.
void boot().finally(() => {
  if (maySaveOffline({ hasAccess: auth.hasAccess(), path: currentPath() })) {
    void updates.start(updateBanner.render);
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void updates.check();
});
