// The colour tokens of web/css/app.css in each theme, for the tests that check them. Read from the
// file itself, so a test can't go on passing against colours the app no longer has.

import { readFileSync } from "node:fs";

/** @typedef {"dark" | "light"} Scheme */
/** @typedef {Record<string, string>} Tokens name without the `--`, to "#rrggbb" */

const css = readFileSync("web/css/app.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

export const LIGHT_BLOCK = /@media \(prefers-color-scheme: light\) \{\s*:root\s*\{([^{}]*)\}\s*\}/;

/** What a block declares, in order. @param {string} [block] @returns {[name: string, value: string][]} */
export const declarations = (block = "") =>
  block
    .split(";")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = "", ...value] = line.split(":");
      return [name.trim(), value.join(":").trim()];
    });

/** The two blocks as written: dark is the first `:root`, light what overrides it. */
export const written = {
  dark: declarations(css.match(/:root\s*\{([^{}]*)\}/)?.[1]),
  light: declarations(css.match(LIGHT_BLOCK)?.[1]),
};

/** @param {[string, string][]} list @returns {Tokens} its colours, with `var(--other)` looked up */
function colours(list) {
  const all = new Map(list);
  /** @param {string} [value] @returns {string | undefined} */
  const resolve = (value) => {
    const alias = value?.match(/^var\((--[\w-]+)\)$/)?.[1];
    return alias ? resolve(all.get(alias)) : value;
  };
  return Object.fromEntries(
    [...all.keys()].flatMap((name) => {
      const value = resolve(all.get(name)) ?? "";
      return /^#[0-9a-f]{6}$/.test(value) ? [[name.slice(2), value]] : [];
    }),
  );
}

/** What each theme ends up with. @type {Record<Scheme, Tokens>} */
export const THEMES = {
  dark: colours(written.dark),
  light: colours([...written.dark, ...written.light]),
};

/** WCAG's relative luminance. @param {string} hex "#rrggbb" */
function luminance(hex) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG's contrast ratio, from 1 to 21. @param {string} a @param {string} b both "#rrggbb" */
export function contrast(a, b) {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** CSS's color-mix(in srgb). @param {string} from @param {string} to @param {number} share of `to` */
export const mix = (from, to, share) =>
  `#${[1, 3, 5]
    .map((at) => {
      const [a = 0, b = 0] = [from, to].map((hex) => Number.parseInt(hex.slice(at, at + 2), 16));
      return Math.round(a + (b - a) * share)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
