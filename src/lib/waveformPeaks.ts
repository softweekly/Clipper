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
