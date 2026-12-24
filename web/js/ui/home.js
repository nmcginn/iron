// Home. Start goes straight to the picker, so Home → first ✓ is Start, pick, ✓.
// The recent workouts arrive after everything else and below it, so Start never moves.

import { formatDay } from "../core/format.js";
import { editPath } from "../core/routes.js";
import { uuidv7 } from "../core/uuid7.js";
import { newWorkout } from "../core/workout.js";
import { btn, h } from "./dom.js";
import { historyRow, loadFailed } from "./history-row.js";
import { pendingBanner } from "./pending.js";

const RECENT = 3;

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @returns {() => void} unmount
 */
export function mountHome(root, ctx) {
  ctx.historyPlace = null; // opening History from here starts at the top
  ctx.search = null; // and so does the picker
  const active = ctx.store.loadActive();
  const draft = ctx.store.loadEditing();
  const stats = ctx.store.loadStats();
  const { unit } = ctx.store.loadPrefs();
  const banner = pendingBanner(ctx);
  const error = h("p", { class: "notice notice-error", role: "alert", hidden: true });

  function start() {
    const now = ctx.now();
    const w = newWorkout({ id: uuidv7(now, ctx.randomBytes16()), now });
    const saved = ctx.store.saveActive(w);
    if (!saved.ok) {
      error.textContent = saved.error.message;
      error.hidden = false;
      return;
    }
    ctx.navigate("/workout/add");
  }

  let unmounted = false;
  const recent = h("section", { class: "history" });
  async function loadRecent() {
    const res = await ctx.api.listWorkouts({ limit: RECENT });
    if (unmounted) return;
    if (!res.ok) {
      recent.replaceChildren(
        h("h2", null, "Recent workouts"),
        loadFailed(res.error, () => void loadRecent()),
      );
      return;
    }
    /** @type {import("../core/history-view.js").WorkoutListItem[]} */
    const items = res.value.items;
    if (items.length === 0) return recent.replaceChildren();
    const waiting = new Set(ctx.store.loadPending().map((i) => i.id));
    recent.replaceChildren(
      h("h2", null, "Recent workouts"),
      ...items.map((item) => historyRow(item, waiting.has(item.id), unit)),
      h("a", { class: "btn btn-secondary btn-block", href: "#/history" }, "All workouts"),
    );
  }

  root.replaceChildren(
    h("h1", null, "鉄 Tetsu"),
    banner.el,
    ...(draft?.changed
      ? [
          h(
            "div",
            { class: "notice" },
            h("p", null, `Your changes to ${formatDay(draft.started_at)} aren't saved yet.`),
            h("a", { class: "btn", href: `#${editPath(draft.id)}` }, "Continue editing"),
          ),
        ]
      : []),
    error,
    active
      ? h("a", { class: "btn btn-primary btn-big", href: "#/workout" }, "Resume workout")
      : btn("btn-primary btn-big", "Start workout", start),
    h("a", { class: "btn btn-secondary btn-block", href: "#/history" }, "Repeat a past workout"),
  );
  if (stats?.workouts) {
    root.append(
      h(
        "p",
        { class: "dim" },
        `${stats.workouts} workout${stats.workouts === 1 ? "" : "s"} logged`,
      ),
    );
  }
  root.append(recent);
  void loadRecent();
  const offSaved = ctx.sync.onSaved(() => void loadRecent());
  const links = h("div", { class: "row" });
  links.append(
    h("a", { class: "btn btn-quiet", href: "#/progress" }, "Progress"),
    h("a", { class: "btn btn-quiet", href: "#/settings" }, "Settings"),
  );
  if (ctx.auth.mode === "cognito" && ctx.auth.isSignedIn()) {
    // Signing out leaves the workout and the save queue alone: only the tokens go.
    links.append(btn("btn-quiet", "Sign out", () => ctx.auth.signOut()));
  }
  root.append(links);
  return () => {
    unmounted = true;
    offSaved();
    banner.destroy();
  };
}
