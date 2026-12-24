// The one kind of question the app asks: before something the person logged is thrown away
// (CLAUDE.md priority 2). It is drawn in the page, near the thumb, rather than as a dialog.

import { btn, h } from "./dom.js";

/**
 * @typedef {{question: string, yes: string, no: string, onYes: () => void}} Question
 *   `yes` names what will happen ("Discard workout"), never just "OK"
 * @returns {{el: HTMLElement, ask: (q: Question) => void, close: () => void}}
 */
export function createConfirm() {
  const el = h("section", { class: "notice", role: "alertdialog", hidden: true });
  const close = () => {
    el.hidden = true;
  };
  return {
    el,
    close,
    ask({ question, yes, no, onYes }) {
      el.setAttribute("aria-label", question);
      el.replaceChildren(
        h("p", null, question),
        h("div", { class: "row" }, btn("btn-danger", yes, onYes), btn("btn-secondary", no, close)),
      );
      el.hidden = false;
      el.scrollIntoView({ block: "center" });
    },
  };
}
