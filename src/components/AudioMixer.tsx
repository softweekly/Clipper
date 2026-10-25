import { useEffect, useRef } from "react";
import { useProjectStore } from "../store/projectStore";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { Clip, Keyframe, MediaAsset } from "../types/project";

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

function evaluateKeyframes(keyframes: Keyframe[] | undefined, localTime: number): number {
  if (!keyframes || keyframes.length === 0) return 1;
  const sorted = keyframes.slice().sort((a, b) => a.time - b.time);
  if (localTime <= sorted[0].time) return sorted[0].value;
  if (localTime >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1].value;

  for (let i = 0; i < sorted.length - 1; i++) {
    const left = sorted[i];
    const right = sorted[i + 1];
    if (localTime >= left.time && localTime <= right.time) {
      if (left.interpolation === "hold" || right.interpolation === "hold") {
        return left.value;
      }
      const t = (localTime - left.time) / (right.time - left.time);
      return left.value + (right.value - left.value) * t;
    }
  }
  return sorted[sorted.length - 1].value;
}

export const AudioMixer: React.FC<AudioMixerProps> = ({
  isPlaying,
  playheadPosition,
}) => {
  const { timeline, mediaBin } = useProjectStore();
  const contextRef = useRef<AudioContext | null>(null);
  const elementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const gainsRef = useRef<Map<string, GainNode>>(new Map());

  // Determine active audio clips at the current playhead, honoring mute/solo.
  const anySolo = timeline.tracks.some(
    (t) => (t.type === "audio" || t.type === "video") && t.solo,
  );

  const activeClips = timeline.tracks
    .filter((t) => (t.type === "audio" || t.type === "video") && !t.muted && (t.solo || !anySolo))
    .flatMap((track) =>
      track.clips
        .filter(
          (c) =>
            playheadPosition >= c.startTime &&
            playheadPosition <= c.startTime + c.duration,
        )
        .map((clip) => ({
          trackId: track.id,
          clip,
          asset: mediaBin.find((a) => a.id === clip.assetId),
        })),
    )
    .filter(
      (
        item,
      ): item is {
        trackId: string;
        clip: Clip;
        asset: MediaAsset;
      } => !!item.asset?.path,
    );

  useEffect(() => {
    if (!contextRef.current) {
      const AudioContextClass =
        (
          window as typeof window &
            {
              AudioContext: typeof AudioContext;
              webkitAudioContext: typeof AudioContext;
            }
        ).AudioContext ||
        (
          window as typeof window &
            {
              AudioContext: typeof AudioContext;
              webkitAudioContext: typeof AudioContext;
            }
        ).webkitAudioContext;
      if (AudioContextClass) {
        contextRef.current = new AudioContextClass();
      }
    }
  }, []);

  useEffect(() => {
    const context = contextRef.current;
    if (!context) return;

    if (isPlaying && context.state === "suspended") {
      context.resume().catch(() => {});
    }

    const activeKeys = new Set(activeClips.map((item) => `${item.trackId}-${item.clip.id}`));

    // Remove elements for clips that are no longer active.
    for (const [key, el] of elementsRef.current.entries()) {
      if (!activeKeys.has(key)) {
        el.pause();
        el.src = "";
        el.remove();
        elementsRef.current.delete(key);
        gainsRef.current.get(key)?.disconnect();
        gainsRef.current.delete(key);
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

        const gain = context.createGain();
        gain.gain.value = 0;
        gainsRef.current.set(key, gain);

        try {
          const source = context.createMediaElementSource(el);
          source.connect(gain);
          gain.connect(context.destination);
        } catch {
          // Already connected or context closed.
        }
      }

      const src = getAudioSrc(asset);
      if (src && el.src !== src) {
        el.src = src;
        el.load();
      }

      const speed = clip.speed ?? 1;
      if (el.playbackRate !== speed) {
        el.playbackRate = speed;
      }

      const relativeTime = clip.offset + (playheadPosition - clip.startTime) * speed;

      const gainNode = gainsRef.current.get(key);
      if (gainNode) {
        const localTimelineTime = playheadPosition - clip.startTime;
        const envelope = evaluateKeyframes(clip.keyframes?.volume, localTimelineTime);
        const targetGain = Math.max(0, Math.min(1, clip.volume * envelope));

        try {
          const now = context.currentTime;
          // Cancel scheduled ramps so we can set a new baseline.
          gainNode.gain.cancelScheduledValues(now);
          gainNode.gain.setValueAtTime(targetGain, now);

          if (isPlaying && clip.keyframes?.volume) {
            // Schedule upcoming volume changes for smooth automation during playback.
            const sorted = clip.keyframes.volume
              .slice()
              .sort((a, b) => a.time - b.time)
              .filter((k) => k.time > localTimelineTime);
            for (const kf of sorted.slice(0, 8)) {
              const when = now + (kf.time - localTimelineTime) / speed;
              if (kf.interpolation === "linear") {
                gainNode.gain.linearRampToValueAtTime(
                  Math.max(0, Math.min(1, clip.volume * kf.value)),
                  when,
                );
              } else {
                gainNode.gain.setValueAtTime(
                  Math.max(0, Math.min(1, clip.volume * kf.value)),
                  when,
                );
              }
            }
          }
        } catch {
          // Context may be closed.
        }
      }

      if (Math.abs(el.currentTime - relativeTime) > 0.05) {
        el.currentTime = Math.max(0, relativeTime);
      }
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
