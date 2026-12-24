// Usage: node tools/write-version.mjs <version>
// Stamps web/js/core/version.js and web/sw.js in place. Used by .github/workflows/deploy.yml.
// To try the installed app locally: stamp any version, `make run`, then `git checkout web`.
import { readFileSync, writeFileSync } from "node:fs";
import { stampVersion, VERSIONED_FILES } from "./write-version-lib.mjs";

const [version] = process.argv.slice(2);
if (!version) {
  console.error("Usage: node tools/write-version.mjs <version>");
  process.exit(2);
}

try {
  // Stamp both before writing either, so a failure leaves web/ as it was.
  const stamped = VERSIONED_FILES.map((file) => {
    const url = new URL(`../web/${file}`, import.meta.url);
    return { url, text: stampVersion(readFileSync(url, "utf8"), version) };
  });
  for (const { url, text } of stamped) writeFileSync(url, text);
} catch (err) {
  console.error(`write-version: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
