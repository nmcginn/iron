import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { test } from "node:test";

// Budgets from CLAUDE.md priority 3 and PLAN § Testing strategy, uncompressed bytes.
// App JS has no size cap (decision 28).
const KB = 1024;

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
