import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { composeShowcase } from "../scripts/compose-showcase.mjs";

test("a missing capture leaves the existing showcase untouched", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "spraywall-showcase-"));
  const screenshotsDir = path.join(directory, "raw");
  const outputPath = path.join(directory, "showcase.png");
  const existing = Buffer.from("existing showcase");
  await mkdir(screenshotsDir);
  await writeFile(outputPath, existing);

  try {
    await assert.rejects(composeShowcase({ screenshotsDir, outputPath }), /Missing screenshot .*desktop-route\.png/);
    assert.deepEqual(await readFile(outputPath), existing);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
