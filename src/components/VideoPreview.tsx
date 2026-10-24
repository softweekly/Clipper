import { useEffect, useRef, useState } from "react";
import { useProjectStore } from "../store/projectStore";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { Clip, MediaAsset, Effect } from "../types/project";

interface VideoPreviewProps {
  isPlaying: boolean;
  previewQuality?: "full" | "half" | "quarter";
  onTimeUpdate?: (time: number) => void;
}

interface ActiveLayer {
  clip: Clip;
  asset: MediaAsset;
  src: string;
}

function getVideoSrc(asset: MediaAsset, quality: "full" | "half" | "quarter" = "full"): string | undefined {
  let path = asset.path;
  if (quality !== "full" && asset.proxyPath) {
    path = asset.proxyPath;
  }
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

function cssFilterFromEffects(effects: Effect[]): string {
  const enabled = effects.filter((e) => e.enabled !== false && e.id !== "blend-mode");
  return enabled
    .map((effect) => {
      const value = effect.params.value as number;
      switch (effect.id) {
        case "blur":
          return `blur(${value}px)`;
        case "brightness":
          return `brightness(${value}%)`;
        case "contrast":
          return `contrast(${value}%)`;
        case "saturate":
          return `saturate(${value}%)`;
        case "hue-rotate":
          return `hue-rotate(${value}deg)`;
        case "grayscale":
          return `grayscale(${value}%)`;
        case "sepia":
          return `sepia(${value}%)`;
        case "invert":
          return `invert(${value}%)`;
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join(" ");
}

function blendModeFromEffects(effects: Effect[]): string {
  const blend = effects.find((e) => e.id === "blend-mode" && e.enabled !== false);
  return (blend?.params.value as string) || "normal";
}

export const VideoPreview: React.FC<VideoPreviewProps> = ({
  isPlaying,
  previewQuality = "full",
  onTimeUpdate,
}) => {
  const { timeline, playheadPosition, mediaBin, captions } = useProjectStore();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const [activeLayers, setActiveLayers] = useState<ActiveLayer[]>([]);

  // Determine active clips per video track at the current playhead.
  useEffect(() => {
    const layers: ActiveLayer[] = [];
    for (const track of timeline.tracks) {
      if (track.type !== "video") continue;
      const clip = track.clips.find(
        (c) => playheadPosition >= c.startTime && playheadPosition <= c.startTime + c.duration,
      );
      if (!clip) continue;
      const asset = mediaBin.find((a) => a.id === clip.assetId);
      if (!asset?.path) continue;
      const src = getVideoSrc(asset, previewQuality);
      if (!src) continue;
      layers.push({ clip, asset, src });
    }
    setActiveLayers(layers);
  }, [timeline, playheadPosition, mediaBin]);

  // Seek each active video to the correct relative time.
  useEffect(() => {
    for (const layer of activeLayers) {
      const video = videoRefs.current.get(layer.clip.id);
      if (!video) continue;
      const relativeTime = playheadPosition - layer.clip.startTime + layer.clip.offset;
      if (Math.abs(video.currentTime - relativeTime) > 0.05) {
        video.currentTime = Math.max(0, relativeTime);
      }
    }
  }, [playheadPosition, activeLayers]);

  // Play/pause all active videos.
  useEffect(() => {
    for (const layer of activeLayers) {
      const video = videoRefs.current.get(layer.clip.id);
      if (!video) continue;
      if (isPlaying) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    }
  }, [isPlaying, activeLayers]);

  const handleTimeUpdate = (layer: ActiveLayer) => {
    const video = videoRefs.current.get(layer.clip.id);
    if (!video || !onTimeUpdate) return;
    const absoluteTime = video.currentTime - layer.clip.offset + layer.clip.startTime;
    onTimeUpdate(absoluteTime);
  };

  const currentCaption = captions.find(
    (c) => playheadPosition >= c.startTime && playheadPosition <= c.endTime,
  );

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full flex items-center justify-center bg-black overflow-hidden"
      style={{ willChange: "contents" }}
    >
      {activeLayers.length > 0 ? (
        <>
          <div className="relative w-full h-full">
            {activeLayers.map((layer, index) => {
              const { clip } = layer;
              const transform = clip.transform ?? {
                x: 0,
                y: 0,
                scaleX: 1,
                scaleY: 1,
                rotation: 0,
              };
              const opacity = clip.opacity ?? 1;
              const filter = cssFilterFromEffects(clip.effects);
              const mixBlendMode = blendModeFromEffects(clip.effects);

              return (
                <video
                  key={layer.clip.id}
                  ref={(el) => {
                    if (el) videoRefs.current.set(layer.clip.id, el);
                    else videoRefs.current.delete(layer.clip.id);
                  }}
                  src={layer.src}
                  className="absolute inset-0 w-full h-full object-contain"
                  style={{
                    filter,
                    opacity,
                    mixBlendMode: mixBlendMode === "normal" ? undefined : (mixBlendMode as React.CSSProperties["mixBlendMode"]),
                    transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scaleX}, ${transform.scaleY}) rotate(${transform.rotation}deg)`,
                    willChange: "transform, opacity",
                    zIndex: index,
                    pointerEvents: "none",
                  }}
                  onTimeUpdate={() => handleTimeUpdate(layer)}
                  muted={index > 0}
                  playsInline
                  decode="async"
                />
              );
            })}
          </div>
          {currentCaption && (
            <div className="absolute bottom-12 left-1/2 -translate-x-1/2 bg-black/70 text-white px-4 py-1.5 rounded text-sm font-medium max-w-[80%] text-center z-50">
              {currentCaption.text}
            </div>
          )}
        </>
      ) : (
        <div className="text-[#555] text-sm flex flex-col items-center gap-3">
          <div className="w-16 h-16 rounded-full border-2 border-dashed border-[#444] flex items-center justify-center">
            <span className="text-2xl text-[#444]">▶</span>
          </div>
          <span>No media at current playhead</span>
        </div>
      )}
    </div>
  );
};
