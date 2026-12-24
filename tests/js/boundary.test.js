import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const CORE_DIR = "web/js/core";

// Core is pure (decision 4): time and randomness are passed in, and nothing touches the browser.
const FORBIDDEN = [
  { name: "document", pattern: /\bdocument\b/ },
  { name: "window", pattern: /\bwindow\b/ },
  { name: "localStorage", pattern: /\blocalStorage\b/ },
  { name: "fetch(", pattern: /\bfetch\s*\(/ },
  { name: "Date.now(", pattern: /\bDate\.now\s*\(/ },
  { name: "new Date()", pattern: /\bnew\s+Date\s*\(\s*\)/ },
  { name: "Math.random(", pattern: /\bMath\.random\s*\(/ },
  { name: "crypto.", pattern: /\bcrypto\./ },
];

/**
 * @param {string} source
 * @returns {{line: number, api: string}[]}
 */
export function findForbidden(source) {
  /** @type {{line: number, api: string}[]} */
  const hits = [];
  source.split("\n").forEach((text, index) => {
    for (const { name, pattern } of FORBIDDEN) {
      if (pattern.test(text)) hits.push({ line: index + 1, api: name });
    }
  });
  return hits;
}

/** @param {string} dir @returns {string[]} */
function jsFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return jsFiles(path);
    return entry.name.endsWith(".js") ? [path] : [];
  });
}

test("core files use no browser, clock or randomness APIs", () => {
  const problems = jsFiles(CORE_DIR).flatMap((file) =>
    findForbidden(readFileSync(file, "utf8")).map((h) => `${file}:${h.line} uses ${h.api}`),
  );
  assert.deepEqual(problems, []);
});

test("no unit is written into a screen: every weight goes through core/format.js", () => {
  // Settings names both units, because that is where one is chosen.
  const screens = jsFiles("web/js/ui").filter((file) => !file.endsWith("settings.js"));
  const hits = screens.flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && /["'`} ]lb\b/.test(line))
      .map((line) => `${file}: ${line.trim()}`),
  );
  assert.deepEqual(hits, []);
});

test("scanner flags document in a core file", () => {
  assert.deepEqual(findForbidden("const a = 1;\nconst el = document.body;\n"), [
    { line: 2, api: "document" },
  ]);
});

test("scanner flags every forbidden API", () => {
  for (const code of [
    "window.x",
    "localStorage.getItem('a')",
    "await fetch('/x')",
    "Date.now()",
    "new Date()",
    "Math.random()",
    "crypto.randomUUID()",
  ]) {
    assert.equal(findForbidden(code).length, 1, code);
  }
});

test("scanner allows a Date built from an argument, which is pure", () => {
  assert.deepEqual(findForbidden("const d = new Date(startedAtMs);"), []);
});
