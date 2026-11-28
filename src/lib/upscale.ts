import type { MediaAsset } from "../types/project";

/** Local Lanczos stops at 4×; Topaz accepts up to 8×. */
export const UPSCALE_LOCAL_MAX = 4;
export const UPSCALE_NEURAL_MAX = 8;
/** Below this there is nothing worth resampling. */
export const UPSCALE_MIN = 1.05;

export type UpscaleEngineName = "local" | "neural";

/** Largest factor a given engine accepts. */
export function maxUpscaleFactor(engine: UpscaleEngineName): number {
  return engine === "neural" ? UPSCALE_NEURAL_MAX : UPSCALE_LOCAL_MAX;
}

/**
 * Whether a factor is valid for an engine.
 *
 * Kept as a plain predicate so the dialog and the tool layer reject the same
 * values with the same bounds instead of drifting apart.
 */
export function isValidUpscaleFactor(
  engine: UpscaleEngineName,
  factor: number,
): boolean {
  return (
    Number.isFinite(factor) &&
    factor >= UPSCALE_MIN &&
    factor <= maxUpscaleFactor(engine)
  );
}

/**
 * Output path for an upscale.
 *
 * The neural path always produces MP4, so it must not keep a `.mov`/`.mkv`
 * extension — the container would be a lie and some players refuse it. The two
 * engines also get distinct names so neither overwrites the other.
 */
export function upscaleOutputPath(
  inputPath: string,
  engine: UpscaleEngineName,
): string {
  const suffix = engine === "neural" ? "_upscaled_neural.mp4" : "_upscaled";
  const match = /\.([^.\\/]+)$/.exec(inputPath);
  if (!match) return `${inputPath}${suffix}`;
  const base = inputPath.slice(0, inputPath.length - match[0].length);
  return engine === "neural" ? `${base}${suffix}` : `${base}${suffix}.${match[1]}`;
}

/** Stills are upscaled as images; everything else as video. */
export function upscaleAssetKind(asset: Pick<MediaAsset, "type">): "image" | "video" {
  return asset.type === "image" ? "image" : "video";
}
