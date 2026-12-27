export type HoldHitShape = {
  kind: "kept" | "new" | "removed";
  bbox: { x: number; y: number; w: number; h: number };
  polygon: number[][] | null;
};

export type ScreenPoint = { x: number; y: number };
export type ScreenBox = { left: number; top: number; width: number; height: number };

type Candidate<T> = { hold: T; area: number; distance: number; contains: boolean };
type XY = { x: number; y: number };

function distanceToSegment(point: XY, start: XY, end: XY) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0
    ? 0
    : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

function getCandidate<T extends HoldHitShape>(hold: T, point: XY, box: ScreenBox): Candidate<T> {
  const points = hold.polygon && hold.polygon.length >= 3
    ? hold.polygon.map(([x, y]) => ({ x: x * box.width, y: y * box.height }))
    : [
        { x: hold.bbox.x * box.width, y: hold.bbox.y * box.height },
        { x: (hold.bbox.x + hold.bbox.w) * box.width, y: hold.bbox.y * box.height },
        { x: (hold.bbox.x + hold.bbox.w) * box.width, y: (hold.bbox.y + hold.bbox.h) * box.height },
        { x: hold.bbox.x * box.width, y: (hold.bbox.y + hold.bbox.h) * box.height },
      ];

  let area = 0;
  let distance = Number.POSITIVE_INFINITY;
  let inside = false;

  for (let index = 0; index < points.length; index++) {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    area += start.x * end.y - end.x * start.y;
    distance = Math.min(distance, distanceToSegment(point, start, end));

    if ((start.y > point.y) !== (end.y > point.y)) {
      const crossingX = start.x + ((point.y - start.y) * (end.x - start.x)) / (end.y - start.y);
      if (point.x < crossingX) inside = !inside;
    }
  }

  const contains = inside || distance < 0.001;
  return { hold, area: Math.abs(area) / 2, distance: contains ? 0 : distance, contains };
}

function smallest<T>(candidates: Candidate<T>[]) {
  return candidates.reduce((smallest, candidate) => candidate.area < smallest.area ? candidate : smallest);
}

function chooseContaining<T extends HoldHitShape>(candidates: Candidate<T>[]) {
  const removed = candidates.filter(({ hold }) => hold.kind === "removed");
  const other = candidates.filter(({ hold }) => hold.kind !== "removed");
  if (!removed.length) return smallest(other).hold;
  if (!other.length) return smallest(removed).hold;

  const smallestOther = smallest(other);
  const smallestRemoved = smallest(removed);
  return smallestRemoved.area * 2 < smallestOther.area ? smallestRemoved.hold : smallestOther.hold;
}

/** Pick the best hold under a screen point; tolerance remains measured in CSS pixels at any zoom. */
export function pickHold<T extends HoldHitShape>(
  holds: readonly T[],
  point: ScreenPoint,
  box: ScreenBox,
  tolerancePx = 12,
): T | null {
  if (!holds.length || box.width <= 0 || box.height <= 0) return null;

  const localPoint = { x: point.x - box.left, y: point.y - box.top };
  const candidates = holds.map((hold) => getCandidate(hold, localPoint, box));
  const containing = candidates.filter(({ contains }) => contains);
  if (containing.length) return chooseContaining(containing);

  const nearestDistance = Math.min(...candidates.map(({ distance }) => distance));
  if (nearestDistance > tolerancePx) return null;
  return chooseContaining(candidates.filter(({ distance }) => distance === nearestDistance));
}
