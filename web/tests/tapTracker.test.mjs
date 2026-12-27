import assert from "node:assert/strict";
import test from "node:test";
import { createTapTracker } from "../src/lib/tapTracker.ts";

const pointer = (clientX, clientY, overrides = {}) => ({
  pointerId: 1, isPrimary: true, button: 0, clientX, clientY, ...overrides,
});
const pressRoot = (root, pointerId) =>
  root.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId }));

test("a press with slight movement is a tap at the release point", () => {
  const tracker = createTapTracker(new EventTarget());
  tracker.down(pointer(50, 50));
  tracker.move(pointer(56, 50));
  assert.deepEqual(tracker.up(pointer(57, 50)), { x: 57, y: 50 });
});

test("a drag is not a tap, even when it returns to its start", () => {
  const tracker = createTapTracker(new EventTarget());
  tracker.down(pointer(50, 50));
  tracker.move(pointer(70, 50));
  assert.equal(tracker.up(pointer(50, 50)), null);
});

test("a second finger outside the tapped element voids the tap", () => {
  const root = new EventTarget();
  const tracker = createTapTracker(root);
  tracker.down(pointer(50, 50));
  pressRoot(root, 2);
  assert.equal(tracker.up(pointer(50, 50)), null);

  // The next single-finger press works again.
  tracker.down(pointer(50, 50));
  assert.deepEqual(tracker.up(pointer(50, 50)), { x: 50, y: 50 });
});

test("a second finger on the tapped element voids the tap", () => {
  const tracker = createTapTracker(new EventTarget());
  tracker.down(pointer(50, 50));
  tracker.down(pointer(90, 90, { pointerId: 2, isPrimary: false }));
  assert.equal(tracker.up(pointer(50, 50)), null);
});

test("cancelled presses and other mouse buttons are not taps", () => {
  const tracker = createTapTracker(new EventTarget());
  tracker.down(pointer(50, 50));
  tracker.cancel();
  assert.equal(tracker.up(pointer(50, 50)), null);
  tracker.down(pointer(50, 50, { button: 2 }));
  assert.equal(tracker.up(pointer(50, 50, { button: 2 })), null);
});
