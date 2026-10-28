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
