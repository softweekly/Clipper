import type {
  Clip,
  FreeformSpeedCurve,
  KeyframeInterpolation,
  SpeedPoint,
  SpeedRamp,
} from "../types/project";
import { DEFAULT_BEZIER } from "../utils/keyframes";

/** Playback-rate bounds. */
export const SPEED_MIN = 0.125;
export const SPEED_MAX = 8;

const SPEED_MATH_MIN = 0;
const MIN_POINTS = 2;

const clampSpeed = (speed: number): number => {
  if (!Number.isFinite(speed)) return 1;
  return Math.max(SPEED_MATH_MIN, Math.min(SPEED_MAX, speed));
};

const clamp01 = (value: number): number =>
  Math.max(0, Math.min(1, value));

/** Returns the easing fraction for a segment. */
export function speedEasing(
  u: number,
  interpolation: KeyframeInterpolation,
): number {
  const t = clamp01(u);
  switch (interpolation) {
    case "hold":
      return 0;
    case "ease-in":
      return t * t;
    case "ease-out":
      return 1 - (1 - t) * (1 - t);
    case "ease":
      return t * t * (3 - 2 * t);
    default:
      return t;
  }
}

/** Closed-form integral of the easing shape. */
function easingIntegral(interpolation: KeyframeInterpolation): number {
  switch (interpolation) {
    case "hold":
      return 0;
    case "ease-in":
      return 1 / 3;
    case "ease-out":
      return 2 / 3;
    case "ease":
      return 1 / 2;
    default:
      return 1 / 2;
  }
}

/** Partial integral of the easing shape. */
function easingPartialIntegral(
  u: number,
  interpolation: KeyframeInterpolation,
  bezier?: [number, number, number, number],
): number {
  const t = clamp01(u);
  switch (interpolation) {
    case "hold":
      return 0;
    case "ease-in":
      return (t * t * t) / 3;
    case "ease-out":
      return t * t - (t * t * t) / 3;
    case "ease":
      return t * t * t - (t * t * t * t) / 2;
    case "bezier":
      return bezierPartialIntegral(t, bezier ?? DEFAULT_BEZIER);
    default:
      return (t * t) / 2;
  }
}

/** Fixed-step Simpson integration of a cubic bezier. */
const BEZIER_STEPS = 64;

function bezierPartialIntegral(
  u: number,
  points: [number, number, number, number],
): number {
  if (u <= 0) return 0;
  const [x1, y1, x2, y2] = points;
  const fx = (t: number): number => {
    const mt = 1 - t;
    return 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t;
  };
  const fy = (t: number): number => {
    const mt = 1 - t;
    return 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t;
  };
  // Solve x(t) = u by bisection (x is monotonic for sane control points).
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (fx(mid) < u) lo = mid;
    else hi = mid;
  }
  const tEnd = (lo + hi) / 2;
  if (tEnd <= 0) return 0;

  // ∫₀^{tEnd} y(x(t)) · dx/dt dt, sampled with Simpson's rule.
  const steps = BEZIER_STEPS;
  const h = tEnd / steps;
  const dx = (t: number): number => {
    const mt = 1 - t;
    return 3 * mt * mt * x1 + 6 * mt * t * (x2 - x1) + 3 * t * t * (1 - x2);
  };
  const g = (t: number): number => fy(t) * dx(t);
  let sum = g(0) + g(tEnd);
  for (let i = 1; i < steps; i++) {
    sum += (i % 2 === 0 ? 2 : 4) * g((i / steps) * tEnd);
  }
  return (h / 3) * sum;
}

/** Sort by time without mutating the caller's array. */
export function sortSpeedPoints(points: SpeedPoint[]): SpeedPoint[] {
  return [...points].sort((a, b) => a.time - b.time);
}

/** Normalizes a speed curve to fit the clip duration. */
export function normalizeSpeedCurve(
  points: SpeedPoint[],
  duration: number,
): SpeedPoint[] {
  const cleaned = sortSpeedPoints(points)
    .filter((point) => Number.isFinite(point.time) && Number.isFinite(point.speed))
    .map((point) => ({
      ...point,
      speed: clampSpeed(point.speed),
      time: Math.max(0, point.time),
    }));
  if (cleaned.length === 0) return [];

  const span = Math.max(0.001, duration);
  const extent = Math.max(span, cleaned[cleaned.length - 1].time);

  const interior: SpeedPoint[] = [];
  for (const point of cleaned) {
    if (point.time >= span - 1e-4) continue;
    const previous = interior[interior.length - 1];
    // Keep the last of any duplicate timestamps: no zero-length segments.
    if (previous && Math.abs(previous.time - point.time) < 1e-4) {
      interior[interior.length - 1] = point;
    } else {
      interior.push(point);
    }
  }

  const endSpeed = speedAtPoints(cleaned, span, extent, cleaned[cleaned.length - 1].speed);
  const head = interior.length > 0 ? interior : [{ ...cleaned[0], time: 0 }];
  const endInterpolation = (interior[interior.length - 1] ?? cleaned[0]).interpolation;

  const result: SpeedPoint[] = [...head];
  result.push({ time: span, speed: endSpeed, interpolation: endInterpolation });

  if (result[0].time > 1e-4) {
    result.unshift({ ...result[0], time: 0 });
  } else {
    result[0] = { ...result[0], time: 0 };
  }
  return result;
}

/** True when a clip should be driven by its freeform curve. */
export function hasSpeedCurve(clip: Clip): boolean {
  const points = clip.speedCurve?.points;
  return Boolean(points && points.length >= MIN_POINTS);
}

/**
 * Point list for a clip, preferring the freeform curve over the legacy ramp.
 * Returns `undefined` for plain constant-speed clips.
 */
export function activeSpeedPoints(clip: Clip): SpeedPoint[] | undefined {
  if (hasSpeedCurve(clip)) {
    return normalizeSpeedCurve(clip.speedCurve!.points, clip.duration);
  }
  if (clip.speedRamp) {
    return normalizeSpeedCurve(rampToCurve(clip.speedRamp, clip.duration).points, clip.duration);
  }
  return undefined;
}

/** Turn a two-ended ramp into an equivalent speed curve. */
export function rampToCurve(ramp: SpeedRamp, duration: number): FreeformSpeedCurve {
  const interpolation: KeyframeInterpolation = ramp.curve ?? "linear";
  return {
    points: [
      { time: 0, speed: clampSpeed(ramp.start), interpolation },
      { time: Math.max(0.001, duration), speed: clampSpeed(ramp.end), interpolation },
    ],
  };
}

/** Speed at clip-relative output time `t`. */
export function speedAtPoints(
  points: SpeedPoint[],
  t: number,
  duration: number,
  fallback = 1,
): number {
  if (points.length === 0) return fallback;
  if (points.length === 1) return clampSpeed(points[0].speed);
  const clampedT = Math.max(0, Math.min(Math.max(0.001, duration), t));
  if (clampedT <= points[0].time) return clampSpeed(points[0].speed);
  const last = points[points.length - 1];
  if (clampedT >= last.time) return clampSpeed(last.speed);

  for (let i = 0; i < points.length - 1; i++) {
    const left = points[i];
    const right = points[i + 1];
    if (clampedT >= left.time && clampedT <= right.time) {
      const span = right.time - left.time;
      if (span <= 0) return clampSpeed(right.speed);
      const u = (clampedT - left.time) / span;
      if (left.interpolation === "hold") return clampSpeed(left.speed);
      const eased = speedEasing(u, left.interpolation);
      return clampSpeed(left.speed + (right.speed - left.speed) * eased);
    }
  }
  return clampSpeed(last.speed);
}

/** Source seconds consumed up to output time `t`. */
export function sourceTimeAtPoints(
  points: SpeedPoint[],
  t: number,
  duration: number,
): number {
  const span = Math.max(0.001, duration);
  if (points.length === 0) return t;
  if (points.length === 1) return t * clampSpeed(points[0].speed);
  const clampedT = Math.max(0, Math.min(span, t));

  let consumed = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const left = points[i];
    const right = points[i + 1];
    const segSpan = right.time - left.time;
    if (segSpan <= 0) continue;
    if (clampedT >= right.time) {
      // Whole segment: span · (a + (b − a)·∫e).
      consumed +=
        segSpan *
        (left.speed + (right.speed - left.speed) * easingIntegral(left.interpolation));
      continue;
    }
    // Partial segment: output time × average rate over the elapsed portion.
    // ∫₀^u (a + (b−a)e(v)) dv = a·u + (b−a)·F(u), scaled by the full span.
    const u = Math.max(0, (clampedT - left.time) / segSpan);
    consumed +=
      segSpan *
      (left.speed * u +
        (right.speed - left.speed) *
          easingPartialIntegral(u, left.interpolation, left.bezier));
    return consumed;
  }
  return consumed;
}

/** Convenience wrappers that accept the point list once. */
export function speedAt(points: SpeedPoint[] | undefined, t: number, duration: number, fallback = 1): number {
  if (!points) return fallback;
  return speedAtPoints(points, t, duration, fallback);
}

export function sourceTimeAt(points: SpeedPoint[] | undefined, t: number, duration: number): number {
  if (!points) return t;
  return sourceTimeAtPoints(points, t, duration);
}

/** Average source-per-output rate over `[t0, t1]`. */
export function averageSpeed(
  points: SpeedPoint[],
  t0: number,
  t1: number,
  duration: number,
): number {
  if (t1 <= t0) return speedAtPoints(points, t0, duration);
  return (sourceTimeAtPoints(points, t1, duration) - sourceTimeAtPoints(points, t0, duration)) / (t1 - t0);
}

/** Insert or update a speed point. */
export function upsertSpeedPoint(points: SpeedPoint[], point: SpeedPoint): SpeedPoint[] {
  const next = points.filter((candidate) => Math.abs(candidate.time - point.time) > 0.02);
  next.push({ ...point, speed: clampSpeed(point.speed) });
  return sortSpeedPoints(next);
}

/** Remove a speed point. */
export function removeSpeedPoint(points: SpeedPoint[], time: number): SpeedPoint[] {
  if (points.length <= MIN_POINTS) return points;
  return points.filter((candidate) => Math.abs(candidate.time - time) > 0.02);
}

export interface SpeedCurvePreset {
  id: string;
  label: string;
  description: string;
  build: (duration: number, baseSpeed: number) => FreeformSpeedCurve;
}

const SPEED_CURVE_PRESETS: SpeedCurvePreset[] = [
  {
    id: "slow-mo-in",
    label: "Slow-mo in",
    description: "Ramps from 0.5× up to normal speed",
    build: (duration, base) => ({
      points: [
        { time: 0, speed: base * 0.5, interpolation: "ease-out" },
        { time: duration, speed: base, interpolation: "linear" },
      ],
    }),
  },
  {
    id: "slow-mo-out",
    label: "Slow-mo out",
    description: "Drops from normal speed to 0.5×",
    build: (duration, base) => ({
      points: [
        { time: 0, speed: base, interpolation: "ease-in" },
        { time: duration, speed: base * 0.5, interpolation: "linear" },
      ],
    }),
  },
  {
    id: "speed-burst",
    label: "Speed burst",
    description: "Normal → 3× in the middle → normal",
    build: (duration, base) => ({
      points: [
        { time: 0, speed: base, interpolation: "ease-in" },
        { time: duration * 0.4, speed: base * 3, interpolation: "hold" },
        { time: duration * 0.6, speed: base * 3, interpolation: "ease-out" },
        { time: duration, speed: base, interpolation: "linear" },
      ],
    }),
  },
  {
    id: "freeze-hold",
    label: "Freeze then play",
    description: "Holds a still frame, then eases into motion",
    build: (duration, base) => ({
      points: [
        { time: 0, speed: 0.125, interpolation: "hold" },
        { time: duration * 0.3, speed: 0.125, interpolation: "ease-in" },
        { time: duration, speed: base, interpolation: "linear" },
      ],
    }),
  },
  {
    id: "whip-pan",
    label: "Whip out",
    description: "Accelerates hard to 8× at the tail",
    build: (duration, base) => ({
      points: [
        { time: 0, speed: base, interpolation: "ease-in" },
        { time: duration * 0.7, speed: base, interpolation: "linear" },
        { time: duration, speed: base * 8, interpolation: "linear" },
      ],
    }),
  },
];

export { SPEED_CURVE_PRESETS };

export const speedCurvePreset = (
  id: string,
  duration: number,
  baseSpeed = 1,
): FreeformSpeedCurve | null => {
  const preset = SPEED_CURVE_PRESETS.find((candidate) => candidate.id === id);
  if (!preset) return null;
  const curve = preset.build(Math.max(0.05, duration), clampSpeed(baseSpeed));
  return { points: normalizeSpeedCurve(curve.points, duration) };
};

/**
 * Convert arbitrary points into an evenly-spaced polyline the renderer can
 * split into constant-speed segments.
 */
export function sampleSpeedPoints(
  points: SpeedPoint[],
  duration: number,
  count: number,
): number[] {
  const steps = Math.max(1, Math.floor(count));
  return Array.from({ length: steps + 1 }, (_, index) =>
    speedAtPoints(points, (duration * index) / steps, duration),
  );
}

/**
 * Source seconds consumed by `clip` up to clip-relative output time `t`.
 *
 * Every timeline→source conversion in the app goes through this (or its
 * inverse), because a curved clip makes `t × speed` wrong.
 */
export function clipSourceTimeAt(clip: Clip, t: number): number {
  const points = activeSpeedPoints(clip);
  if (!points || clip.duration <= 0) return t * (clip.speed ?? 1);
  return sourceTimeAtPoints(points, t, clip.duration);
}

/** Inverse of {@link clipSourceTimeAt}. */
export function clipTimelineTimeForSource(clip: Clip, sourceSeconds: number): number {
  const duration = Math.max(0, clip.duration);
  const points = activeSpeedPoints(clip);
  if (!points || duration <= 0) {
    const speed = clip.speed ?? 1;
    return speed > 0 ? sourceSeconds / speed : 0;
  }
  if (sourceSeconds <= 0) return 0;

  const total = sourceTimeAtPoints(points, duration, duration);
  if (sourceSeconds >= total) return duration;

  let lo = 0;
  let hi = duration;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (sourceTimeAtPoints(points, mid, duration) < sourceSeconds) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Returns the easing interpolation at time `t`. */
function interpolationAt(
  points: SpeedPoint[],
  t: number,
): KeyframeInterpolation {
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].time <= t) return points[i].interpolation;
  }
  return "linear";
}

/** The speed-related fields of a clip, so a slice can replace them wholesale. */
export interface SpeedSlice {
  speed: number;
  speedRamp: SpeedRamp | undefined;
  speedCurve: FreeformSpeedCurve | undefined;
}

/** Slices a clip's rate automation at `cut`. */
export function sliceClipSpeed(
  clip: Clip,
  cut: number,
): { head: SpeedSlice; tail: SpeedSlice } {
  const duration = Math.max(0, clip.duration);
  const at = Math.max(0, Math.min(duration, cut));
  const base = clip.speed ?? 1;
  const tailDuration = Math.max(0.001, duration - at);

  if (hasSpeedCurve(clip)) {
    const points = normalizeSpeedCurve(clip.speedCurve!.points, duration);
    const cutSpeed = speedAtPoints(points, at, duration);
    const cutEase = interpolationAt(points, at);

    const head = normalizeSpeedCurve(
      [
        ...points.filter((point) => point.time < at - 1e-4),
        { time: at, speed: cutSpeed, interpolation: cutEase },
      ],
      Math.max(0.001, at),
    );
    const tail = normalizeSpeedCurve(
      [
        { time: 0, speed: cutSpeed, interpolation: cutEase },
        ...points
          .filter((point) => point.time > at + 1e-4)
          .map((point) => ({ ...point, time: point.time - at })),
      ],
      tailDuration,
    );

    return {
      head: { speed: base, speedRamp: undefined, speedCurve: { points: head } },
      tail: { speed: base, speedRamp: undefined, speedCurve: { points: tail } },
    };
  }

  if (clip.speedRamp) {
    const ramp = clip.speedRamp;
    const cutSpeed = speedAtPoints(rampToCurve(ramp, duration).points, at, duration);
    return {
      head: { speed: base, speedRamp: { ...ramp, end: cutSpeed }, speedCurve: undefined },
      tail: { speed: base, speedRamp: { ...ramp, start: cutSpeed }, speedCurve: undefined },
    };
  }

  return {
    head: { speed: base, speedRamp: undefined, speedCurve: undefined },
    tail: { speed: base, speedRamp: undefined, speedCurve: undefined },
  };
}

/** Source seconds covered by a signed clip-relative span. */
export function clipSourceDelta(clip: Clip, delta: number): number {
  if (delta >= 0) return clipSourceTimeAt(clip, Math.min(delta, clip.duration));
  const startSpeed = speedAtPoints(
    activeSpeedPoints(clip) ?? [],
    0,
    clip.duration,
    clip.speed ?? 1,
  );
  return delta * startSpeed;
}

/** Move a clip's automation along with its footage (used when the head grows). */
export function shiftClipSpeed(clip: Clip, shift: number): SpeedSlice {
  if (!hasSpeedCurve(clip)) {
    return { speed: clip.speed ?? 1, speedRamp: clip.speedRamp, speedCurve: undefined };
  }
  const points = normalizeSpeedCurve(clip.speedCurve!.points, clip.duration).map(
    (point) => ({ ...point, time: point.time + shift }),
  );
  return {
    speed: clip.speed ?? 1,
    speedRamp: undefined,
    speedCurve: {
      points: normalizeSpeedCurve(points, Math.max(0.001, clip.duration + shift)),
    },
  };
}

/** Trims a clip's head and re-anchors automation. */
export function trimClipHead(
  clip: Clip,
  delta: number,
): SpeedSlice & { offset: number } {
  const newDuration = Math.max(0.001, clip.duration - delta);
  if (Math.abs(delta) < 1e-9) {
    return {
      offset: clip.offset,
      speed: clip.speed ?? 1,
      speedRamp: clip.speedRamp,
      speedCurve: clip.speedCurve,
    };
  }
  if (delta > 0) {
    const { tail } = sliceClipSpeed(clip, delta);
    return {
      ...tail,
      speedCurve: tail.speedCurve
        ? {
            points: normalizeSpeedCurve(tail.speedCurve.points, newDuration),
          }
        : undefined,
      offset: clip.offset + clipSourceTimeAt(clip, delta),
    };
  }
  return {
    ...shiftClipSpeed(clip, -delta),
    offset: Math.max(0, clip.offset + clipSourceDelta(clip, delta)),
  };
}
