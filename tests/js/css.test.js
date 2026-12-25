import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HEAT_STEPS } from "../../web/js/core/progress.js";
import { contrast, LIGHT_BLOCK, mix, THEMES, written } from "./theme-colors.js";

// PLAN § Look and feel: colours, spacing and radii come only from :root custom properties, and the
// light theme overrides the colours and nothing else.
const css = readFileSync("web/css/app.css", "utf8");
const outsideRoot = css.replace(/:root\s*\{[^}]*\}/, "").replace(LIGHT_BLOCK, "");

test("app.css uses no literal colours outside the two themes' tokens", () => {
  assert.deepEqual(outsideRoot.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g), null);
});

test("app.css has no literal pixel spacing or radius outside the touch-size rules", () => {
  const offenders = outsideRoot
    .split("\n")
    .filter((line) => /^\s*(margin|padding|gap|border-radius)[^:]*:.*\d+px/.test(line));
  assert.deepEqual(offenders, []);
});

test("the light theme sets every colour token and nothing else, and no rule depends on the theme", () => {
  assert.doesNotMatch(outsideRoot, /:root|prefers-color-scheme|light-dark\(/);
  const colours = Object.keys(THEMES.dark).map((name) => `--${name}`);
  assert.ok(colours.length >= 13, "the tokens were not parsed");
  assert.deepEqual(
    written.light.map(([name]) => name),
    // The hint in an empty box is the one the dark theme leaves to the browser, as it always has.
    [...colours, "--hint"],
  );
  for (const [name, value] of written.light) {
    assert.match(value, /^(#[0-9a-f]{6}|var\(--[\w-]+\))$/, name);
  }
});

test("the browser draws its own controls for the phone's theme too", () => {
  assert.deepEqual(written.dark[0], ["color-scheme", "dark light"]);
});

/** Everything that is text, and each surface it sits on. theme.spec.js checks the same on the
 * screens themselves, so a new pair can't be missed here. */
const TEXT = [
  { text: "text", on: ["bg", "surface", "surface-raised"] },
  { text: "text", on: ["muscle-secondary"] }, // an "also worked" chip
  { text: "text-dim", on: ["bg", "surface", "surface-raised"] }, // the last is ✓ before its tap
  { text: "accent", on: ["bg", "surface"] }, // titles, links, record badges
  { text: "ok", on: ["bg", "surface"] }, // "Saved ✓" and tags
  { text: "accent-text", on: ["accent", "danger", "ok"] }, // main, delete and ticked buttons
];

for (const [theme, colour] of Object.entries(THEMES)) {
  /** @param {string} a @param {string} b @param {number} least */
  const atLeast = (a, b, least) => {
    const ratio = contrast(colour[a] ?? "", colour[b] ?? "");
    assert.ok(ratio >= least, `${a} on ${b} is ${ratio.toFixed(2)}:1, and needs ${least}:1`);
  };

  test(`all text reaches 4.5:1 on whatever it sits on, in the ${theme} theme`, () => {
    for (const { text, on } of TEXT) for (const surface of on) atLeast(text, surface, 4.5);
  });

  if (colour.hint) {
    test(`the hint in an empty box reaches 4.5:1 in the ${theme} theme`, () => {
      atLeast("hint", "surface", 4.5);
    });
  }

  test(`a main muscle, an also-worked one, an unlit one and the page can be told apart in the ${theme} theme`, () => {
    atLeast("muscle-primary", "muscle-base", 3);
    atLeast("muscle-primary", "bg", 3);
    atLeast("muscle-primary", "muscle-secondary", 1.7);
    atLeast("muscle-secondary", "muscle-base", 1.7);
    atLeast("muscle-secondary", "bg", 1.7);
    atLeast("muscle-base", "bg", 1.3);
  });

  test(`every step of a week's muscle map can be told from the next in the ${theme} theme`, () => {
    const [from = "", to = ""] = [colour["muscle-base"], colour["muscle-primary"]];
    const shares = [...css.matchAll(/--heat: (\d+)%/g)].map((m) => Number(m[1]) / 100);
    assert.equal(shares.length, HEAT_STEPS - 1, "the last step is the full colour");
    const steps = [0, ...shares, 1].map((share) => mix(from, to, share));
    steps.slice(1).forEach((step, i) => {
      const ratio = contrast(step, steps[i] ?? "");
      assert.ok(ratio >= 1.25, `step ${i + 1} is ${ratio.toFixed(2)}:1 against the one below`);
    });
  });

  test(`shapes that mean something stand out in the ${theme} theme`, () => {
    for (const surface of ["bg", "surface"]) {
      atLeast("accent", surface, 3); // bars, lines, the focus ring
      atLeast("danger", surface, 3); // the edge of an error
      atLeast("border", surface, 1.5); // boxes and steppers; the page around them is quiet
    }
    atLeast("ok", "surface-raised", 3); // ✓ after its tap against ✓ before it
    atLeast("ok", "surface", 3);
  });
}

test("the contrast sum is WCAG's", () => {
  assert.equal(contrast("#000000", "#ffffff"), 21);
  assert.equal(contrast("#ffffff", "#ffffff"), 1);
  assert.equal(contrast("#767676", "#ffffff").toFixed(2), "4.54"); // the well-known edge for grey
});
