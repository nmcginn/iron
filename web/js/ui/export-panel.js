// "Export data" in Settings, and once the files are ready, CSV and JSON (PLAN § Export).
//
// Two taps on purpose. Safari can refuse the share sheet when it opens after a network wait, so the
// first tap makes both files and the second only hands one over.

import { exportErrorText, exportFileName, mergeWaiting, toCsv, toJson } from "../core/export.js";
import { count } from "../core/summary-view.js";
import { btn, h } from "./dom.js";

/** Long enough for any browser to have read the file. Safari cuts a download short without it. */
const KEEP_URL_MS = 60_000;

/** @param {File} file */
function download(file) {
  const url = URL.createObjectURL(file);
  h("a", { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), KEEP_URL_MS);
}

/** On a computer the share sheet often can't save a file, and a plain download always can. */
const canShare = (/** @type {File} */ file) =>
  matchMedia("(pointer: coarse)").matches && !!navigator.canShare?.({ files: [file] });

/**
 * @param {Pick<import("../main.js").Ctx, "api" | "store" | "byId" | "now">} ctx
 * @returns {HTMLElement}
 */
export function createExportPanel(ctx) {
  const note = h("p", { class: "dim", role: "status" });
  const error = h("p", { class: "notice notice-error", role: "alert", hidden: true });
  const signIn = h("a", { class: "btn btn-block", href: "#/login", hidden: true }, "Sign in");
  const start = btn("btn-secondary btn-block", "Export data", () => void prepare());
  const buttons = h("div", { class: "row" }, start);
  let readyText = "";

  /** @param {string} text @param {boolean} [offerSignIn] */
  function fail(text, offerSignIn = false) {
    error.textContent = text;
    error.hidden = !text;
    signIn.hidden = !offerSignIn;
  }

  /** @param {boolean} busy */
  function setBusy(busy) {
    start.disabled = busy;
    start.textContent = busy ? "Preparing…" : "Export data";
  }

  async function prepare() {
    setBusy(true);
    fail("");
    // Read before asking. A workout saved while the server is answering leaves this phone's queue,
    // and may have been too late for the answer.
    const waiting = {
      pending: ctx.store.loadPending(),
      customExercises: ctx.store.loadSettings(),
      routines: ctx.store.loadRoutines(),
    };
    const res = await ctx.api.exportAll();
    setBusy(false);
    if (!res.ok) return fail(exportErrorText(res.error), res.error.kind === "auth");
    try {
      ready(mergeWaiting(res.value, waiting));
    } catch (err) {
      // Something here isn't the shape it should be. No file is better than one with gaps.
      console.error(err);
      fail(exportErrorText({ kind: "server" }));
    }
  }

  /** @param {import("../core/export.js").ExportData} data */
  function ready(data) {
    const now = ctx.now();
    const exportedAt = new Date(now).toISOString();
    const csv = new File([toCsv(data, ctx.byId)], exportFileName(now, "csv"), { type: "text/csv" });
    const json = new File([toJson(data, { exportedAt })], exportFileName(now, "json"), {
      type: "application/json",
    });
    const first = btn("btn-primary", "CSV", () => void save(csv));
    buttons.replaceChildren(
      first,
      btn("btn-primary", "JSON", () => void save(json)),
    );
    const workouts = count(data.workouts.length, "workout", "workouts");
    readyText = `${workouts} ready. CSV opens in a spreadsheet. JSON has your own exercises and routines too.`;
    note.textContent = readyText;
    // The button that was tapped is gone, and with it the keyboard's and screen reader's place.
    if (first.isConnected) first.focus({ preventScroll: true });
  }

  /** Nothing may be awaited before `share`: it only opens straight from a tap. @param {File} file */
  async function save(file) {
    note.textContent = readyText;
    if (!canShare(file)) return download(file);
    try {
      // Only the file. With a title or text as well, some phones save a second file for it.
      await navigator.share({ files: [file] });
    } catch (err) {
      // They closed the sheet, or tapped again while it was opening.
      if (err instanceof DOMException && /^(Abort|InvalidState)Error$/.test(err.name)) return;
      // A browser may refuse a kind of file only now. `canShare` can't tell us that beforehand.
      download(file);
      note.textContent = `Couldn't open the share sheet, so ${file.name} was downloaded instead.`;
    }
  }

  return h(
    "section",
    null,
    h("h2", null, "Export"),
    h("p", { class: "dim" }, "Everything you've logged, as a file to keep. Weights are in pounds."),
    buttons,
    note,
    error,
    signIn,
  );
}
