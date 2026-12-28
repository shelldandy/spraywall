import assert from "node:assert/strict";
import test from "node:test";
import { pickHold } from "../src/lib/holdHitTest.ts";

const box = { left: 0, top: 0, width: 100, height: 100 };
const hold = (id, kind, bbox, polygon = null) => ({ id, kind, bbox, polygon });

test("the smallest containing hold wins", () => {
  const holds = [
    hold("large", "new", { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }),
    hold("small", "kept", { x: 0.45, y: 0.45, w: 0.1, h: 0.1 }),
  ];

  assert.equal(pickHold(holds, { x: 50, y: 50 }, box)?.id, "small");
});

test("concave polygons exclude points in their notches", () => {
  const holds = [hold("concave", "new", { x: 0.1, y: 0.1, w: 0.7, h: 0.7 }, [
    [0.1, 0.1], [0.8, 0.1], [0.8, 0.3], [0.3, 0.3], [0.3, 0.8], [0.1, 0.8],
  ])];

  assert.equal(pickHold(holds, { x: 50, y: 50 }, box, 0), null);
  assert.equal(pickHold(holds, { x: 20, y: 50 }, box, 0)?.id, "concave");
});

test("a near miss picks the closest hold edge within tolerance", () => {
  const holds = [
    hold("near", "new", { x: 0.2, y: 0.2, w: 0.2, h: 0.2 }),
    hold("farther", "kept", { x: 0.6, y: 0.2, w: 0.2, h: 0.2 }),
  ];

  assert.equal(pickHold(holds, { x: 47, y: 30 }, box, 8)?.id, "near");
  assert.equal(pickHold(holds, { x: 49, y: 30 }, box, 8), null);
});

test("removed holds win only when less than half the competing area", () => {
  const largeRemoved = hold("removed", "removed", { x: 0.3, y: 0.3, w: 0.25, h: 0.25 });
  const newHold = hold("new", "new", { x: 0.25, y: 0.25, w: 0.3, h: 0.3 });
  assert.equal(pickHold([largeRemoved, newHold], { x: 40, y: 40 }, box)?.id, "new");

  const smallRemoved = hold("removed-small", "removed", { x: 0.1, y: 0.1, w: 0.1, h: 0.1 });
  const largeNew = hold("new-large", "new", { x: 0, y: 0, w: 0.5, h: 0.5 });
  assert.equal(pickHold([smallRemoved, largeNew], { x: 15, y: 15 }, box)?.id, "removed-small");
});

test("bbox is used when a hold has no polygon", () => {
  const holds = [hold("bbox", "kept", { x: 0.2, y: 0.3, w: 0.2, h: 0.1 })];
  assert.equal(pickHold(holds, { x: 30, y: 35 }, box)?.id, "bbox");
});

test("the hit tolerance stays in screen pixels when zoomed", () => {
  const holds = [hold("zoomed", "new", { x: 0.2, y: 0.2, w: 0.2, h: 0.2 })];
  const zoomedBox = { left: 20, top: 30, width: 500, height: 500 };

  assert.equal(pickHold(holds, { x: 231, y: 180 }, zoomedBox)?.id, "zoomed");
  assert.equal(pickHold(holds, { x: 233, y: 180 }, zoomedBox), null);
});
