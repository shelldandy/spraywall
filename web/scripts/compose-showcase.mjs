import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const captures = [
  { name: "desktop-route.png", width: 1600, height: 1100 },
  { name: "phone-walls.png", width: 430, height: 932, label: "Walls" },
  { name: "phone-logbook.png", width: 430, height: 932, label: "Logbook" },
  { name: "phone-wall-stats.png", width: 430, height: 932, label: "Wall stats" },
];
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const defaultScreenshotsDir = path.join(rootDir, "web/test-results/showcase");
const defaultOutputPath = path.join(rootDir, "docs/screenshots/showcase.png");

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
html, body { margin: 0; width: 1900px; height: 1460px; overflow: hidden; }
body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #f7f3ff; }
.canvas { position: relative; width: 1900px; height: 1460px; overflow: hidden; background: radial-gradient(ellipse at 22% 77%, #28213a 0, #17131f 39%, #101116 78%); }
header { position: absolute; top: 42px; left: 0; width: 100%; text-align: center; }
.eyebrow { margin: 0 0 8px; color: #00e5ff; font-size: 15px; font-weight: 750; letter-spacing: .17em; text-transform: uppercase; }
h1 { margin: 0; font-size: 45px; line-height: 1.15; letter-spacing: -.035em; }
.subtitle { margin: 9px 0 0; color: #c1b9ce; font-size: 19px; }
.desktop { position: absolute; z-index: 1; top: 166px; left: 58px; width: 1550px; padding: 5px; border: 1px solid #484351; border-radius: 20px; background: #09090b; box-shadow: 0 26px 90px #0009; }
.desktop img { display: block; width: 100%; height: auto; border-radius: 14px; }
.phone { position: absolute; z-index: 2; width: 294px; padding: 8px; overflow: visible; border: 1px solid #52515c; border-radius: 36px; background: #101116; box-shadow: 0 18px 55px #000b; }
.phone img { display: block; width: 100%; height: auto; border-radius: 27px; }
.phone p { position: absolute; top: -39px; left: 4px; margin: 0; padding: 6px 12px; border: 1px solid #51485e; border-radius: 999px; background: #21182f; color: #f7f3ff; font-size: 14px; font-weight: 700; }
.phone-0 { top: 735px; left: 850px; }
.phone-1 { top: 790px; left: 1175px; }
.phone-2 { top: 735px; left: 1500px; }
</style></head><body><main class="canvas">
<header><p class="eyebrow">Spraywall</p><h1>Your walls. Your climbs.</h1><p class="subtitle">A closer look at the app, on desktop and mobile.</p></header>
<figure class="desktop"><img src="data:image/png;base64,${desktop.data}" alt="Climb details and highlighted holds on desktop"></figure>
${phones.map((phone, index) => `<figure class="phone phone-${index}"><p>${phone.label}</p><img src="data:image/png;base64,${phone.data}" alt="${phone.label} screen on mobile"></figure>`).join("\n")}
</main></body></html>`;
}

export async function composeShowcase({ screenshotsDir = defaultScreenshotsDir, outputPath = defaultOutputPath } = {}) {
  const images = await Promise.all(captures.map((capture) => readCapture(screenshotsDir, capture)));
  const temporaryPath = `${outputPath}.${randomUUID()}.tmp.png`;
  await mkdir(path.dirname(outputPath), { recursive: true });

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1900, height: 1460 }, deviceScaleFactor: 1 });
    await page.setContent(pageMarkup(images));
    await page.evaluate(() => Promise.all(Array.from(document.images, (image) => image.decode())));
    await page.screenshot({ path: temporaryPath, animations: "disabled" });
    await rename(temporaryPath, outputPath);
  } finally {
    await browser.close();
    await rm(temporaryPath, { force: true });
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
