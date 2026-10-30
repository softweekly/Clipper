import type { Clip, MediaAsset, Track } from "../types/project";

/**
 * Video tracks render bottom-to-top in the order they appear in the timeline, so
 * the last video track is the correct place for overlay content such as titles,
 * stickers, and template layers.
 */
export function pickOverlayTrackId(tracks: Track[]): string | undefined {
  const videoTracks = tracks.filter((track) => track.type === "video");
  if (videoTracks.length === 0) return undefined;
  return videoTracks[videoTracks.length - 1].id;
}

/** Default clip duration for still-image assets (stickers, images, templates). */
export const DEFAULT_IMAGE_DURATION = 5;

/**
 * Where a new clip should start so it lands *after* everything already on the
 * track.
 *
 * Recordings used to be dropped at the playhead, so every take covered the one
 * before it. Appending keeps each take visible and in order.
 */
export function appendStartForTrack(
  clips: { startTime: number; duration: number }[],
): number {
  return clips.reduce(
    (end, clip) => Math.max(end, clip.startTime + clip.duration),
    0,
  );
}

export interface OverlayInsertContext {
  timelineTracks: Track[];
  playheadPosition: number;
  addAsset: (asset: MediaAsset) => void;
  addClipToTrack: (trackId: string, clip: Omit<Clip, "id">) => void;
}

export interface OverlayInsertOptions {
  /** Absolute path to the image on disk. */
  path: string;
  name: string;
  duration?: number;
  /** Position along the timeline; defaults to the playhead. */
  startTime?: number;
  /** Uniform scale applied to the clip transform (1 = full frame). */
  scale?: number;
  /** Vertical/horizontal offset in pixels. */
  offsetX?: number;
  offsetY?: number;
  opacity?: number;
  trackId?: string;
}

/**
 * Add an image file (sticker, badge, imported overlay) to the media bin and place
 * it on an overlay track above the current video.
 *
 * Returns the created asset and clip ids, or an error string when there is no
 * video track available.
 */
export function insertImageOverlay(
  context: OverlayInsertContext,
  options: OverlayInsertOptions,
): { assetId: string; trackId: string } | { error: string } {
  const trackId = options.trackId ?? pickOverlayTrackId(context.timelineTracks);
  if (!trackId) {
    return { error: "Add a video track before placing overlays." };
  }

  const assetId = `overlay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const duration = options.duration ?? 3;
  const scale = options.scale ?? 0.35;

  context.addAsset({
    id: assetId,
    path: options.path,
    name: options.name,
    duration: DEFAULT_IMAGE_DURATION,
    type: "image",
    resolution: { width: 0, height: 0 },
  });

  context.addClipToTrack(trackId, {
    assetId,
    startTime: options.startTime ?? context.playheadPosition,
    duration,
    offset: 0,
    layer: 1,
    effects: [],
    opacity: options.opacity ?? 1,
    volume: 0,
    transform: {
      x: options.offsetX ?? 0,
      y: options.offsetY ?? 0,
      scaleX: scale,
      scaleY: scale,
      rotation: 0,
    },
    keyframes: {},
    speed: 1,
  });

  return { assetId, trackId };
}
