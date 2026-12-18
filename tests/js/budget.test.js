import assert from "node:assert/strict";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// Budgets from CLAUDE.md priority 3 and PLAN § Testing strategy, uncompressed bytes.
const KB = 1024;

/** @param {string} dir @returns {number} */
function totalBytes(dir) {
  return readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sum + totalBytes(path);
    return entry.name.endsWith(".js") ? sum + statSync(path).size : sum;
  }, 0);
}

test("app JS stays within 60 KB", () => {
  const bytes = totalBytes("web/js");
  assert.ok(bytes <= 60 * KB, `web/js is ${bytes} bytes; the budget is ${60 * KB}`);
});

test("app CSS stays within 15 KB", (t) => {
  if (!existsSync("web/css/app.css")) return t.skip("no app.css yet");
  const bytes = statSync("web/css/app.css").size;
  assert.ok(bytes <= 15 * KB, `app.css is ${bytes} bytes; the budget is ${15 * KB}`);
});

test("exercise catalog stays within 200 KB", (t) => {
  const file = "web/data/exercises.json";
  if (!existsSync(file)) return t.skip("catalog arrives in M2");
  const bytes = statSync(file).size;
  assert.ok(bytes <= 200 * KB, `exercises.json is ${bytes} bytes; the budget is ${200 * KB}`);
});
