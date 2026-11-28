import type { Clip, Timeline, Transition } from "../types/project";
import type { PacingPoint } from "../types/pacing";

export interface IntensityOptions {
  step?: number;
  calmShotSeconds?: number;
}

const CUTS_PER_SECOND_FULL = 1.5;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export function computeIntensity(
  timeline: Timeline,
  transitions: Transition[],
  options: IntensityOptions = {},
): PacingPoint[] {
  const step = Math.max(0.1, options.step ?? 1);
  const calm = Math.max(0.5, options.calmShotSeconds ?? 8);

  const clips: Clip[] = timeline.tracks
    .filter((track) => track.type === "video" && track.visible !== false)
    .flatMap((track) => track.clips);
  if (clips.length === 0) return [];
  const ends = clips.map((clip) => clip.startTime + clip.duration);
  const duration = Math.max(timeline.duration, ...ends, 0);
  if (duration <= 0) return [];

  const boundaries = clips
    .flatMap((clip) => [clip.startTime, clip.startTime + clip.duration])
    .filter((time) => time > 0 && time < duration)
    .sort((a, b) => a - b);

  const clipsById = new Map(clips.map((clip) => [clip.id, clip]));
  const transitionPoints = transitions
    .map((transition) => clipsById.get(transition.toClipId)?.startTime)
    .filter((time): time is number => time !== undefined)
    .sort((a, b) => a - b);

  const points: PacingPoint[] = [];
  for (let start = 0; start < duration; start += step) {
    const end = Math.min(duration, start + step);
    const span = end - start;
    if (span <= 0) continue;

    const cuts = boundaries.filter((time) => time >= start && time < end).length;
    const cutFactor = clamp01(cuts / span / CUTS_PER_SECOND_FULL);

    let visible = 0;
    let weighted = 0;
    for (const clip of clips) {
      const overlap =
        Math.min(end, clip.startTime + clip.duration) - Math.max(start, clip.startTime);
      if (overlap <= 0) continue;
      visible += overlap;
      weighted += overlap * clip.duration;
    }
    const averageShot = visible > 0 ? weighted / visible : 0;
    const shotFactor = averageShot > 0 ? clamp01(1 - averageShot / calm) : 0;

    const transitionCount = transitionPoints.filter(
      (time) => time >= start && time < end,
    ).length;
    const transitionFactor = clamp01(transitionCount / 2);

    points.push({
      t: Math.round(start * 100) / 100,
      v: Math.round((0.15 + 0.5 * cutFactor + 0.25 * shotFactor + 0.1 * transitionFactor) * 100) / 100,
    });
  }

  return points;
}

export function averageIntensity(points: PacingPoint[]): number {
  if (points.length === 0) return 0;
  return points.reduce((total, point) => total + point.v, 0) / points.length;
}

export function compareToPlan(
  plan: { curve: PacingPoint[] },
  actual: PacingPoint[],
): Array<{ t: number; planned: number; actual: number; delta: number }> {
  if (actual.length === 0) return [];
  return plan.curve.map((point) => {
    const nearest = actual.reduce((best, candidate) =>
      Math.abs(candidate.t - point.t) < Math.abs(best.t - point.t) ? candidate : best,
    );
    return {
      t: point.t,
      planned: point.v,
      actual: nearest.v,
      delta: Math.round((nearest.v - point.v) * 100) / 100,
    };
  });
}

export function downsampleCurve(
  points: PacingPoint[],
  max = 40,
): PacingPoint[] {
  if (points.length <= max || max < 2) return points;
  const stride = (points.length - 1) / (max - 1);
  const kept: PacingPoint[] = [];
  for (let index = 0; index < max; index += 1) {
    kept.push(points[Math.round(index * stride)]);
  }
  return kept;
}

export interface PacingDeviation {
  t: number;
  planned: number;
  actual: number;
  delta: number;
}

export function pacingDeviations(
  plan: { curve: PacingPoint[] },
  actual: PacingPoint[],
  options: { threshold?: number; limit?: number } = {},
): PacingDeviation[] {
  const threshold = options.threshold ?? 0.25;
  const limit = options.limit ?? 8;
  return compareToPlan(plan, actual)
    .filter((entry) => Math.abs(entry.delta) >= threshold)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, limit);
}
