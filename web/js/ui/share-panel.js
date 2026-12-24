// Share, and once it is on, the link with Send, Copy and Stop sharing. Used by the summary and by
// a past workout's screen, only for a workout the server already has (PLAN § Sharing).
//
// Sending and copying are a second tap on purpose. Safari can refuse the share sheet and the
// clipboard when they open after a network wait, so they can't follow straight on from Share.

import { shareUrl } from "../core/routes.js";
import { shareErrorText } from "../core/share.js";
import { btn, h } from "./dom.js";

/**
 * @param {{
 *   api: Pick<import("../main.js").Ctx["api"], "shareWorkout" | "unshareWorkout">,
 *   id: string,
 *   onChange?: (shared: boolean) => void,
 * }} deps `onChange` hears when the person turns the link on or off, after the server has agreed
 * @returns {{el: HTMLElement, setShared: (shared: boolean) => void}} call `setShared` with what
 *   the server says; until then the panel offers Share
 */
export function createSharePanel({ api, id, onChange = () => {} }) {
  const url = shareUrl(location.origin, id);
  const el = h("section", { class: "share", "aria-label": "Sharing", tabindex: "-1" });
  const note = h("p", { class: "dim", role: "status" });
  const error = h("p", { class: "notice notice-error", role: "alert", hidden: true });
  const signIn = h("a", { class: "btn btn-block", href: "#/login", hidden: true }, "Sign in");
  let shared = false;
  let busy = false;

  /** The panel is taller than the button it replaces, and its messages are at the bottom of it. */
  const reveal = () => el.scrollIntoView({ block: "nearest" });

  /** @param {string} text */
  function say(text) {
    note.textContent = text;
    error.hidden = true;
    signIn.hidden = true;
  }

  /** @param {string} text @param {boolean} [offerSignIn] */
  function fail(text, offerSignIn = false) {
    note.textContent = "";
    error.textContent = text;
    error.hidden = false;
    signIn.hidden = !offerSignIn;
  }

  /** @param {"share" | "unshare"} action */
  async function change(action) {
    if (busy) return;
    busy = true;
    say("");
    render();
    const res = await (action === "share" ? api.shareWorkout(id) : api.unshareWorkout(id));
    busy = false;
    if (res.ok) {
      shared = action === "share";
      if (!shared) say("The link is off. Sharing again brings back the same link.");
    } else fail(shareErrorText(action, res.error), res.error.kind === "auth");
    render();
    if (res.ok) onChange(shared); // may redraw the screen around this panel, so it goes first
    if (!el.isConnected) return;
    // The button that was tapped is gone, and with it the keyboard's and screen reader's place.
    el.focus({ preventScroll: true });
    reveal();
  }

  async function send() {
    say("");
    try {
      await navigator.share({ title: "Workout on Tetsu", url });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return; // they closed the sheet
      fail("Couldn't open the share sheet. Tap Copy link and paste it instead.");
      reveal();
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      say("Link copied.");
    } catch {
      fail("Couldn't copy the link. Select it above and copy it from there.");
    }
    reveal();
  }

  function render() {
    if (!shared) {
      const share = btn("btn-secondary btn-block", busy ? "Sharing…" : "Share", () =>
        change("share"),
      );
      share.disabled = busy;
      el.replaceChildren(share, note, error, signIn);
      return;
    }
    const canSend = typeof navigator.share === "function"; // most desktop browsers have none
    const stop = btn("btn-quiet", busy ? "Stopping…" : "Stop sharing", () => change("unshare"));
    stop.disabled = busy;
    el.replaceChildren(
      h("h2", null, "Shared"),
      h("p", null, "Anyone with this link can see this workout's stats. Your notes stay private."),
      h(
        "p",
        { class: "dim" },
        "Chat apps show a preview of it, which can stay in the chat after you stop sharing.",
      ),
      h("p", { class: "share-link" }, url),
      h(
        "div",
        { class: "row" },
        canSend ? btn("btn-primary", "Send link", () => void send()) : null,
        btn(canSend ? "btn-secondary" : "btn-primary", "Copy link", () => void copy()),
        stop,
      ),
      note,
      error,
      signIn,
    );
  }

  render();
  return {
    el,
    setShared(next) {
      if (busy || next === shared) return; // the answer on its way is newer than this one
      shared = next;
      say("");
      render();
    },
  };
}
