// This phone's preferences (PLAN § Settings).

import { formatClock } from "../core/format.js";
import { REST_CHOICES_S } from "../core/prefs.js";
import { h } from "./dom.js";
import { createExportPanel } from "./export-panel.js";

/** @typedef {import("../core/prefs.js").Prefs} Prefs */

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @returns {() => void} unmount
 */
export function mountSettings(root, ctx) {
  const error = h("p", { class: "notice notice-error", role: "alert", hidden: true });

  /**
   * One preference: a heading, what it does, and a chip for each choice. A tap saves.
   * @template {keyof Prefs} K
   * @param {K} key
   * @param {{title: string, about: string, choices: {value: Prefs[K], label: string}[]}} shown
   */
  function preference(key, { title, about, choices }) {
    const chips = choices.map(({ value, label }) => {
      const onclick = () => {
        const saved = ctx.store.savePrefs({ ...ctx.store.loadPrefs(), [key]: value });
        error.textContent = saved.ok
          ? ""
          : "Couldn't save that. This phone's storage is full or blocked. Free some space, then tap it again.";
        error.hidden = saved.ok;
        paint();
      };
      return { value, el: h("button", { class: "chip", type: "button", onclick }, label) };
    });
    const paint = () => {
      const current = ctx.store.loadPrefs()[key];
      for (const { value, el } of chips) el.setAttribute("aria-pressed", String(value === current));
    };
    paint();
    return h(
      "section",
      null,
      h("h2", null, title),
      h("p", { class: "dim" }, about),
      h(
        "div",
        { class: "chips", role: "group", "aria-label": title },
        chips.map(({ el }) => el),
      ),
    );
  }

  root.replaceChildren(
    h(
      "header",
      { class: "bar" },
      h("h1", null, "Settings"),
      h("a", { class: "btn btn-secondary", href: "#/" }, "Home"),
    ),
    error,
    preference("rest_s", {
      title: "Rest timer",
      about: "Counts down after each set you tick.",
      choices: REST_CHOICES_S.map((s) => ({ value: s, label: s ? formatClock(s) : "Off" })),
    }),
    h("p", { class: "dim" }, "These choices stay on this phone."),
    createExportPanel(ctx),
  );
  return () => {};
}
