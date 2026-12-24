import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CARD_DATA_PATH, cardData } from "../../tools/card-data-lib.mjs";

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
