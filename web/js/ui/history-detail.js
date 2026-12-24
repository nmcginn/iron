// #/history/<id>: one past workout, with Edit, Repeat, Share and Delete.
//
// If an edit of it is still in the save queue, that copy is what is shown and what Edit and Repeat
// work from: it is newer than anything the server has.

import { formatDay } from "../core/format.js";
import { historyErrorText, workoutDetailView } from "../core/history-view.js";
import { editPath } from "../core/routes.js";
import { uuidv7 } from "../core/uuid7.js";
import { editFrom, repeatFrom } from "../core/workout.js";
import { createConfirm } from "./confirm.js";
import { btn, h } from "./dom.js";
import { loadFailed } from "./history-row.js";
import { pendingBanner } from "./pending.js";
import { createSharePanel } from "./share-panel.js";

/**
 * @typedef {import("../core/workout.js").Workout} Workout
 * @typedef {import("../core/summary-view.js").Summary} Summary
 */

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @param {string} id the workout id from the route
 * @returns {() => void} unmount
 */
export function mountHistoryDetail(root, ctx, id) {
  const banner = pendingBanner(ctx);
  const confirm = createConfirm();
  const error = h("p", { class: "notice notice-error", role: "alert", hidden: true });
  const body = h("div", { class: "detail" });
  const { unit } = ctx.store.loadPrefs();
  let unmounted = false;
  let stored = /** @type {{workout: Workout, summary: Summary, shared: boolean} | null} */ (null);
  let loadError = /** @type {import("../io/api.js").ApiError | null} */ (null);
  let deleting = false;
  const sharePanel = createSharePanel({
    api: ctx.api,
    id,
    onChange(shared) {
      if (stored) stored = { ...stored, shared };
      render();
    },
  });

  /** @param {string} message */
  function showError(message) {
    error.textContent = message;
    error.hidden = false;
  }

  const queued = () => ctx.store.loadPending().find((i) => i.id === id);

  async function load() {
    loadError = null;
    render();
    const res = await ctx.api.getWorkout(id);
    if (unmounted) return;
    if (res.ok) {
      stored = res.value;
      sharePanel.setShared(res.value.shared);
    } else loadError = res.error;
    render();
  }

  /** @param {Workout} workout */
  function startEditing(workout) {
    const saved = ctx.store.saveEditing(editFrom(workout));
    if (!saved.ok) return showError(saved.error.message);
    ctx.navigate(editPath(id));
  }

  /** @param {Workout} workout */
  function onEdit(workout) {
    if (deleting) return; // a draft opened now would outlive the workout
    const draft = ctx.store.loadEditing();
    if (!draft?.changed) return startEditing(workout);
    if (draft.id === id) return ctx.navigate(editPath(id)); // carry on where they left off
    confirm.ask({
      question: `You have unsaved changes to your workout from ${formatDay(draft.started_at)}. Discard them and edit this one?`,
      yes: "Discard those changes",
      no: "Cancel",
      onYes: () => startEditing(workout),
    });
  }

  /** @param {Workout} workout */
  async function startRepeat(workout) {
    // A phone that has never loaded stats would pre-fill every row with 0.
    if (!ctx.store.loadStats()) await ctx.sync.refreshStats();
    if (unmounted) return;
    const now = ctx.now();
    const next = repeatFrom(
      workout,
      { id: uuidv7(now, ctx.randomBytes16()), now },
      ctx.store.loadStats(),
    );
    const saved = ctx.store.saveActive(next);
    if (!saved.ok) return showError(saved.error.message);
    ctx.navigate("/workout");
  }

  /** @param {Workout} workout */
  function onRepeat(workout) {
    if (!ctx.store.loadActive()) return void startRepeat(workout);
    confirm.ask({
      question:
        "Replace your in-progress workout? Every set you've logged in it will be deleted from this phone.",
      yes: "Replace it",
      no: "Cancel",
      onYes: () => void startRepeat(workout),
    });
  }

  async function remove() {
    if (deleting) return;
    deleting = true;
    confirm.close();
    error.hidden = true;
    render();
    const res = await ctx.api.deleteWorkout(id);
    ctx.progress.drop(); // even on failure: the answer may be what got lost, not the request
    deleting = false;
    if (!res.ok) {
      if (unmounted) return;
      render();
      return showError(historyErrorText("delete", res.error));
    }
    // Nothing on this phone may bring it back: not a refused edit, not a draft, not a cached view.
    ctx.store.removePending(id);
    if (ctx.store.loadEditing()?.id === id) ctx.store.clearEditing();
    ctx.store.clearSummaryView(id);
    await ctx.sync.refreshStats(); // the next pre-fill must not come from a deleted workout
    if (!unmounted) ctx.navigate("/history");
  }

  function onDelete() {
    confirm.ask({
      question: "Delete this workout? Its sets and records are gone for good.",
      yes: "Delete workout",
      no: "Cancel",
      onYes: () => void remove(),
    });
  }

  /**
   * @param {Workout} workout
   * @param {Summary | null} summary
   * @param {{waiting?: boolean, shared?: boolean | null}} state `waiting`: a save of it is on its
   *   way. `shared`: is the link on, or null when it can't be shared because the server doesn't
   *   have this version yet
   */
  function detail(workout, summary, { waiting = false, shared = null }) {
    const v = workoutDetailView(workout, summary, ctx.byId, unit);
    const draft = ctx.store.loadEditing();
    const resume = draft?.changed && draft.id === id;
    const del = btn("btn-quiet", deleting ? "Deleting…" : "Delete", onDelete);
    del.disabled = deleting;
    return [
      h("h2", { class: "headline" }, v.date),
      h("p", { class: "dim" }, v.time),
      v.volume ? h("p", { class: "volume" }, v.volume) : null,
      v.isRecord || shared
        ? h(
            "p",
            { class: "row" },
            v.isRecord ? h("span", { class: "badge" }, "Volume record") : null,
            // Up here too, because the panel can be a long way down.
            shared ? h("span", { class: "badge" }, "Shared") : null,
          )
        : null,
      h("p", { class: "totals" }, h("span", null, v.duration), h("span", null, v.sets)),
      v.notes ? h("p", { class: "notice detail-notes" }, v.notes) : null,
      ...v.exercises.map((e) =>
        h(
          "section",
          { class: "card detail-card" },
          h("h2", null, e.name),
          e.badges.length
            ? h(
                "p",
                { class: "row" },
                e.badges.map((b) => h("span", { class: "badge" }, b)),
              )
            : null,
          h(
            "ol",
            { class: "detail-sets" },
            e.sets.map((s) => h("li", null, s)),
          ),
        ),
      ),
      btn("btn-primary btn-big", "Repeat", () => onRepeat(workout)),
      btn("btn-secondary btn-block", resume ? "Continue editing" : "Edit", () => onEdit(workout)),
      shared === null ? null : sharePanel.el,
      // A delete could overtake a save that is on its way, and the save would then bring it back.
      waiting ? h("p", { class: "dim" }, "You can delete this once your edit is saved.") : del,
    ];
  }

  function render() {
    if (unmounted) return;
    const item = queued();
    /** @type {(Node | null)[]} */
    let content;
    if (item) content = detail(item.workout, null, { waiting: !item.failed });
    else if (stored) content = detail(stored.workout, stored.summary, { shared: stored.shared });
    else if (loadError) content = [loadFailed(loadError, () => void load())];
    else content = [h("p", { class: "dim", role: "status" }, "Loading…")];
    body.replaceChildren(...content.filter((n) => n !== null));
  }

  root.replaceChildren(
    h(
      "header",
      { class: "bar" },
      h("h1", null, "Workout"),
      h("a", { class: "btn btn-secondary", href: "#/history" }, "Back"),
    ),
    banner.el,
    error,
    body,
    confirm.el,
  );
  if (queued()) render();
  else void load();
  const offSaved = ctx.sync.onSaved((savedId) => {
    if (savedId !== id) return;
    stored = null; // the numbers from before the edit
    void load();
  });
  const unsubscribe = ctx.sync.subscribe(render);
  const offExercises = ctx.customExercises.subscribe(render);
  return () => {
    unmounted = true;
    offSaved();
    unsubscribe();
    offExercises();
    banner.destroy();
  };
}
