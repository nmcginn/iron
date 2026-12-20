// Usage: node tools/write-config.mjs <tofu-outputs.json> <app-domain>  > web/config.js
// Used by .github/workflows/deploy.yml. Exits non-zero, writing nothing, if an output is missing.
import { readFileSync } from "node:fs";
import { renderConfig } from "./write-config-lib.mjs";

const [outputsPath, domainName] = process.argv.slice(2);
if (!outputsPath || !domainName) {
  console.error(
    "Usage: node tools/write-config.mjs <tofu-outputs.json> <app-domain> > web/config.js",
  );
  process.exit(2);
}

try {
  process.stdout.write(renderConfig(JSON.parse(readFileSync(outputsPath, "utf8")), domainName));
} catch (err) {
  console.error(`write-config: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
