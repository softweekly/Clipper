/**
 * Peaks are extracted for the whole source file, but a clip shows only the part it
 * uses. Without slicing, a trimmed clip draws the waveform of the wrong seconds —
 * an edit made "by eye" would land in the wrong place.
 */
export function slicePeaks(
  peaks: number[],
  offsetSeconds: number,
  timelineDurationSeconds: number,
  sourceDurationSeconds: number,
  speed = 1,
): number[] {
  if (peaks.length === 0) return [];

  const rate = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const covered = Math.max(0, timelineDurationSeconds) * rate;
  // An unknown source duration means "the peaks cover exactly this clip".
  const source =
    Number.isFinite(sourceDurationSeconds) && sourceDurationSeconds > 0
      ? sourceDurationSeconds
      : Math.max(0.001, Math.max(0, offsetSeconds) + covered);

  const startRatio = Math.min(1, Math.max(0, offsetSeconds / source));
  const endRatio = Math.min(1, Math.max(startRatio, (offsetSeconds + covered) / source));

  const from = Math.floor(startRatio * peaks.length);
  const to = Math.min(peaks.length, Math.max(from + 1, Math.ceil(endRatio * peaks.length)));
  return peaks.slice(from, to);
}

/**
 * Resample peaks through a time mapping, so a speed ramp or freeform curve draws
 * the seconds it actually plays.
 *
 * `sourceTimeAt(localTime)` returns the source timestamp (seconds, offset
 * included) shown at clip-relative `localTime`. Slicing linearly would stretch
 * a slow-motion section's peaks, making a visually slow passage look dense.
 */
export function warpPeaks(
  peaks: number[],
  count: number,
  sourceDurationSeconds: number,
  timelineDurationSeconds: number,
  sourceTimeAt: (localTime: number) => number,
): number[] {
  if (peaks.length === 0) return [];
  const bars = Math.max(1, Math.floor(count));
  const duration = Math.max(0, timelineDurationSeconds);
  const source =
    Number.isFinite(sourceDurationSeconds) && sourceDurationSeconds > 0
      ? sourceDurationSeconds
      : Math.max(0.001, duration);
  const lastIndex = peaks.length - 1;

  const out: number[] = [];
  for (let i = 0; i < bars; i++) {
    const localTime = bars <= 1 ? 0 : (i / (bars - 1)) * duration;
    const sourceTime = Math.max(0, Math.min(source, sourceTimeAt(localTime)));
    const index = Math.max(
      0,
      Math.min(lastIndex, Math.round((sourceTime / source) * lastIndex)),
    );
    out.push(peaks[index]);
  }
  return out;
}
