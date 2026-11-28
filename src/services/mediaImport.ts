import { api } from "./api";
import type { MediaAsset } from "../types/project";
import { DEFAULT_IMAGE_DURATION } from "../lib/timelinePlacement";

/** Extensions Clipper treats as video sources. */
export const VIDEO_EXTENSIONS = ["mp4", "mov", "avi", "mkv", "webm", "m4v"];
/** Extensions Clipper treats as audio sources. */
export const AUDIO_EXTENSIONS = ["mp3", "wav", "aac", "flac", "ogg", "m4a"];

export interface RawMediaMetadata {
  format?: { duration?: number };
  streams?: { width?: number; height?: number }[];
  is_vfr?: boolean;
}

function extensionOf(path: string): string {
  return path.split(".").pop()?.toLowerCase() ?? "";
}

/** Classify a file by extension (video, audio, or image). */
export function assetTypeFromName(path: string): MediaAsset["type"] {
  const extension = extensionOf(path);
  if (VIDEO_EXTENSIONS.includes(extension)) return "video";
  if (AUDIO_EXTENSIONS.includes(extension)) return "audio";
  return "image";
}

export function fileNameFromPath(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/**
 * Build a media asset from a file path plus ffprobe metadata.
 *
 * Still images have no intrinsic duration, so they receive the editable default
 * length instead of a zero-length clip.
 */
export function createMediaAsset(
  path: string,
  metadata: RawMediaMetadata = {},
  options: { name?: string; type?: MediaAsset["type"]; id?: string } = {},
): MediaAsset {
  const type = options.type ?? assetTypeFromName(path);
  const probedDuration = metadata.format?.duration ?? 0;
  return {
    id: options.id ?? Math.random().toString(36).slice(2, 11),
    path,
    name: options.name ?? fileNameFromPath(path),
    duration: type === "image" ? DEFAULT_IMAGE_DURATION : probedDuration,
    type,
    resolution: {
      width: metadata.streams?.[0]?.width ?? 0,
      height: metadata.streams?.[0]?.height ?? 0,
    },
    isVfr: metadata.is_vfr,
  };
}

/** Probe a file and build its media asset. Throws when ffprobe cannot read it. */
export async function importMediaPath(path: string): Promise<MediaAsset> {
  const metadata = (await api.fetchMediaMetadata(path)) as RawMediaMetadata;
  return createMediaAsset(path, metadata ?? {});
}
