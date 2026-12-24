// What the link-preview card (crates/tetsu-card) borrows from the web app: the muscle outlines,
// the region labels and the colours. Rust can't import a JS module, so `make card-data` writes
// them to a JSON file, and tests/js/card-data.test.js fails if that file falls behind.

import { REGIONS } from "../web/js/core/regions.js";
import { BODY } from "../web/js/ui/body-data.js";

export const CARD_DATA_PATH = "crates/tetsu-card/data/card.json";

/** Card colour name to the token in web/css/app.css. */
const COLORS = {
  background: "bg",
  text: "text",
  text_dim: "text-dim",
  accent: "accent",
  muscle_base: "muscle-base",
  muscle_secondary: "muscle-secondary",
  muscle_primary: "muscle-primary",
};

/**
 * @param {string} css
 * @param {string} token
 * @returns {string} "#rrggbb"
 */
function colorOf(css, token) {
  const value = css.match(new RegExp(`--${token}:\\s*([^;]+);`))?.[1]?.trim() ?? "";
  const alias = value.match(/^var\(--([\w-]+)\)$/)?.[1];
  if (alias) return colorOf(css, alias);
  if (!/^#[0-9a-f]{6}$/.test(value)) throw new Error(`--${token} isn't a #rrggbb colour: ${value}`);
  return value;
}

/** @param {string} css the text of web/css/app.css @returns {string} the whole JSON file */
export function cardData(css) {
  // The first :root is the dark theme, and the card is dark in both. Looking further would find the
  // light theme's value for a token that is missing here.
  const dark = css.match(/:root\s*\{[^}]*\}/)?.[0] ?? "";
  const colors = Object.fromEntries(
    Object.entries(COLORS).map(([name, token]) => [name, colorOf(dark, token)]),
  );
  const view = (/** @type {"front" | "back"} */ side) => ({
    base: BODY.base[side],
    regions: BODY[side],
  });
  const data = { colors, regions: REGIONS, front: view("front"), back: view("back") };
  return `${JSON.stringify(data, null, 1)}\n`;
}
