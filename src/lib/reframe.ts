export interface Dimensions {
  width: number;
  height: number;
}

export interface ReframeGeometry {
  /** Uniform scale that makes the fitted source fill the target frame. */
  scale: number;
  /** Horizontal pan range, in output pixels. */
  maxPanX: number;
  /** Vertical pan range, in output pixels. */
  maxPanY: number;
  /** Width of the scaled source content, in output pixels. */
  contentWidth: number;
  /** Height of the scaled source content, in output pixels. */
  contentHeight: number;
}

/** Common delivery framings. */
export const REFRAME_ASPECTS: Record<string, Dimensions> = {
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  "16:9": { width: 1920, height: 1080 },
};

/**
 * Geometry for cropping a source into a different aspect ratio.
 *
 * The renderer letterboxes the source into the target first, so filling the
 * target means scaling the fitted content by the ratio of the two fit factors.
 * Pan ranges are the slack on each axis; a letterboxed source has no vertical
 * slack, and a pillarboxed source has no horizontal slack.
 */
export function reframeGeometry(
  source: Dimensions,
  target: Dimensions,
): ReframeGeometry | null {
  if (!source.width || !source.height || !target.width || !target.height) {
    return null;
  }
  const fitScale = Math.min(
    target.width / source.width,
    target.height / source.height,
  );
  const fittedWidth = source.width * fitScale;
  const fittedHeight = source.height * fitScale;
  const scale = Math.max(
    target.width / fittedWidth,
    target.height / fittedHeight,
  );
  const contentWidth = fittedWidth * scale;
  const contentHeight = fittedHeight * scale;
  return {
    scale,
    maxPanX: Math.max(0, (contentWidth - target.width) / 2),
    maxPanY: Math.max(0, (contentHeight - target.height) / 2),
    contentWidth,
    contentHeight,
  };
}

/**
 * Convert a normalized subject centroid into a clamped `transform.x/y` pan.
 *
 * `0.5` keeps the crop centered; `0` pins it to the left/top, `1` to the
 * right/bottom. Values are clamped to the available slack.
 */
export function centroidToPan(
  centroid: number,
  contentSize: number,
  maxPan: number,
): number {
  if (maxPan <= 0 || contentSize <= 0) return 0;
  const clamped = Math.max(0, Math.min(1, centroid));
  return Math.max(-maxPan, Math.min(maxPan, contentSize * (clamped - 0.5)));
}

/**
 * Centroid of a foreground confidence mask, normalized to 0..1.
 *
 * Pixel centers are offset by half a pixel so a fully-covered mask lands at
 * exactly `(0.5, 0.5)`. Returns null when no pixel clears the threshold.
 */
export function maskCentroid(
  confidence: Float32Array,
  width: number,
  height: number,
  threshold = 0.5,
): { x: number; y: number } | null {
  if (width <= 0 || height <= 0 || confidence.length < width * height) {
    return null;
  }
  let weight = 0;
  let weightedX = 0;
  let weightedY = 0;
  for (let index = 0; index < width * height; index++) {
    const value = confidence[index];
    if (value <= threshold) continue;
    weight += value;
    weightedX += value * ((index % width) + 0.5);
    weightedY += value * (Math.floor(index / width) + 0.5);
  }
  if (weight <= 0) return null;
  return {
    x: weightedX / weight / width,
    y: weightedY / weight / height,
  };
}
