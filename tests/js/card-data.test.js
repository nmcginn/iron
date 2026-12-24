import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CARD_DATA_PATH, cardData } from "../../tools/card-data-lib.mjs";
import { LIGHT_BLOCK, THEMES } from "./theme-colors.js";

const css = readFileSync("web/css/app.css", "utf8");

test("the link-preview card uses the app's own muscle outlines, labels and colours", () => {
  assert.equal(
    readFileSync(CARD_DATA_PATH, "utf8"),
    cardData(css),
    "the web app changed; run `make card-data` and commit the result",
  );
});

test("a colour the card needs can't quietly go missing from app.css", () => {
  assert.throws(() => cardData(css.replace("--text-dim:", "--text-faint:")), /--text-dim/);
});

test("the card stays dark: its colours are the dark theme's, whatever the light one says", () => {
  const { colors } = JSON.parse(cardData(css));
  assert.equal(colors.background, THEMES.dark.bg);
  assert.equal(colors.text, THEMES.dark.text);
  assert.equal(colors.muscle_primary, THEMES.dark.accent);
  assert.match(css, LIGHT_BLOCK);
  assert.equal(cardData(css), cardData(css.replace(LIGHT_BLOCK, "")));
});
