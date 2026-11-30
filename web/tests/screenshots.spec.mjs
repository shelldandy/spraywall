import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";

const outputDir = path.resolve("test-results/showcase");
const wallId = "9a7f58d9-4b20-41ec-a9bc-ba1fa42505f9";
const routeId = "195a8afb-0d19-4bbf-b41f-f574647ed291";

async function waitForImage(image) {
  await expect.poll(() => image.evaluate((element) => element.naturalWidth)).toBeGreaterThan(0);
}

test("capture seeded desktop and mobile screens", async ({ page }) => {
  await mkdir(outputDir, { recursive: true });
  await page.goto("/login");
  await page.getByPlaceholder("Email").fill("admin@spraywall.test");
  await page.getByPlaceholder("Password").fill("spraywall");
  await page.getByRole("button", { name: "Log In" }).click();
  await expect(page).toHaveURL(/\/walls$/);

  await page.setViewportSize({ width: 1600, height: 1100 });
  await page.goto(`/routes/${routeId}?wallId=${wallId}`);
  await expect(page.getByRole("heading", { name: "Deadpointing with Goblins" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Climbs" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Muffin Edge/ })).toBeVisible();
  const routeImage = page.locator('main section[aria-label="Selected climb details"] [class*="imageContainer"] img');
  await waitForImage(routeImage);
  await expect.poll(() => page.locator('main section[aria-label="Selected climb details"] [class*="imageContainer"] svg [fill="none"][stroke]').count()).toBeGreaterThan(20);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(outputDir, "desktop-route.png"), animations: "disabled" });

  await page.setViewportSize({ width: 430, height: 932 });
  await page.goto("/walls");
  await expect(page.getByRole("heading", { name: "Spraywall" })).toBeVisible();
  await expect(page.locator("main ul li")).toHaveCount(4);
  await page.locator("main ul img").evaluateAll((images) => images.forEach((image) => { image.loading = "eager"; }));
  await expect.poll(() => page.locator("main ul img").evaluateAll((images) => images.filter((image) => image.naturalWidth > 0).length)).toBe(4);
  await page.screenshot({ path: path.join(outputDir, "phone-walls.png"), animations: "disabled" });

  await page.goto("/logbook");
  await expect(page.getByRole("heading", { name: "Logbook" })).toBeVisible();
  await expect(page.getByText("Calentamiento", { exact: true }).first()).toBeVisible();
  await expect.poll(() => page.locator("main ul li").count()).toBeGreaterThanOrEqual(3);
  await page.screenshot({ path: path.join(outputDir, "phone-logbook.png"), animations: "disabled" });

  await page.goto(`/walls/${wallId}/stats`);
  await expect(page.getByRole("heading", { name: "Wall holds" })).toBeVisible();
  await page.getByRole("heading", { name: "Wall holds" }).evaluate((heading) => heading.scrollIntoView({ block: "start" }));
  await page.evaluate(() => window.scrollBy(0, -110));
  const heatmapImage = page.locator('[class*="holdHeatmap"] img');
  await waitForImage(heatmapImage);
  await expect.poll(() => page.locator('[class*="holdHeatmap"] svg polygon, [class*="holdHeatmap"] svg rect').count()).toBeGreaterThan(100);
  await page.screenshot({ path: path.join(outputDir, "phone-wall-stats.png"), animations: "disabled" });
});
