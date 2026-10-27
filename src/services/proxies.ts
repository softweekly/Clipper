import { api } from "./api";
import type { MediaAsset } from "../types/project";

export type PreviewQuality = "auto" | "full" | "half" | "quarter";

/** Sources at or above this height get a proxy generated automatically. */
export const AUTO_PROXY_MIN_HEIGHT = 1080;
/** Height of generated edit proxies. */
export const PROXY_HEIGHT = 540;

/** True when a source is heavy enough that editing should use a proxy. */
export function needsProxy(asset: MediaAsset): boolean {
  if (asset.type !== "video") return false;
  const height = asset.resolution?.height ?? 0;
  const width = asset.resolution?.width ?? 0;
  return height > AUTO_PROXY_MIN_HEIGHT || width > 1920;
}

/**
 * Resolve the file the preview should play for a given quality setting.
 *
 * `auto` prefers the proxy whenever one exists, which keeps scrubbing smooth on
 * 4K sources without the user having to think about it.
 */
export function previewPathFor(asset: MediaAsset, quality: PreviewQuality): string {
  if (quality === "auto") {
    return asset.proxyPath ?? asset.path;
  }
  if (quality !== "full" && asset.proxyPath) {
    return asset.proxyPath;
  }
  return asset.path;
}

const inFlight = new Map<string, Promise<string | null>>();

/**
 * Generate an edit proxy for one asset (once per process).
 *
 * Returns the proxy path, or `null` when generation failed or was skipped.
 */
export function ensureProxy(asset: MediaAsset): Promise<string | null> {
  if (asset.type !== "video" || !asset.path) return Promise.resolve(null);
  if (asset.proxyPath) return Promise.resolve(asset.proxyPath);

  const existing = inFlight.get(asset.id);
  if (existing) return existing;

  const proxyPath = asset.path.replace(/\.([^.]+)$/, "_proxy.$1");
  const target = proxyPath === asset.path ? `${asset.path}_proxy.mp4` : proxyPath;

  const job = api
    .generateProxy(asset.path, target, PROXY_HEIGHT)
    .then(() => target)
    .catch((error: unknown) => {
      console.error(`Proxy generation failed for ${asset.name}`, error);
      return null;
    })
    .finally(() => {
      inFlight.delete(asset.id);
    });

  inFlight.set(asset.id, job);
  return job;
}

export interface AutoProxyContext {
  mediaBin: MediaAsset[];
  updateAsset: (assetId: string, patch: Partial<MediaAsset>) => void;
}

/**
 * Ensure every heavy source in the bin has a proxy.
 *
 * Jobs run sequentially so a 4K import does not saturate the CPU and stall the
 * preview. Results are written back onto the asset so `previewPathFor` can pick
 * the proxy up immediately.
 */
export async function ensureProxies(
  context: AutoProxyContext,
  options: { maxJobsPerPass?: number } = {},
): Promise<number> {
  const limit = options.maxJobsPerPass ?? 2;
  const pending = context.mediaBin
    .filter((asset) => needsProxy(asset) && !asset.proxyPath)
    .slice(0, limit);

  let generated = 0;
  for (const asset of pending) {
    const path = await ensureProxy(asset);
    if (path) {
      context.updateAsset(asset.id, { proxyPath: path });
      generated += 1;
    }
  }
  return generated;
}
