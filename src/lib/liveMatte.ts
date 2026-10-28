/**
 * Helpers for live background removal.
 *
 * MediaPipe's image segmenter returns one confidence mask per class. These pure
 * functions turn that into an alpha channel and keep the maths testable without
 * a camera, WebGL, or the model itself.
 */

/** Above this confidence a pixel counts as foreground. */
export const DEFAULT_THRESHOLD = 0.5;
/** Width of the soft edge around the threshold, in confidence units. */
export const DEFAULT_SOFTNESS = 0.18;
/** How much of the previous frame's matte to keep (temporal smoothing). */
export const DEFAULT_SMOOTHING = 0.35;
/** Spatial blur radius applied to the matte, in mask pixels. */
export const DEFAULT_EDGE_BLUR = 1;

/**
 * Collapse a segmenter's confidence masks into a single "person" mask.
 *
 * - one mask: it already is the foreground probability;
 * - two masks (background, person): take the person channel;
 * - three or more (multiclass hair/skin/clothes): treat foreground as
 *   `1 - background`.
 */
export function pickPersonConfidence(masks: Float32Array[]): Float32Array | null {
  if (masks.length === 0) return null;
  if (masks.length === 1) return masks[0];
  if (masks.length === 2) return masks[1];

  const background = masks[0];
  const foreground = new Float32Array(background.length);
  for (let index = 0; index < background.length; index += 1) {
    foreground[index] = 1 - background[index];
  }
  return foreground;
}

/**
 * Convert confidence values into alpha bytes with a smooth threshold.
 *
 * Values below `threshold - softness` become fully transparent, values above
 * `threshold + softness` fully opaque, and the band between them ramps linearly
 * so hair and shoulders do not get a hard cut-out.
 */
export function alphaFromConfidence(
  confidence: Float32Array,
  threshold: number = DEFAULT_THRESHOLD,
  softness: number = DEFAULT_SOFTNESS,
): Uint8ClampedArray {
  const alpha = new Uint8ClampedArray(confidence.length);
  const low = Math.max(0, threshold - Math.max(0, softness));
  const high = Math.min(1, threshold + Math.max(0, softness));
  const span = Math.max(1e-6, high - low);

  for (let index = 0; index < confidence.length; index += 1) {
    const value = confidence[index];
    const normalized = (value - low) / span;
    alpha[index] = Math.round(Math.min(1, Math.max(0, normalized)) * 255);
  }

  return alpha;
}

export interface MatteFrame {
  /** Person confidence per pixel, row-major. */
  confidence: Float32Array;
  width: number;
  height: number;
}

/**
 * Build RGBA pixels for the mask canvas.
 *
 * Only the alpha channel matters (the canvas is used with `destination-in`), so
 * colour is left black to keep the buffer small and the writes predictable.
 */
export function maskImageData(frame: MatteFrame, threshold?: number, softness?: number): Uint8ClampedArray {
  const alpha = alphaFromConfidence(frame.confidence, threshold, softness);
  const data = new Uint8ClampedArray(frame.width * frame.height * 4);
  for (let index = 0; index < alpha.length; index += 1) {
    data[index * 4 + 3] = alpha[index];
  }
  return data;
}

/** Green used for the virtual green screen, matching the app's chroma key. */
export const VIRTUAL_GREEN = "#00ff00";

/**
 * Spatial smoothing: a separable box blur over the alpha channel.
 *
 * Operates on the small model mask (256x256), so a 3x3 pass costs well under a
 * millisecond and removes the single-pixel speckle the segmenter produces.
 */
export function blurAlpha(
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number = DEFAULT_EDGE_BLUR,
): Uint8ClampedArray {
  const r = Math.max(0, Math.floor(radius));
  if (r === 0 || width <= 0 || height <= 0) return alpha;

  const horizontally = new Uint8ClampedArray(alpha.length);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dx = -r; dx <= r; dx += 1) {
        const sx = x + dx;
        if (sx < 0 || sx >= width) continue;
        sum += alpha[row + sx];
        count += 1;
      }
      horizontally[row + x] = Math.round(sum / count);
    }
  }

  const blurred = new Uint8ClampedArray(alpha.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = -r; dy <= r; dy += 1) {
        const sy = y + dy;
        if (sy < 0 || sy >= height) continue;
        sum += horizontally[sy * width + x];
        count += 1;
      }
      blurred[y * width + x] = Math.round(sum / count);
    }
  }

  return blurred;
}

/**
 * Temporal smoothing: an exponential moving average between frames.
 *
 * `keep` is how much of the previous matte survives (0 = no smoothing, 0.9 =
 * very sticky). This is what stops the cut-out from flickering on hair and
 * shoulders — the OBS plugin smooths in a similar way.
 */
export function blendAlpha(
  previous: Uint8ClampedArray | null,
  current: Uint8ClampedArray,
  keep: number = DEFAULT_SMOOTHING,
): Uint8ClampedArray {
  if (!previous || previous.length !== current.length) {
    return new Uint8ClampedArray(current);
  }
  const keepPrevious = Math.min(1, Math.max(0, keep));
  const takeCurrent = 1 - keepPrevious;
  const blended = new Uint8ClampedArray(current.length);
  for (let index = 0; index < current.length; index += 1) {
    blended[index] = Math.round(previous[index] * keepPrevious + current[index] * takeCurrent);
  }
  return blended;
}

/**
 * CSS filter used to brighten a dim camera feed before segmentation.
 *
 * `strength` is 0..1. Kept as a plain filter string so it can be unit-tested
 * and applied with no per-pixel cost on the compositor.
 */
export function lowLightFilter(strength: number): string {
  const amount = Math.min(1, Math.max(0, strength));
  if (amount === 0) return "none";
  const brightness = 1 + amount * 0.45;
  const contrast = 1 + amount * 0.12;
  const saturation = 1 + amount * 0.08;
  return `brightness(${brightness.toFixed(2)}) contrast(${contrast.toFixed(2)}) saturate(${saturation.toFixed(2)})`;
}

/** Wrap an alpha channel into RGBA pixels for the mask canvas. */
export function alphaToImageData(
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < alpha.length; index += 1) {
    data[index * 4 + 3] = alpha[index];
  }
  return data;
}
