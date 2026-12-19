// The "waiting to save" banner. A workout the server refused for good (an unrecoverable 4xx)
// also stays visible here, with its error and a way to copy the data out: nothing is dropped.

import { btn, h } from "./dom.js";

/**
 * @param {import("../main.js").Ctx} ctx
 * @returns {{el: HTMLElement, destroy: () => void}} `el` re-renders itself on every sync event
 */
export function pendingBanner(ctx) {
  const el = h("div", { class: "pending" });

  function render() {
    const items = ctx.store.loadPending();
    const waiting = items.filter((i) => !i.failed);
    const failed = items.filter((i) => i.failed);
    const status = ctx.sync.status();
    el.replaceChildren();

    if (waiting.length > 0) {
      let note = "Saving…";
      if (status.signIn) note = "Sign in to save it. It's safe on this phone.";
      else if (status.retryInMs !== null) {
        note = status.offline
          ? "You're offline. We'll retry automatically; it's safe on this phone."
          : `The server had a problem. We'll retry in ${Math.round(status.retryInMs / 1000)} seconds; it's safe on this phone.`;
      }
      el.append(
        h(
          "p",
          { class: "notice", role: "status" },
          `${waiting.length} workout${waiting.length === 1 ? " is" : "s are"} waiting to save. ${note}`,
        ),
      );
      if (status.signIn) el.append(h("a", { class: "btn btn-block", href: "#/login" }, "Sign in"));
    }

    for (const item of failed) {
      const copy = btn("btn-secondary", "Copy workout JSON", async () => {
        const json = JSON.stringify(item.workout, null, 2);
        try {
          await navigator.clipboard.writeText(json);
          copy.textContent = "Copied";
        } catch {
          copy.textContent = "Couldn't copy. Long-press the text to select it.";
          el.append(h("pre", { class: "json" }, json));
        }
      });
      el.append(
        h(
          "div",
          { class: "notice notice-error", role: "alert" },
          h("p", null, `One workout couldn't be saved: ${item.failed?.message ?? "unknown error"}`),
          h("p", { class: "dim" }, "It's still on this phone. Copy it before you clear anything."),
          copy,
        ),
      );
    }
  }

  render();
  const unsubscribe = ctx.sync.subscribe(render);
  return { el, destroy: unsubscribe };
}
