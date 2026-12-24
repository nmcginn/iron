// Usage: node tools/render-icons.mjs   (or `make icons`)
// Renders web/icons/icon.svg to the committed PNGs. Run it after changing the SVG.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const DIR = new URL("../web/icons/", import.meta.url);

// `any` keeps the SVG's rounded corners. The other two are cropped by the phone, so they need a
// full square of background, and Android may cut a maskable icon down to its middle 80%.
const ICONS = [
  { file: "icon-192.png", size: 192, square: false, scale: 1 },
  { file: "icon-512.png", size: 512, square: false, scale: 1 },
  { file: "icon-512-maskable.png", size: 512, square: true, scale: 0.9 },
  { file: "apple-touch-icon.png", size: 180, square: true, scale: 1 },
];

const svg = readFileSync(new URL("icon.svg", DIR), "utf8");
const background = svg.match(/<rect[^>]*fill="(#[0-9a-f]{6})"/)?.[1];
if (!background) throw new Error("icon.svg has no background <rect> with a fill colour");

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
});
try {
  for (const { file, size, square, scale } of ICONS) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    await page.setContent(
      `<body style="margin:0;display:grid;place-items:center;height:100vh;background:${square ? background : "transparent"}">
        <img src="${src}" width="${size * scale}" height="${size * scale}">
      </body>`,
    );
    await page.locator("img").evaluate((img) => /** @type {HTMLImageElement} */ (img).decode());
    writeFileSync(new URL(file, DIR), await page.screenshot({ omitBackground: !square }));
    await page.close();
    console.log(`web/icons/${file} (${size}x${size})`);
  }
} finally {
  await browser.close();
}
