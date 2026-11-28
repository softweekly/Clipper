import type { Keyframe, KeyframeInterpolation } from "../types/project";

/** Default cubic-bezier control points: a standard ease-in-out. */
export const DEFAULT_BEZIER: [number, number, number, number] = [0.42, 0, 0.58, 1];

function cubicBezierComponent(t: number, p1: number, p2: number): number {
  const mt = 1 - t;
  return 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t;
}

/**
 * Evaluate a CSS-style cubic bezier: solve `Bx(t) = x`, then return `By(t)`.
 *
 * The renderer approximates these curves, but the editor preview is exact so
 * the user can shape the motion precisely.
 */
export function cubicBezierY(
  x: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const clamped = Math.max(0, Math.min(1, x));
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (cubicBezierComponent(mid, x1, x2) < clamped) lo = mid;
    else hi = mid;
  }
  return cubicBezierComponent((lo + hi) / 2, y1, y2);
}

/**
 * Map normalized segment progress (0..1) to eased progress.
 *
 * The same curves are reproduced by the Rust renderer, so the editor preview
 * and the exported video agree.
 */
export function applyKeyframeEasing(
  t: number,
  interpolation: KeyframeInterpolation,
  bezier: [number, number, number, number] = DEFAULT_BEZIER,
): number {
  const clamped = Math.max(0, Math.min(1, t));
  switch (interpolation) {
    case "hold":
      return 0;
    case "ease-in":
      return clamped * clamped;
    case "ease-out":
      return 1 - (1 - clamped) * (1 - clamped);
    case "ease":
      // Smoothstep: zero slope at both ends.
      return clamped * clamped * (3 - 2 * clamped);
    case "bezier":
      return cubicBezierY(clamped, bezier[0], bezier[1], bezier[2], bezier[3]);
    default:
      return clamped;
  }
}

/**
 * Sample a keyframe track at `time` (clip-relative seconds).
 *
 * The outgoing keyframe controls the shape of the segment to its right, which
 * matches how motion-graphics editors treat easing.
 */
export function evaluateKeyframes(
  keyframes: Keyframe[] | undefined,
  time: number,
): number | undefined {
  if (!keyframes || keyframes.length === 0) return undefined;

  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (time <= sorted[0].time) return sorted[0].value;
  if (time >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1].value;

  for (let i = 0; i < sorted.length - 1; i++) {
    const left = sorted[i];
    const right = sorted[i + 1];
    if (time >= left.time && time <= right.time) {
      if (left.interpolation === "hold" || right.interpolation === "hold") {
        return left.value;
      }
      const span = right.time - left.time;
      if (span <= 0) return right.value;
      const t = (time - left.time) / span;
      const eased = applyKeyframeEasing(t, left.interpolation, left.bezier);
      return left.value + (right.value - left.value) * eased;
    }
  }

  return sorted[sorted.length - 1].value;
}
