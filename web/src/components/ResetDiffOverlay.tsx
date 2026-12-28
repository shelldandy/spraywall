import { useRef } from "react";
import type { ResetDiff } from "../lib/api/types";
import { pickHold } from "../lib/holdHitTest";
import { useTap } from "../lib/hooks/useTap";
import styles from "./ResetDiffOverlay.module.css";
import { resetHoldColors, type HoldColor } from "./resetHoldColors";

interface ResetDiffOverlayProps {
  diff: ResetDiff;
  aspectRatio: number;
  selected: { kind: HoldColor; id: string } | null;
  onSelect: (kind: HoldColor, holdId: string, oldHoldId?: string) => void;
}

type HoldShape = {
  id: string;
  kind: HoldColor;
  oldHoldId?: string;
  bbox: { x: number; y: number; w: number; h: number };
  polygon: number[][] | null;
};

/** Diff marks share HoldOverlay's normalized image coordinates and letterboxed viewBox. */
export default function ResetDiffOverlay({ diff, aspectRatio, selected, onSelect }: ResetDiffOverlayProps) {
  const width = aspectRatio > 0 ? aspectRatio : 1;
  const holds: HoldShape[] = [
    ...diff.removed_holds.map((hold) => ({
      ...hold,
      id: hold.old_hold_id,
      kind: "removed" as const,
    })),
    ...diff.new_holds.map((hold) => ({
      ...hold,
      kind: hold.matched_old_hold_id ? "kept" as const : "new" as const,
      oldHoldId: hold.matched_old_hold_id ?? undefined,
    })),
  ];
  const svgRef = useRef<SVGSVGElement>(null);
  const handleTap = ({ x, y }: { x: number; y: number }) => {
    const svg = svgRef.current;
    if (!svg) return;
    const hold = pickHold(holds, { x, y }, svg.getBoundingClientRect());
    if (hold) onSelect(hold.kind, hold.id, hold.oldHoldId);
  };
  const tapHandlers = useTap<SVGSVGElement>(handleTap);

  const renderHold = (hold: HoldShape) => {
    const colorStyle = resetHoldColors[hold.kind];
    const shapeProps = {
      fill: colorStyle.fill,
      stroke: selected?.kind === hold.kind && selected.id === hold.id ? "#fff" : colorStyle.stroke,
      strokeWidth: 2,
      ...(hold.kind === "removed" ? { strokeDasharray: "6 4" } : {}),
      vectorEffect: "non-scaling-stroke" as const,
      style: { cursor: "pointer" },
    };

    if (hold.polygon?.length) {
      const points = hold.polygon.map(([x, y]) => `${x * width},${y}`).join(" ");
      return <polygon key={`${hold.kind}-${hold.id}`} points={points} {...shapeProps} />;
    }

    return (
      <rect
        key={`${hold.kind}-${hold.id}`}
        x={hold.bbox.x * width}
        y={hold.bbox.y}
        width={hold.bbox.w * width}
        height={hold.bbox.h}
        {...shapeProps}
      />
    );
  };

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${width} 1`}
      preserveAspectRatio="xMidYMid meet"
      className={styles.overlay}
      {...tapHandlers}
    >
      {/* New holds stay above removed holds visually; hit testing preserves this unless removed is much smaller. */}
      {holds.map(renderHold)}
    </svg>
  );
}
