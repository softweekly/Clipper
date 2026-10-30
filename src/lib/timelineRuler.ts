/**
 * Ruler maths for the timeline: where the ticks go and what they say.
 *
 * Pure so the spacing rules can be tested without a DOM. Labels have to stay
 * readable at every zoom level, so the step is chosen from a ladder rather than
 * drawn at a fixed interval.
 */

export interface RulerTick {
  /** Seconds from the start of the sequence. */
  time: number;
  /** Major ticks get a label and a full-height line. */
  major: boolean;
  label: string | null;
}

/** Candidate label intervals, in seconds. */
const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];

/** `m:ss`, or `h:mm:ss` past an hour. */
export function formatRulerTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = (total % 60).toString().padStart(2, "0");
  return hours > 0
    ? `${hours}:${minutes.toString().padStart(2, "0")}:${secs}`
    : `${minutes}:${secs}`;
}

/**
 * The smallest interval whose labels are at least `minSpacing` pixels apart.
 *
 * Zooming out walks up the ladder (60s, 120s, …) instead of piling labels on top
 * of each other; zooming in goes below a second so trimming stays precise.
 */
export function labelStepFor(pixelsPerSecond: number, minSpacing = 64): number {
  const safePps = Number.isFinite(pixelsPerSecond) && pixelsPerSecond > 0 ? pixelsPerSecond : 1;
  for (const step of STEPS) {
    if (step * safePps >= minSpacing) return step;
  }
  return STEPS[STEPS.length - 1];
}

/**
 * Ticks covering `duration`, with minor ticks between the labelled ones.
 *
 * Returns at least the tick at 0 so an empty project still shows a ruler.
 */
export function rulerTicks(
  duration: number,
  pixelsPerSecond: number,
  minSpacing = 64,
): RulerTick[] {
  const labelStep = labelStepFor(pixelsPerSecond, minSpacing);
  // Five minor ticks per label keeps the subdivisions readable; below a second
  // only one makes sense.
  const minorStep = labelStep >= 5 ? labelStep / 5 : labelStep / 2;
  const span = Math.max(duration, labelStep);

  const ticks: RulerTick[] = [];
  const count = Math.ceil(span / minorStep);
  for (let index = 0; index <= count; index += 1) {
    const time = index * minorStep;
    // Floating point: 0.3/0.1 is not exactly 3.
    const ratio = time / labelStep;
    const major = Math.abs(ratio - Math.round(ratio)) < 1e-6;
    ticks.push({ time, major, label: major ? formatRulerTime(time) : null });
  }
  return ticks;
}
