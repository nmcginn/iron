import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// PLAN § Look and feel: colours, spacing and radii come only from :root custom properties.
const css = readFileSync("web/css/app.css", "utf8");
const outsideRoot = css.replace(/:root\s*\{[^}]*\}/, "");

test("app.css uses no literal colours outside :root", () => {
  assert.deepEqual(outsideRoot.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g), null);
});

test("app.css has no literal pixel spacing or radius outside the touch-size rules", () => {
  const offenders = outsideRoot
    .split("\n")
    .filter((line) => /^\s*(margin|padding|gap|border-radius)[^:]*:.*\d+px/.test(line));
  assert.deepEqual(offenders, []);
});
