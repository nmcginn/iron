import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAuth } from "../../web/js/io/auth.js";
import { renderConfig } from "../../tools/write-config-lib.mjs";

// Shaped like `tofu output -json` for infra/app (extra outputs included, as a real run has them).
const OUTPUTS = {
  api_endpoint: {
    value: "https://abc123.execute-api.us-east-1.amazonaws.com",
    type: "string",
    sensitive: false,
  },
  cognito_domain: {
    value: "tetsu-1a2b3c4d.auth.us-east-1.amazoncognito.com",
    type: "string",
    sensitive: false,
  },
  user_pool_client_id: { value: "7abcdefghijklmnopqrstuvwxy", type: "string", sensitive: false },
  web_bucket: { value: "tetsu-web-123456789012", type: "string", sensitive: false },
};

/** Loads the rendered text as the ES module the browser would load.
 * @param {string} text */
async function load(text) {
  return (await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`))
    .default;
}

test("the config is a valid ES module with the shape io/auth.js reads", async () => {
  const config = await load(renderConfig(OUTPUTS, "tetsu.example.com"));
  assert.deepEqual(config, {
    apiBase: "/api",
    auth: {
      mode: "cognito",
      domain: "tetsu-1a2b3c4d.auth.us-east-1.amazoncognito.com",
      clientId: "7abcdefghijklmnopqrstuvwxy",
      redirectUri: "https://tetsu.example.com/",
    },
  });
});

test("the redirect URI ends in a slash, as the app client's callback_urls do", async () => {
  const config = await load(renderConfig(OUTPUTS, "tetsu.example.com"));
  assert.ok(config.auth.redirectUri.endsWith("/"));
});

test("the generated config sends sign-in to the Cognito domain with the app's redirect", async () => {
  const config = await load(renderConfig(OUTPUTS, "tetsu.example.com"));
  /** @type {string[]} */
  const sent = [];
  const auth = createAuth({
    config,
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    randomBytes: (n) => new Uint8Array(n).fill(7),
    sha256: async () => new Uint8Array(32),
    goTo: (url) => sent.push(url),
  });
  await auth.signIn();
  const url = new URL(sent[0]);
  assert.equal(url.host, "tetsu-1a2b3c4d.auth.us-east-1.amazoncognito.com");
  assert.equal(url.searchParams.get("client_id"), "7abcdefghijklmnopqrstuvwxy");
  assert.equal(url.searchParams.get("redirect_uri"), "https://tetsu.example.com/");
});

for (const name of ["cognito_domain", "user_pool_client_id"]) {
  test(`a missing ${name} output fails loudly and names it`, () => {
    const rest = /** @type {Record<string, unknown>} */ ({ ...OUTPUTS });
    delete rest[name];
    assert.throws(() => renderConfig(rest, "tetsu.example.com"), new RegExp(name));
  });

  test(`an empty ${name} output fails loudly`, () => {
    const outputs = { ...OUTPUTS, [name]: { value: "  ", type: "string", sensitive: false } };
    assert.throws(() => renderConfig(outputs, "tetsu.example.com"), new RegExp(name));
  });
}

test("outputs that are not an object fail rather than writing a half config", () => {
  assert.throws(() => renderConfig(null, "tetsu.example.com"), /cognito_domain/);
  assert.throws(() => renderConfig([], "tetsu.example.com"), /cognito_domain/);
});

test("a Cognito domain that is not a Cognito host is rejected", () => {
  const outputs = { ...OUTPUTS, cognito_domain: { value: "evil.example.com" } };
  assert.throws(() => renderConfig(outputs, "tetsu.example.com"), /not a Cognito host/);
});

for (const bad of ["", "   ", "https://tetsu.example.com", "tetsu.example.com/app", "localhost"]) {
  test(`the app domain ${JSON.stringify(bad)} is rejected with a hint about DOMAIN_NAME`, () => {
    assert.throws(() => renderConfig(OUTPUTS, bad), /DOMAIN_NAME/);
  });
}

test("the CLI writes the config to stdout, and exits non-zero with nothing on stdout when an output is missing", () => {
  const dir = mkdtempSync(join(tmpdir(), "write-config-"));
  const good = join(dir, "good.json");
  const bad = join(dir, "bad.json");
  writeFileSync(good, JSON.stringify(OUTPUTS));
  writeFileSync(bad, JSON.stringify({ cognito_domain: OUTPUTS.cognito_domain }));

  const out = execFileSync("node", ["tools/write-config.mjs", good, "tetsu.example.com"], {
    encoding: "utf8",
  });
  assert.match(out, /^\/\/ Written by tools\/write-config\.mjs/);
  assert.match(out, /"mode": "cognito"/);

  const failed = spawnSync("node", ["tools/write-config.mjs", bad, "tetsu.example.com"], {
    encoding: "utf8",
  });
  assert.notEqual(failed.status, 0);
  assert.equal(failed.stdout, "");
  assert.match(failed.stderr, /user_pool_client_id/);

  assert.equal(spawnSync("node", ["tools/write-config.mjs"]).status, 2);
});

test("the committed web/config.js stays the dev default, so deploy output is never committed", () => {
  assert.match(readFileSync("web/config.js", "utf8"), /mode: "dev"/);
});
