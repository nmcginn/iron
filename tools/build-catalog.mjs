#!/usr/bin/env node
// Usage: node tools/build-catalog.mjs <path-to-exercises-dataset-clone>
// Reads ONLY data/exercises.json. The dataset's images/ and videos/ are © Gym visual and not
// licensed to us; this script never opens them (CLAUDE.md guardrail).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildCatalog, formatCatalog, formatInstructions } from "./catalog-lib.mjs";

const datasetDir = process.argv[2];
if (!datasetDir) {
  console.error("Usage: node tools/build-catalog.mjs <path-to-exercises-dataset-clone>");
  process.exit(2);
}

const raw = JSON.parse(readFileSync(join(datasetDir, "data", "exercises.json"), "utf8"));
const { catalog, instructions } = buildCatalog(raw);
writeFileSync("web/data/exercises.json", formatCatalog(catalog));
writeFileSync("web/data/instructions.json", formatInstructions(instructions));
console.log(`Wrote ${catalog.exercises.length} exercises from ${raw.length} dataset entries.`);
