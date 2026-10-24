import { useEffect, useRef } from "react";
import { useProjectStore } from "../store/projectStore";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { MediaAsset } from "../types/project";

interface AudioMixerProps {
  isPlaying: boolean;
  playheadPosition: number;
}

function getAudioSrc(asset: MediaAsset): string | undefined {
  let path = asset.path;
  if (!path) return undefined;
  if (path.includes(":\\") || path.startsWith("/")) {
    try {
      return convertFileSrc(path);
    } catch {
      return path;
    }
  }
  return path;
}

export const AudioMixer: React.FC<AudioMixerProps> = ({
  isPlaying,
  playheadPosition,
}) => {
  const { timeline, mediaBin } = useProjectStore();
  const contextRef = useRef<AudioContext | null>(null);
  const elementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());

  // Determine active audio clips at the current playhead.
  const activeClips = timeline.tracks
    .filter((t) => t.type === "audio" || t.type === "video")
    .flatMap((track) =>
      track.clips
        .filter(
          (c) =>
            playheadPosition >= c.startTime &&
            playheadPosition <= c.startTime + c.duration,
        )
        .map((clip) => ({ trackId: track.id, clip, asset: mediaBin.find((a) => a.id === clip.assetId) })),
    )
    .filter((item): item is { trackId: string; clip: typeof item.clip; asset: MediaAsset } => !!item.asset?.path);

  useEffect(() => {
    if (!contextRef.current) {
      const AudioContextClass = (window as typeof window & { AudioContext: typeof AudioContext; webkitAudioContext: typeof AudioContext }).AudioContext || (window as typeof window & { AudioContext: typeof AudioContext; webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        contextRef.current = new AudioContextClass();
      }
    }
  }, []);

  useEffect(() => {
    const context = contextRef.current;
    if (!context) return;

    // Resume context on first interaction / play.
    if (isPlaying && context.state === "suspended") {
      context.resume().catch(() => {});
    }

    // Remove elements for clips that are no longer active.
    const activeKeys = new Set(activeClips.map((item) => `${item.trackId}-${item.clip.id}`));
    for (const [key, el] of elementsRef.current.entries()) {
      if (!activeKeys.has(key)) {
        el.pause();
        el.src = "";
        el.remove();
        elementsRef.current.delete(key);
      }
    }

    // Create/update audio elements for active clips.
    for (const { trackId, clip, asset } of activeClips) {
      const key = `${trackId}-${clip.id}`;
      let el = elementsRef.current.get(key);
      if (!el) {
        el = document.createElement("audio");
        el.crossOrigin = "anonymous";
        el.preload = "auto";
        el.style.display = "none";
        document.body.appendChild(el);
        elementsRef.current.set(key, el);

        try {
          const source = context.createMediaElementSource(el);
          source.connect(context.destination);
        } catch {
          // Already connected or context closed.
        }
      }

      const src = getAudioSrc(asset);
      if (src && el.src !== src) {
        el.src = src;
        el.load();
      }

      const relativeTime = playheadPosition - clip.startTime + clip.offset;
      if (Math.abs(el.currentTime - relativeTime) > 0.05) {
        el.currentTime = Math.max(0, relativeTime);
      }
      el.volume = Math.max(0, Math.min(1, clip.volume ?? 1));
      el.muted = false;

      if (isPlaying) {
        el.play().catch(() => {});
      } else {
        el.pause();
      }
    }

    return () => {
      for (const el of elementsRef.current.values()) {
        el.pause();
      }
    };
  }, [activeClips, isPlaying, playheadPosition]);

  // No visible UI.
  return null;
};
