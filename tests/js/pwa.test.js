import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { stampVersion, VERSIONED_FILES } from "../../tools/write-version-lib.mjs";
import { THEMES } from "./theme-colors.js";

const read = (/** @type {string} */ p) => readFileSync(join("web", p), "utf8");
const sw = read("sw.js");
const html = read("index.html");
const css = read("css/app.css");
const manifest = JSON.parse(read("manifest.webmanifest"));

/** @param {string} dir @returns {string[]} every file, relative to web/ */
function filesIn(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesIn(path) : [relative("web", path).replaceAll("\\", "/")];
  });
}

/** Width and height from a PNG's IHDR chunk. @param {string} path */
function pngSize(path) {
  const bytes = readFileSync(join("web", path));
  assert.equal(bytes.subarray(1, 4).toString("latin1"), "PNG", `${path} is not a PNG`);
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

test("the service worker saves every file in web/, so a new module can't be forgotten", () => {
  const list = sw.match(/const PRECACHE = \[([\s\S]*?)\];/)?.[1] ?? "";
  const saved = [...list.matchAll(/^\s*"([^"]+)",/gm)].map((m) => m[1]);
  // "./" is index.html, which is only ever opened as the site's root. sw.js is kept by the browser.
  const served = filesIn("web").filter((f) => f !== "sw.js" && !/(^|\/)\./.test(f));
  assert.deepEqual(
    [...saved].sort(),
    served.map((f) => (f === "index.html" ? "./" : f)).sort(),
    "add or remove the file in PRECACHE in web/sw.js",
  );
});

test("the service worker imports nothing, so it alone decides when a release is installed", () => {
  assert.doesNotMatch(sw, /^\s*import\b|\bimportScripts\s*\(|\bimport\s*\(/m);
});

test("the manifest has everything a phone needs to install the app", () => {
  assert.equal(manifest.name, "Tetsu");
  assert.equal(manifest.short_name, "Tetsu");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  // It takes only one of each, so the splash screen is dark in both themes.
  assert.equal(manifest.theme_color, THEMES.dark.bg);
  assert.equal(manifest.background_color, THEMES.dark.bg);
  assert.ok(html.includes('<link rel="manifest" href="manifest.webmanifest">'));
});

test("the browser's own bar is the colour of the page, in both themes", () => {
  // The page a shared link opens first has its own copy of the colours: it is up for a moment.
  const linkPage = readFileSync("crates/tetsu-api/src/preview.rs", "utf8");
  for (const [scheme, { bg, text }] of Object.entries(THEMES)) {
    const tag = `<meta name="theme-color" content="${bg}" media="(prefers-color-scheme: ${scheme})">`;
    assert.ok(html.includes(tag), tag);
    assert.ok(linkPage.includes(tag), tag);
    const look = `background: ${bg}; color: ${text}`;
    assert.ok(linkPage.includes(look), `preview.rs has no "${look}"`);
  }
  assert.equal(html.match(/name="theme-color"/g)?.length, 2);
});

test("the manifest's icons exist at the sizes it declares, one of them maskable", () => {
  const icons = /** @type {{src: string, sizes: string, type: string, purpose: string}[]} */ (
    manifest.icons
  );
  assert.deepEqual(
    icons.map((i) => `${i.sizes} ${i.purpose}`),
    ["192x192 any", "512x512 any", "512x512 maskable"],
  );
  for (const icon of icons) {
    assert.equal(icon.type, "image/png");
    assert.equal(pngSize(icon.src), icon.sizes, icon.src);
  }
});

test("an iPhone gets its own icon, with no transparency for it to fill with black", () => {
  const path = html.match(/<link rel="apple-touch-icon" href="([^"]+)">/)?.[1] ?? "";
  assert.equal(pngSize(path), "180x180");
  const colourType = readFileSync(join("web", path))[25];
  assert.equal(colourType, 2, "expected RGB without alpha");
});

test("the icon is drawn only in the app's own colours", () => {
  const palette = new Set(css.match(/:root\s*\{[^}]*\}/)?.[0].match(/#[0-9a-f]{6}/g));
  const used = read("icons/icon.svg").match(/#[0-9a-f]{3,8}\b/gi) ?? [];
  assert.ok(used.length > 0);
  for (const colour of used) assert.ok(palette.has(colour), `${colour} is not in app.css`);
});

test("a deploy stamps its commit and its date into both files that carry the version", () => {
  const sha = "2026-12-25-71e110e0c1b2a39485766554433221100ffeedda";
  const [version, worker] = VERSIONED_FILES.map((f) => stampVersion(read(f), sha));
  assert.match(version ?? "", new RegExp(`^export const APP_VERSION = "${sha}";$`, "m"));
  assert.match(worker ?? "", new RegExp(`^const VERSION = "${sha}";`, "m"));
  // Nothing but the version changed.
  assert.equal(worker?.replace(sha, "dev"), sw);
});

test("a date and either length of commit id fit: this repository's are 64 characters", () => {
  for (const length of [40, 64]) {
    const version = `2026-12-25-${"a".repeat(length)}`;
    assert.ok(stampVersion(sw, version).includes(`const VERSION = "${version}";`));
  }
  assert.throws(() => stampVersion(sw, "a".repeat(100)), /not a usable version/);
});

test("a deploy stops rather than publish a file it could not stamp", () => {
  const once = stampVersion(sw, "abc123");
  assert.throws(() => stampVersion(once, "def456"), /already stamped/);
  assert.throws(() => stampVersion("const other = 1;", "abc123"), /exactly one/);
  assert.throws(() => stampVersion(sw, ""), /not a usable version/);
  assert.throws(() => stampVersion(sw, 'x"; alert(1); "'), /not a usable version/);
  // "dev" would ship an app that never works offline.
  assert.throws(() => stampVersion(sw, "dev"), /not a usable version/);
});
