// Home. Start goes straight to the picker, so Home → first ✓ is Start, pick, ✓.

import { uuidv7 } from "../core/uuid7.js";
import { newWorkout } from "../core/workout.js";
import { btn, h } from "./dom.js";
import { pendingBanner } from "./pending.js";

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @returns {() => void} unmount
 */
export function mountHome(root, ctx) {
  const active = ctx.store.loadActive();
  const stats = ctx.store.loadStats();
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

  root.replaceChildren(
    h("h1", null, "鉄 Tetsu"),
    banner.el,
    error,
    active
      ? h("a", { class: "btn btn-primary btn-big", href: "#/workout" }, "Resume workout")
      : btn("btn-primary btn-big", "Start workout", start),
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
  if (ctx.auth.mode === "cognito" && ctx.auth.isSignedIn()) {
    // Signing out leaves the workout and the save queue alone: only the tokens go.
    root.append(btn("btn-quiet", "Sign out", () => ctx.auth.signOut()));
  }
  return banner.destroy;
}
