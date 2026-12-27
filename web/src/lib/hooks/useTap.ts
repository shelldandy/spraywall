import { useRef, type PointerEvent as ReactPointerEvent } from "react";

export type TapPoint = { x: number; y: number };

type TapHandlers<T extends Element> = {
  onPointerDown: (event: ReactPointerEvent<T>) => void;
  onPointerMove: (event: ReactPointerEvent<T>) => void;
  onPointerUp: (event: ReactPointerEvent<T>) => void;
  onPointerCancel: (event: ReactPointerEvent<T>) => void;
};

export function useTap<T extends Element>(onTap: (point: TapPoint) => void): TapHandlers<T> {
  const start = useRef<{ pointerId: number; x: number; y: number } | null>(null);

  return {
    onPointerDown(event) {
      if (!event.isPrimary) {
        start.current = null;
        return;
      }
      if (event.button !== 0) return;
      start.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    },
    onPointerMove(event) {
      const pointer = start.current;
      if (pointer?.pointerId === event.pointerId && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 10) {
        start.current = null;
      }
    },
    onPointerUp(event) {
      const pointer = start.current;
      start.current = null;
      if (
        pointer?.pointerId === event.pointerId &&
        event.isPrimary &&
        event.button === 0 &&
        Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) <= 10
      ) {
        onTap({ x: event.clientX, y: event.clientY });
      }
    },
    onPointerCancel(event) {
      if (start.current?.pointerId === event.pointerId) start.current = null;
    },
  };
}
