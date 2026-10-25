import { useEffect, useRef, useState } from "react";
import { useProjectStore } from "../store/projectStore";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { Clip, MediaAsset, Effect } from "../types/project";
import { evaluateKeyframes } from "../utils/keyframes";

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

function cssFilterFromEffects(
  effects: Effect[],
  keyframes?: Record<string, import("../types/project").Keyframe[]>,
  localTime?: number,
): string {
  const enabled = effects.filter((e) => e.enabled !== false && e.id !== "blend-mode");
  return enabled
    .map((effect) => {
      const value = effect.params.value as number;
      const kf = keyframes?.[`effects.${effect.id}`];
      const animatedValue =
        kf && typeof localTime === "number"
          ? evaluateKeyframes(kf, localTime) ?? value
          : value;
      switch (effect.id) {
        case "blur":
          return `blur(${animatedValue}px)`;
        case "brightness":
          return `brightness(${animatedValue}%)`;
        case "contrast":
          return `contrast(${animatedValue}%)`;
        case "saturate":
          return `saturate(${animatedValue}%)`;
        case "hue-rotate":
          return `hue-rotate(${animatedValue}deg)`;
        case "grayscale":
          return `grayscale(${animatedValue}%)`;
        case "sepia":
          return `sepia(${animatedValue}%)`;
        case "invert":
          return `invert(${animatedValue}%)`;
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

function hasChromaKey(effects: Effect[]): boolean {
  const effect = effects.find((e) => e.id === "chroma-key");
  return effect?.enabled === true;
}

function getChromaKeyParams(effects: Effect[]) {
  const effect = effects.find((e) => e.id === "chroma-key");
  if (!effect || effect.enabled === false) return null;
  return {
    color: (effect.params.color as string) || "#00ff00",
    similarity: Number(effect.params.similarity ?? 0.15),
    blend: Number(effect.params.blend ?? 0.1),
  };
}

function applyChromaKey(imageData: ImageData, keyColor: string, similarity: number, blend: number) {
  const r = parseInt(keyColor.slice(1, 3), 16);
  const g = parseInt(keyColor.slice(3, 5), 16);
  const b = parseInt(keyColor.slice(5, 7), 16);
  const data = imageData.data;
  const maxDistance = Math.sqrt(255 * 255 * 3);
  for (let i = 0; i < data.length; i += 4) {
    const dr = data[i] - r;
    const dg = data[i + 1] - g;
    const db = data[i + 2] - b;
    const distance = Math.sqrt(dr * dr + dg * dg + db * db) / maxDistance;
    if (distance < similarity) {
      data[i + 3] = 0;
    } else if (blend > 0 && distance < similarity + blend) {
      const t = (distance - similarity) / blend;
      data[i + 3] = Math.round(data[i + 3] * t);
    }
  }
}

export const VideoPreview: React.FC<VideoPreviewProps> = ({
  isPlaying,
  previewQuality = "full",
  onTimeUpdate,
}) => {
  const { timeline, playheadPosition, mediaBin, captions } = useProjectStore();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number | null>(null);
  const [activeLayers, setActiveLayers] = useState<ActiveLayer[]>([]);

  // Determine active clips per video track at the current playhead.
  useEffect(() => {
    const layers: ActiveLayer[] = [];
    for (const track of timeline.tracks) {
      if (track.type !== "video" || track.visible === false) continue;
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
  }, [timeline, playheadPosition, mediaBin, previewQuality]);

  // Seek each active video to the correct relative time.
  useEffect(() => {
    for (const layer of activeLayers) {
      const video = videoRefs.current.get(layer.clip.id);
      if (!video) continue;
      const speed = layer.clip.speed ?? 1;
      const relativeTime = layer.clip.offset + (playheadPosition - layer.clip.startTime) * speed;
      if (Math.abs(video.currentTime - relativeTime) > 0.05) {
        video.currentTime = Math.max(0, relativeTime);
      }
    }
  }, [playheadPosition, activeLayers]);

  // Play/pause all active videos and keep playback rate in sync.
  useEffect(() => {
    for (const layer of activeLayers) {
      const video = videoRefs.current.get(layer.clip.id);
      if (!video) continue;
      const speed = layer.clip.speed ?? 1;
      if (video.playbackRate !== speed) {
        video.playbackRate = speed;
      }
      if (isPlaying) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    }
  }, [isPlaying, activeLayers]);

  const needsCanvas = activeLayers.some((layer) => hasChromaKey(layer.clip.effects));

  // Canvas-based chroma-key preview.
  useEffect(() => {
    if (!needsCanvas) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return;
    }
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      if (canvas.width !== rect.width || canvas.height !== rect.height) {
        canvas.width = rect.width;
        canvas.height = rect.height;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      for (let i = 0; i < activeLayers.length; i++) {
        const layer = activeLayers[i];
        const video = videoRefs.current.get(layer.clip.id);
        if (!video || video.readyState < 2) continue;

        const params = getChromaKeyParams(layer.clip.effects);
        if (params) {
          const off = document.createElement("canvas");
          off.width = video.videoWidth || canvas.width;
          off.height = video.videoHeight || canvas.height;
          const offCtx = off.getContext("2d");
          if (!offCtx) continue;
          offCtx.drawImage(video, 0, 0, off.width, off.height);
          const imageData = offCtx.getImageData(0, 0, off.width, off.height);
          applyChromaKey(imageData, params.color, params.similarity, params.blend);
          offCtx.putImageData(imageData, 0, 0);
          ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
        } else {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        }
      }

      rafRef.current = requestAnimationFrame(draw);
    };

    draw();
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [needsCanvas, activeLayers]);

  const handleTimeUpdate = (layer: ActiveLayer) => {
    const video = videoRefs.current.get(layer.clip.id);
    if (!video || !onTimeUpdate) return;
    const speed = layer.clip.speed ?? 1;
    const absoluteTime = layer.clip.startTime + (video.currentTime - layer.clip.offset) / speed;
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
          <div className="relative w-full h-full" style={{ visibility: needsCanvas ? "hidden" : "visible" }}>
            {activeLayers.map((layer, index) => {
              const { clip } = layer;
              const localTime = Math.max(
                0,
                Math.min(clip.duration, playheadPosition - clip.startTime),
              );

              const keyframes = clip.keyframes ?? {};
              const baseTransform = clip.transform ?? {
                x: 0,
                y: 0,
                scaleX: 1,
                scaleY: 1,
                rotation: 0,
              };
              const transform = {
                x: evaluateKeyframes(keyframes["transform.x"], localTime) ?? baseTransform.x,
                y: evaluateKeyframes(keyframes["transform.y"], localTime) ?? baseTransform.y,
                scaleX: evaluateKeyframes(keyframes["transform.scaleX"], localTime) ?? baseTransform.scaleX,
                scaleY: evaluateKeyframes(keyframes["transform.scaleY"], localTime) ?? baseTransform.scaleY,
                rotation: evaluateKeyframes(keyframes["transform.rotation"], localTime) ?? baseTransform.rotation,
              };
              const opacity = evaluateKeyframes(keyframes.opacity, localTime) ?? (clip.opacity ?? 1);
              const filter = cssFilterFromEffects(clip.effects, keyframes, localTime);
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
                />
              );
            })}
          </div>
          {needsCanvas && (
            <canvas
              ref={canvasRef}
              className="absolute inset-0 w-full h-full object-contain"
              style={{ zIndex: activeLayers.length + 1 }}
            />
          )}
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
