import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const captures = [
  { name: "desktop-route.png", width: 1600, height: 1100 },
  { name: "phone-walls.png", width: 430, height: 932 },
  { name: "phone-logbook.png", width: 430, height: 932 },
  { name: "phone-wall-stats.png", width: 430, height: 932 },
];
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const defaultScreenshotsDir = path.join(rootDir, "web/test-results/showcase");
const defaultOutputPath = path.join(rootDir, "docs/screenshots/showcase.png");
const marketingImagePath = path.join(rootDir, "marketing/assets/showcase.png");

async function readCapture(directory, capture) {
  const file = path.join(directory, capture.name);
  let image;
  try {
    image = await readFile(file);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`Missing screenshot ${file}; run the Playwright capture test first.`);
    throw error;
  }

  if (image.length < 24 || !image.subarray(0, 8).equals(signature) || image.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error(`Invalid PNG screenshot: ${file}`);
  }
  const width = image.readUInt32BE(16);
  const height = image.readUInt32BE(20);
  if (width !== capture.width || height !== capture.height) {
    throw new Error(`Unexpected dimensions for ${file}: ${width}x${height} (expected ${capture.width}x${capture.height})`);
  }
  return { ...capture, data: image.toString("base64") };
}

function pageMarkup(images) {
  const [desktop, ...phones] = images;
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
* { box-sizing: border-box; }
html, body { margin: 0; width: 1860px; height: 1370px; overflow: hidden; background: transparent; }
.canvas { position: relative; width: 1860px; height: 1370px; overflow: hidden; }
.desktop { position: absolute; z-index: 1; top: 30px; left: 40px; width: 1550px; margin: 0; border-radius: 18px; }
.phone { position: absolute; z-index: 2; width: 294px; margin: 0; border-radius: 28px; }
.phone-0 { top: 640px; left: 890px; }
.phone-1 { top: 690px; left: 1195px; }
.phone-2 { top: 640px; left: 1500px; }
</style></head><body><main class="canvas">
<img class="desktop" src="data:image/png;base64,${desktop.data}" alt="Climb details and highlighted holds on desktop">
${phones.map((phone, index) => `<img class="phone phone-${index}" src="data:image/png;base64,${phone.data}" alt="Mobile ${["walls", "logbook", "wall stats"][index]} screen">`).join("\n")}
</main></body></html>`;
}

export async function composeShowcase({ screenshotsDir = defaultScreenshotsDir, outputPath = defaultOutputPath } = {}) {
  const images = [];
  for (const capture of captures) images.push(await readCapture(screenshotsDir, capture));
  const temporaryPath = `${outputPath}.${randomUUID()}.tmp.png`;
  const marketingTemporaryPath = `${marketingImagePath}.${randomUUID()}.tmp.png`;
  await mkdir(path.dirname(outputPath), { recursive: true });

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1860, height: 1370 }, deviceScaleFactor: 1 });
    await page.setContent(pageMarkup(images));
    await page.evaluate(() => Promise.all(Array.from(document.images, (image) => image.decode())));
    await page.screenshot({ path: temporaryPath, animations: "disabled", omitBackground: true });
    await copyFile(temporaryPath, marketingTemporaryPath);
    await rename(temporaryPath, outputPath);
    await rename(marketingTemporaryPath, marketingImagePath);
  } finally {
    await browser.close();
    await rm(temporaryPath, { force: true });
    await rm(marketingTemporaryPath, { force: true });
  }
  return outputPath;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(`Wrote ${await composeShowcase()}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
