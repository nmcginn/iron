// What Home's recent list and the history screen both draw: a row, and a failed load.

import { historyErrorText, historyRowView } from "../core/history-view.js";
import { historyPath } from "../core/routes.js";
import { btn, h } from "./dom.js";

/**
 * @param {import("../core/history-view.js").WorkoutListItem} item
 * @param {boolean} waiting is an edit of it still in the save queue? Its numbers are the old ones.
 * @param {import("../core/format.js").Unit} unit
 */
export function historyRow(item, waiting, unit) {
  const row = historyRowView(item, unit);
  return h(
    "a",
    { class: "history-row", href: `#${historyPath(row.id)}`, dataset: { id: row.id } },
    h("strong", null, row.date),
    h("span", { class: "history-volume" }, row.volume),
    h("span", { class: "dim" }, row.meta),
    row.notes ? h("span", { class: "dim history-notes" }, row.notes) : null,
    waiting ? h("span", { class: "tag" }, "Edit waiting to save") : null,
  );
}

/**
 * @param {import("../io/api.js").ApiError} error
 * @param {() => void} retry
 */
export function loadFailed(error, retry) {
  return h(
    "div",
    { class: "load-failed" },
    h("p", { class: "dim", role: "status" }, historyErrorText("load", error)),
    error.kind === "auth"
      ? h("a", { class: "btn", href: "#/login" }, "Sign in")
      : btn("btn-secondary", "Try again", retry),
  );
}
