export type TapPoint = { x: number; y: number };

export type TapPointer = {
  pointerId: number;
  isPrimary: boolean;
  button: number;
  clientX: number;
  clientY: number;
};

const MAX_TAP_MOVEMENT_PX = 10;

/**
 * Recognises a single-pointer tap. While one is in progress it also watches `root` for other
 * pointers, because the second finger of a pinch can land outside the element being tapped.
 */
export function createTapTracker(root: EventTarget) {
  let start: { pointerId: number; x: number; y: number } | null = null;

  const cancel = () => {
    start = null;
    root.removeEventListener("pointerdown", handleRootPointerDown, true);
  };
  const handleRootPointerDown = (event: Event) => {
    if ((event as PointerEvent).pointerId !== start?.pointerId) cancel();
  };
  const movedTooFar = (event: TapPointer) =>
    start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > MAX_TAP_MOVEMENT_PX;

  return {
    cancel,
    down(event: TapPointer) {
      cancel();
      if (!event.isPrimary || event.button !== 0) return;
      start = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      root.addEventListener("pointerdown", handleRootPointerDown, true);
    },
    move(event: TapPointer) {
      if (event.pointerId === start?.pointerId && movedTooFar(event)) cancel();
    },
    /** Returns the tapped point, or null when the gesture was not a tap. */
    up(event: TapPointer): TapPoint | null {
      if (event.pointerId !== start?.pointerId) return null;
      const isTap = event.button === 0 && !movedTooFar(event);
      cancel();
      return isTap ? { x: event.clientX, y: event.clientY } : null;
    },
  };
}
