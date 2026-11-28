import React from "react";
import type { KeyframeInterpolation, SpeedPoint } from "../types/project";
import {
  beginHistoryTransaction,
  endHistoryTransaction,
} from "../store/projectStore";
import {
  SPEED_MAX,
  SPEED_MIN,
  normalizeSpeedCurve,
  sortSpeedPoints,
  speedEasing,
} from "../lib/speedCurve";

interface SpeedCurveEditorProps {
  clipId: string;
  points: SpeedPoint[];
  duration: number;
  playheadTime: number;
  onChange: (points: SpeedPoint[]) => void;
}

const WIDTH = 300;
const HEIGHT = 110;
const PAD = 6;
const LOG_MIN = Math.log2(SPEED_MIN);
const LOG_MAX = Math.log2(SPEED_MAX);

const INTERPOLATIONS: { value: KeyframeInterpolation; label: string }[] = [
  { value: "linear", label: "Linear" },
  { value: "ease", label: "Ease" },
  { value: "ease-in", label: "Ease in" },
  { value: "ease-out", label: "Ease out" },
  { value: "hold", label: "Hold" },
  { value: "bezier", label: "Bezier" },
];

const SPEED_GUIDES = [0.125, 0.25, 0.5, 1, 2, 4, 8];

export const SpeedCurveEditor: React.FC<SpeedCurveEditorProps> = ({
  clipId,
  points,
  duration,
  playheadTime,
  onChange,
}) => {
  const svgRef = React.useRef<SVGSVGElement>(null);
  const dragTimeRef = React.useRef<number | null>(null);
  const [selectedTime, setSelectedTime] = React.useState<number | null>(null);
  const [hover, setHover] = React.useState<{ time: number; speed: number } | null>(null);

  const span = Math.max(0.001, duration);

  const speedToY = (speed: number) => {
    const log = Math.log2(Math.max(SPEED_MIN, Math.min(SPEED_MAX, speed)));
    const ratio = (log - LOG_MIN) / (LOG_MAX - LOG_MIN);
    return PAD + (1 - Math.max(0, Math.min(1, ratio))) * (HEIGHT - PAD * 2);
  };
  const yToSpeed = (y: number) => {
    const ratio = 1 - Math.max(0, Math.min(1, (y - PAD) / (HEIGHT - PAD * 2)));
    return Math.pow(2, LOG_MIN + ratio * (LOG_MAX - LOG_MIN));
  };
  const timeToX = (time: number) =>
    Math.max(0, Math.min(1, time / span)) * WIDTH;
  const xToTime = (x: number) =>
    Math.max(0, Math.min(1, x / WIDTH)) * span;

  const pointFromEvent = (event: React.PointerEvent | React.MouseEvent) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { time: 0, speed: 1 };
    const x = ((event.clientX - rect.left) / rect.width) * WIDTH;
    const y = ((event.clientY - rect.top) / rect.height) * HEIGHT;
    return { time: xToTime(x), speed: yToSpeed(y) };
  };

  const sorted = React.useMemo(() => sortSpeedPoints(points), [points]);

  const path = React.useMemo(() => {
    if (sorted.length === 0) return "";
    const samples = 120;
    const commands: string[] = [];
    for (let i = 0; i <= samples; i++) {
      const t = (i / samples) * span;
      let speed = sorted[0].speed;
      for (let s = 0; s < sorted.length - 1; s++) {
        const left = sorted[s];
        const right = sorted[s + 1];
        if (t >= left.time && t <= right.time) {
          const localSpan = right.time - left.time;
          if (localSpan <= 0) {
            speed = right.speed;
          } else if (left.interpolation === "hold") {
            speed = left.speed;
          } else {
            const u = (t - left.time) / localSpan;
            speed =
              left.speed +
              (right.speed - left.speed) * speedEasing(u, left.interpolation);
          }
          break;
        }
        if (t > right.time) speed = right.speed;
      }
      commands.push(
        `${i === 0 ? "M" : "L"}${timeToX(t).toFixed(2)},${speedToY(speed).toFixed(2)}`,
      );
    }
    return commands.join(" ");
  }, [sorted, span]);

  const commit = (next: SpeedPoint[]) => {
    onChange(normalizeSpeedCurve(next, span));
  };

  const startDrag = (event: React.PointerEvent, point: SpeedPoint) => {
    event.stopPropagation();
    if (event.altKey || event.button === 2) {
      if (sorted.length > 2) {
        beginHistoryTransaction(`speed-curve:${clipId}`);
        commit(sorted.filter((candidate) => candidate.time !== point.time));
        endHistoryTransaction();
        setSelectedTime(null);
      }
      return;
    }
    svgRef.current?.setPointerCapture(event.pointerId);
    dragTimeRef.current = point.time;
    setSelectedTime(point.time);
    beginHistoryTransaction(`speed-curve:${clipId}`);
  };

  const handlePointerMove = (event: React.PointerEvent) => {
    if (dragTimeRef.current === null) return;
    const { time, speed } = pointFromEvent(event);
    const from = dragTimeRef.current;
    const moved = sorted.map((candidate) =>
      Math.abs(candidate.time - from) < 1e-6
        ? { ...candidate, time, speed }
        : candidate,
    );
    dragTimeRef.current = time;
    setSelectedTime(time);
    commit(moved);
  };

  const handlePointerUp = (event: React.PointerEvent) => {
    if (dragTimeRef.current === null) return;
    dragTimeRef.current = null;
    svgRef.current?.releasePointerCapture(event.pointerId);
    endHistoryTransaction();
  };

  const addPoint = (event: React.MouseEvent) => {
    const { time, speed } = pointFromEvent(event);
    beginHistoryTransaction(`speed-curve:${clipId}`);
    commit([...sorted.filter((p) => Math.abs(p.time - time) > 0.02), {
      time,
      speed,
      interpolation: "linear",
    }]);
    endHistoryTransaction();
    setSelectedTime(time);
  };

  const selected = sorted.find(
    (point) => selectedTime !== null && Math.abs(point.time - selectedTime) < 0.02,
  );

  return (
    <div className="space-y-1" data-testid="speed-curve-editor">
      <div className="rounded border border-[#2a2a2a] bg-[#0f0f0f] overflow-hidden">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="w-full h-[110px] touch-none select-none"
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => setHover(null)}
          onDoubleClick={addPoint}
          onContextMenu={(event) => event.preventDefault()}
        >
          {SPEED_GUIDES.map((guide) => (
            <g key={guide}>
              <line
                x1={0}
                x2={WIDTH}
                y1={speedToY(guide)}
                y2={speedToY(guide)}
                stroke={guide === 1 ? "#2f3a4a" : "#1b1b1b"}
                strokeWidth={guide === 1 ? 1 : 0.75}
              />
              <text
                x={3}
                y={speedToY(guide) - 2}
                fill="#4b5563"
                fontSize={7}
                fontFamily="monospace"
              >
                {guide}×
              </text>
            </g>
          ))}

          <line
            x1={timeToX(playheadTime)}
            x2={timeToX(playheadTime)}
            y1={0}
            y2={HEIGHT}
            stroke="#3b82f6"
            strokeWidth={1}
          />

          <path
            d={path}
            fill="none"
            stroke="#38bdf8"
            strokeWidth={1.75}
            vectorEffect="non-scaling-stroke"
          />

          {sorted.map((point) => (
            <circle
              key={`${point.time}-${point.speed}`}
              cx={timeToX(point.time)}
              cy={speedToY(point.speed)}
              r={selected?.time === point.time ? 5 : 4}
              fill={point.interpolation === "hold" ? "#eab308" : "#38bdf8"}
              stroke="#0f0f0f"
              strokeWidth={1}
              className="cursor-grab active:cursor-grabbing"
              onPointerDown={(event) => startDrag(event, point)}
              onMouseEnter={() => setHover({ time: point.time, speed: point.speed })}
            />
          ))}
        </svg>
      </div>

      <div className="flex items-center justify-between text-[9px] text-[#666]">
        <span>
          {hover
            ? `${hover.time.toFixed(2)}s · ${hover.speed.toFixed(2)}×`
            : "Double-click to add · Alt-click to remove"}
        </span>
        <span className="font-mono">
          {duration.toFixed(2)}s · {sorted.length} pts
        </span>
      </div>

      {selected ? (
        <div className="flex items-center gap-2">
          <span className="text-[9px] text-[#777] w-14">Interpolation</span>
          <select
            value={selected.interpolation}
            onChange={(event) => {
              const interpolation = event.target.value as KeyframeInterpolation;
              commit(
                sorted.map((point) =>
                  point.time === selected.time ? { ...point, interpolation } : point,
                ),
              );
            }}
            className="flex-1 bg-[#0f0f0f] border border-[#2a2a2a] rounded px-1.5 py-0.5 text-[9px] text-white focus:outline-none"
          >
            {INTERPOLATIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={SPEED_MIN}
            max={SPEED_MAX}
            step={0.05}
            value={Number(selected.speed.toFixed(3))}
            onChange={(event) => {
              const speed = parseFloat(event.target.value);
              if (!Number.isFinite(speed)) return;
              commit(
                sorted.map((point) =>
                  point.time === selected.time ? { ...point, speed } : point,
                ),
              );
            }}
            className="w-16 bg-[#1a1a1a] border border-[#333] rounded text-[9px] px-1.5 py-0.5 text-[#ccc] font-mono"
          />
        </div>
      ) : null}
    </div>
  );
};
