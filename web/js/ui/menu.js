// The ☰ menu on Home: everything that isn't about the next workout, and which build this is.

import { formatVersion } from "../core/format.js";
import { APP_VERSION } from "../core/version.js";
import { btn, h, svg } from "./dom.js";

/** Drawn, because not every phone's font has a ☰. */
function icon() {
  const el = svg("svg", { viewBox: "0 0 24 24", width: 24, height: 24, "aria-hidden": "true" });
  el.append(
    svg("path", { d: "M3 6h18M3 12h18M3 18h18", stroke: "currentColor", "stroke-width": 2 }),
  );
  return el;
}

/**
 * @param {import("../main.js").Ctx} ctx
 * @returns {HTMLElement} the button, with the menu that opens under it
 */
export function createMenu(ctx) {
  const panel = h(
    "nav",
    { class: "notice menu-panel", "aria-label": "Menu", hidden: true },
    h("a", { class: "btn btn-quiet", href: "#/progress" }, "Progress"),
    h("a", { class: "btn btn-quiet", href: "#/settings" }, "Settings"),
    // Signing out leaves the workout and the save queue alone: only the tokens go.
    ctx.auth.mode === "cognito" &&
      ctx.auth.isSignedIn() &&
      btn("btn-quiet", "Sign out", () => ctx.auth.signOut()),
    h("p", { class: "dim" }, `Version ${formatVersion(APP_VERSION)}`),
  );
  const button = h(
    "button",
    { class: "icon-btn", type: "button", "aria-label": "Menu", "aria-expanded": "false" },
    icon(),
  );
  /** @param {boolean} open */
  const show = (open) => {
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  };
  button.addEventListener("click", () => {
    show(panel.hidden === true);
    button.focus(); // Safari doesn't by itself, and Escape is heard from here
  });
  // The panel's ::before covers the screen, so a tap beside the menu lands on the panel itself.
  panel.addEventListener("click", (e) => {
    if (e.target === panel) show(false);
  });
  const el = h("div", { class: "menu" }, button, panel);
  el.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || panel.hidden) return;
    show(false);
    button.focus();
  });
  el.addEventListener("focusout", (e) => {
    // Tabbed past the end. A tap on nothing in particular has no relatedTarget.
    if (e.relatedTarget instanceof Node && !el.contains(e.relatedTarget)) show(false);
  });
  return el;
}
