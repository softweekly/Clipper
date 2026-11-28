import React from "react";
import type { Keyframe } from "../types/project";
import {
  beginHistoryTransaction,
  endHistoryTransaction,
  useProjectStore,
} from "../store/projectStore";
import { evaluateKeyframes } from "../utils/keyframes";

interface KeyframeCurveProps {
  clipId: string;
  property: string;
  keyframes: Keyframe[];
  duration: number;
  playheadTime: number;
  min: number;
  max: number;
  defaultValue: number;
  onAdd: (time: number, value: number) => void;
}

const WIDTH = 300;
const HEIGHT = 90;

/**
 * Interactive curve for one keyframed property.
 *
 * Points are draggable (time + value) and double-clicking empty space inserts a
 * keyframe. A history transaction wraps the drag so it undoes in one step.
 */
export const KeyframeCurve: React.FC<KeyframeCurveProps> = ({
  clipId,
  property,
  keyframes,
  duration,
  playheadTime,
  min,
  max,
  defaultValue,
  onAdd,
}) => {
  const { updateClipKeyframe } = useProjectStore();
  const svgRef = React.useRef<SVGSVGElement>(null);
  const dragTimeRef = React.useRef<number | null>(null);

  const valueToY = (value: number) => {
    const ratio = (value - min) / (max - min || 1);
    return HEIGHT - Math.max(0, Math.min(1, ratio)) * HEIGHT;
  };
  const yToValue = (y: number) => {
    const ratio = 1 - Math.max(0, Math.min(1, y / HEIGHT));
    return min + ratio * (max - min);
  };
  const timeToX = (time: number) => {
    if (duration <= 0) return 0;
    return Math.max(0, Math.min(1, time / duration)) * WIDTH;
  };
  const xToTime = (x: number) => {
    if (duration <= 0) return 0;
    return Math.max(0, Math.min(1, x / WIDTH)) * duration;
  };

  const pointFromEvent = (e: React.PointerEvent | React.MouseEvent) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { time: 0, value: min };
    const x = ((e.clientX - rect.left) / rect.width) * WIDTH;
    const y = ((e.clientY - rect.top) / rect.height) * HEIGHT;
    return { time: xToTime(x), value: yToValue(y) };
  };

  const curvePoints = React.useMemo(() => {
    if (duration <= 0) return "";
    const count = 80;
    return Array.from({ length: count + 1 }, (_, i) => {
      const t = (i / count) * duration;
      const value = evaluateKeyframes(keyframes, t) ?? defaultValue;
      return `${timeToX(t).toFixed(2)},${valueToY(value).toFixed(2)}`;
    }).join(" ");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyframes, duration, min, max, defaultValue]);

  const startDrag = (e: React.PointerEvent, keyframe: Keyframe) => {
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    dragTimeRef.current = keyframe.time;
    beginHistoryTransaction(`keyframe:${clipId}:${property}`);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (dragTimeRef.current === null) return;
    const { time, value } = pointFromEvent(e);
    const oldTime = dragTimeRef.current;
    updateClipKeyframe(clipId, property, oldTime, { time, value });
    dragTimeRef.current = time;
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (dragTimeRef.current === null) return;
    dragTimeRef.current = null;
    svgRef.current?.releasePointerCapture(e.pointerId);
    endHistoryTransaction();
  };

  return (
    <div className="rounded border border-[#2a2a2a] bg-[#0f0f0f] overflow-hidden">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full h-[90px] touch-none select-none"
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={(e) => {
          const { time, value } = pointFromEvent(e);
          onAdd(time, value);
        }}
      >
        {[0.25, 0.5, 0.75].map((ratio) => (
          <line
            key={ratio}
            x1={0}
            x2={WIDTH}
            y1={HEIGHT * ratio}
            y2={HEIGHT * ratio}
            stroke="#1f1f1f"
            strokeWidth={0.75}
          />
        ))}
        <line
          x1={timeToX(playheadTime)}
          x2={timeToX(playheadTime)}
          y1={0}
          y2={HEIGHT}
          stroke="#3b82f6"
          strokeWidth={1}
        />
        <polyline
          points={curvePoints}
          fill="none"
          stroke="#22c55e"
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
        />
        {keyframes.map((keyframe) => (
          <circle
            key={keyframe.time}
            cx={timeToX(keyframe.time)}
            cy={valueToY(keyframe.value)}
            r={4}
            fill={keyframe.interpolation === "hold" ? "#eab308" : "#22c55e"}
            stroke="#0f0f0f"
            strokeWidth={1}
            className="cursor-grab active:cursor-grabbing"
            onPointerDown={(e) => startDrag(e, keyframe)}
          />
        ))}
      </svg>
    </div>
  );
};
