import { useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createTapTracker, type TapPoint } from "../tapTracker";

type TapHandlers<T extends Element> = {
  onPointerDown: (event: ReactPointerEvent<T>) => void;
  onPointerMove: (event: ReactPointerEvent<T>) => void;
  onPointerUp: (event: ReactPointerEvent<T>) => void;
  onPointerCancel: (event: ReactPointerEvent<T>) => void;
};

export function useTap<T extends Element>(onTap: (point: TapPoint) => void): TapHandlers<T> {
  const [tracker] = useState(() => createTapTracker(window));
  useEffect(() => tracker.cancel, [tracker]);

  return {
    onPointerDown: tracker.down,
    onPointerMove: tracker.move,
    onPointerUp(event) {
      const point = tracker.up(event);
      if (point) onTap(point);
    },
    onPointerCancel: tracker.cancel,
  };
}
