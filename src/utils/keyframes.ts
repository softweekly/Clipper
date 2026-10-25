import type { Keyframe } from "../types/project";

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
      const t = (time - left.time) / (right.time - left.time);
      return left.value + (right.value - left.value) * t;
    }
  }

  return sorted[sorted.length - 1].value;
}
