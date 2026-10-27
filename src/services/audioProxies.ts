import { api } from "./api";
import type { MediaAsset } from "../types/project";

const inFlight = new Map<string, Promise<string | null>>();

/**
 * Ensure an audio-only proxy exists for a video asset.
 *
 * Mixing through the original 4K file forces a second video decode for audio;
 * a small AAC proxy keeps the Web Audio mixer cheap.
 */
export function ensureAudioProxy(asset: MediaAsset): Promise<string | null> {
  if (asset.type !== "video" || !asset.path) return Promise.resolve(null);
  if (asset.audioProxyPath) return Promise.resolve(asset.audioProxyPath);

  const existing = inFlight.get(asset.id);
  if (existing) return existing;

  const job = api
    .ensureAudioProxy(asset.path)
    .then((path) => (path ? path : null))
    .catch((error: unknown) => {
      // Audio proxies are an optimisation; fall back to the source silently.
      console.error(`Audio proxy failed for ${asset.name}`, error);
      return null;
    })
    .finally(() => {
      inFlight.delete(asset.id);
    });

  inFlight.set(asset.id, job);
  return job;
}

/** The file the mixer should play for an asset. */
export function audioSourcePath(asset: MediaAsset): string {
  return asset.audioProxyPath ?? asset.path;
}
