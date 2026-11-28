import { api, type StockOverlay } from "./api";
import { importMediaPath } from "./mediaImport";
import { useProjectStore } from "../store/projectStore";
import { pickOverlayTrackId } from "../lib/timelinePlacement";
import type { Clip } from "../types/project";

const store = () => useProjectStore.getState();

/**
 * Build the timeline clip for a bundled overlay.
 *
 * Kept pure so the placement can be unit-tested without touching the store: a
 * stock overlay is ordinary media once the backend materialises it, so the only
 * effect it needs is the blend mode that makes it read as light.
 */
export function buildStockOverlayClip(
  overlay: StockOverlay,
  assetId: string,
  startTime: number,
): Clip {
  return {
    id: `stock-${overlay.id}-${Date.now()}`,
    assetId,
    startTime,
    duration: overlay.duration,
    offset: 0,
    layer: 1,
    effects:
      overlay.blendMode === "normal"
        ? []
        : [
            {
              id: "blend-mode",
              type: "transform",
              params: { value: overlay.blendMode },
              enabled: true,
            },
          ],
    opacity: 1,
    volume: 0,
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    keyframes: {},
    speed: 1,
  } as Clip;
}

/**
 * Materialise a bundled overlay, import it, and drop it on the overlay track.
 *
 * Returns the track and start time so a caller can report what happened.
 */
export async function placeStockOverlay(
  overlay: StockOverlay,
  startTime: number,
): Promise<{ trackId: string; assetId: string; startTime: number }> {
  // Overlays ship inside the binary; the backend writes one to the cache and
  // returns a real path the media importer can read.
  const path = await api.ensureStockOverlay(overlay.id);
  const asset = await importMediaPath(path);

  const trackId = pickOverlayTrackId(store().timeline.tracks);
  if (!trackId) throw new Error("Add a video track before placing overlays");

  store().addAsset(asset);
  store().addClipToTrack(trackId, buildStockOverlayClip(overlay, asset.id, startTime));

  return { trackId, assetId: asset.id, startTime };
}
