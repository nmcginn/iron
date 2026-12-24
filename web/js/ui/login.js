// #/login: one button. Reached when a person has to sign in to sync, never forced on someone
// who has a workout in progress (core/tokens.js mustSignIn).

import { btn, h } from "./dom.js";

/**
 * @param {HTMLElement} root
 * @param {import("../main.js").Ctx} ctx
 * @returns {() => void} unmount
 */
export function mountLogin(root, ctx) {
  const waiting = ctx.store.loadPending().length;
  const message = ctx.authMessage;
  ctx.authMessage = null; // shown once

  /** @type {(Node | false)[]} */
  const body = [h("h1", null, "鉄 Tetsu")];
  const error = h("p", { class: "notice notice-error", role: "alert", hidden: !message }, message);
  body.push(error);

  if (ctx.auth.mode !== "cognito") {
    body.push(
      h("p", null, "Sign-in is off in this local copy."),
      h("a", { class: "btn btn-primary btn-big", href: "#/" }, "Home"),
    );
  } else if (ctx.auth.isSignedIn()) {
    body.push(
      h("p", null, "You're signed in."),
      h("a", { class: "btn btn-primary btn-big", href: "#/" }, "Home"),
    );
  } else {
    const signIn = btn("btn-primary btn-big", "Sign in with Google", async () => {
      signIn.disabled = true;
      const left = await ctx.auth.signIn();
      if (left.ok) return;
      error.textContent = left.message;
      error.hidden = false;
      signIn.disabled = false;
    });
    body.push(
      waiting > 0 &&
        h(
          "p",
          { class: "notice", role: "status" },
          `${waiting} workout${waiting === 1 ? " is" : "s are"} waiting to save. Sign in and ${waiting === 1 ? "it" : "they"} will save. ${waiting === 1 ? "It's" : "They're"} safe on this phone.`,
        ),
      signIn,
      ctx.store.loadActive()
        ? h("a", { class: "btn btn-block", href: "#/workout" }, "Back to your workout")
        : false,
    );
  }
  root.replaceChildren(...body.filter((n) => n !== false));
  return () => {};
}
