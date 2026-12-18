import { expect, test } from "@playwright/test";

test("the app shell loads without console errors or horizontal scroll", async ({ page }, info) => {
  /** @type {string[]} */
  const problems = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(msg.text());
  });
  page.on("pageerror", (err) => problems.push(err.message));

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "鉄 Tetsu" })).toBeVisible();
  await expect(page.locator("body[data-ready=true]")).toBeAttached();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(problems).toEqual([]);

  await page.screenshot({ path: `test-results/smoke-${info.project.name}.png` });
});

test("health endpoint is served by the same origin", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ ok: true, version: "dev" });
});
