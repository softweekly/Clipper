import { useEffect, useRef, useState } from "react";
import { BarChart3 } from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { Clip, MediaAsset, Effect } from "../types/project";
import { evaluateKeyframes } from "../utils/keyframes";
import { sourceTimeAt, speedAt } from "../lib/renderSegments";
import { clipTimelineTimeForSource } from "../lib/speedCurve";
import { previewPathFor, type PreviewQuality } from "../services/proxies";
import { ScopesPanel } from "./ScopesPanel";

interface VideoPreviewProps {
  isPlaying: boolean;
  previewQuality?: PreviewQuality;
  onTimeUpdate?: (time: number) => void;
  sourceAssetId?: string | null;
  onSourcePlaybackState?: (isPlaying: boolean) => void;
  isLooping?: boolean;
}

interface ActiveLayer {
  clip: Clip;
  asset: MediaAsset;
  src?: string;
  isText?: boolean;
  isImage?: boolean;
  text?: string;
  textStyle?: { fontSize: number; fontWeight: string; color: string; background: string; position: "center" | "lower_third" | "top" };
}

function getVideoSrc(asset: MediaAsset, quality: PreviewQuality = "auto"): string | undefined {
  const path = previewPathFor(asset, quality);
  if (!path) return undefined;
  if (/^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("/") || path.startsWith("\\\\")) {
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
  previewQuality = "auto",
  onTimeUpdate,
  sourceAssetId,
  onSourcePlaybackState,
  isLooping = false,
}) => {
  const { timeline, playheadPosition, mediaBin, captions } = useProjectStore();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const sourceMediaRef = useRef<HTMLMediaElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const offscreenCanvases = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const rafRef = useRef<number | null>(null);
  const [activeLayers, setActiveLayers] = useState<ActiveLayer[]>([]);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [showScopes, setShowScopes] = useState(false);
  const [scopesVideo, setScopesVideo] = useState<HTMLVideoElement | null>(null);
  const sourceAsset = sourceAssetId
    ? mediaBin.find((asset) => asset.id === sourceAssetId)
    : undefined;
  const sourceSrc = sourceAsset ? getVideoSrc(sourceAsset, previewQuality) : undefined;

  useEffect(() => {
    setPlaybackError(null);
  }, [sourceSrc]);

  // Feed the scopes panel the video element of the first visual layer.
  useEffect(() => {
    const first = activeLayers.find((layer) => !layer.isText && !layer.isImage);
    setScopesVideo(first ? videoRefs.current.get(first.clip.id) ?? null : null);
  }, [activeLayers]);

  // Determine active clips per video track at the current playhead,
  // or a single source asset if in source preview mode.
  useEffect(() => {
    const layers: ActiveLayer[] = [];
    if (sourceAssetId) {
      const asset = mediaBin.find((a) => a.id === sourceAssetId);
      if (asset?.path) {
        const src = getVideoSrc(asset, previewQuality);
        if (src) {
          layers.push({
            clip: {
              id: `source-${sourceAssetId}`,
              assetId: asset.id,
              startTime: 0,
              duration: asset.duration,
              offset: 0,
              layer: 0,
              effects: [],
              opacity: 1,
              volume: 1,
              transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
              keyframes: {},
              speed: 1,
            } as Clip,
            asset,
            src,
          });
        }
      }
    } else {
      for (const track of timeline.tracks) {
        if (track.type !== "video" || track.visible === false) continue;
        const clip = track.clips.find(
          (c) => playheadPosition >= c.startTime && playheadPosition <= c.startTime + c.duration,
        );
        if (!clip) continue;
        const asset = mediaBin.find((a) => a.id === clip.assetId);
        if (!asset) continue;

        if (asset.type === "text") {
          const textEffect = clip.effects.find((e) => e.id === "text-overlay" && e.enabled !== false);
          layers.push({
            clip,
            asset,
            isText: true,
            text: (textEffect?.params.text as string) || asset.name,
            textStyle: textEffect?.params.style as ActiveLayer["textStyle"],
          });
        } else if (asset.path) {
          const src = getVideoSrc(asset, previewQuality);
          if (src) {
            layers.push({ clip, asset, src, isImage: asset.type === "image" });
          }
        }
      }
    }
    setActiveLayers(layers);
  }, [timeline, playheadPosition, mediaBin, previewQuality, sourceAssetId]);

  // Seek each active video to the correct relative time.
  useEffect(() => {
    if (sourceAssetId) return;

    for (const layer of activeLayers) {
      const video = videoRefs.current.get(layer.clip.id);
      if (!video) continue;
      const localTime = Math.max(
        0,
        Math.min(layer.clip.duration, playheadPosition - layer.clip.startTime),
      );
      const relativeTime = layer.clip.offset + sourceTimeAt(layer.clip, localTime);
      if (Math.abs(video.currentTime - relativeTime) > 0.05) {
        video.currentTime = Math.max(0, relativeTime);
      }
    }
  }, [playheadPosition, activeLayers, sourceAssetId]);

  // Play/pause all active videos and keep playback rate in sync.
  useEffect(() => {
    if (sourceAssetId) {
      const media = sourceMediaRef.current;
      if (!media) return;

      if (isPlaying) {
        void media.play().catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          setPlaybackError(`Playback failed: ${message}`);
          onSourcePlaybackState?.(false);
        });
      } else {
        media.pause();
      }
      return;
    }

    for (const layer of activeLayers) {
      const video = videoRefs.current.get(layer.clip.id);
      if (!video) continue;
      if (isPlaying) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    }
  }, [isPlaying, activeLayers, sourceAssetId, onSourcePlaybackState]);

  // Keep the playback rate in sync with the speed ramp as the playhead moves.
  useEffect(() => {
    for (const layer of activeLayers) {
      const video = videoRefs.current.get(layer.clip.id);
      if (!video) continue;
      const clip = layer.clip;
      const localTime = Math.max(
        0,
        Math.min(clip.duration, playheadPosition - clip.startTime),
      );
      // Follow the curve's instantaneous rate (ramp, freeform or constant).
      const speed = speedAt(clip, localTime);
      const safeSpeed = Math.max(0.0625, Math.min(16, speed));
      if (video.playbackRate !== safeSpeed) {
        video.playbackRate = safeSpeed;
      }
    }
  }, [activeLayers, playheadPosition]);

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
          let off = offscreenCanvases.current.get(layer.clip.id);
          if (!off || off.width !== video.videoWidth || off.height !== video.videoHeight) {
            off = document.createElement("canvas");
            off.width = video.videoWidth || canvas.width;
            off.height = video.videoHeight || canvas.height;
            offscreenCanvases.current.set(layer.clip.id, off);
          }
          const offCtx = off.getContext("2d", { willReadFrequently: true });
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
    if (sourceAssetId) {
      onTimeUpdate(video.currentTime);
      return;
    }
    // Inverse of the curve: the playback element advances in source time, so a
    // constant `speed` divisor is wrong for a ramped or freeform clip.
    const absoluteTime =
      layer.clip.startTime +
      clipTimelineTimeForSource(layer.clip, video.currentTime - layer.clip.offset);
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
      <button
        type="button"
        onClick={() => setShowScopes((value) => !value)}
        className={`absolute right-3 top-3 z-40 flex items-center gap-1 rounded border px-2 py-1 text-[10px] transition ${
          showScopes
            ? "bg-[#1a3a2a] border-[#2a4a2a] text-green-400"
            : "bg-[#161616]/80 border-[#2a2a2a] text-[#777] hover:text-[#aaa]"
        }`}
      >
        <BarChart3 size={11} />
        Scopes
      </button>

      {sourceAsset?.type === "image" && sourceSrc ? (
        <img
          data-testid="source-preview-image"
          src={sourceSrc}
          alt={sourceAsset.name}
          className="max-w-full max-h-full object-contain"
        />
      ) : sourceAsset?.type === "audio" && sourceSrc ? (
        <audio
          data-testid="source-preview-audio"
          ref={(element) => {
            sourceMediaRef.current = element;
          }}
          src={sourceSrc}
          controls
          loop={isLooping}
          onPlay={() => onSourcePlaybackState?.(true)}
          onPause={() => onSourcePlaybackState?.(false)}
          onEnded={() => onSourcePlaybackState?.(false)}
          onTimeUpdate={(event) => onTimeUpdate?.(event.currentTarget.currentTime)}
          onError={() => setPlaybackError("Unable to play this audio file. Check its format and file access.")}
          className="w-4/5"
        />
      ) : activeLayers.length > 0 ? (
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

              if (layer.isText) {
                const style = layer.textStyle ?? {
                  fontSize: 48,
                  fontWeight: "bold",
                  color: "#ffffff",
                  background: "transparent",
                  position: "center",
                };
                let alignClass = "items-center justify-center";
                if (style.position === "top") alignClass = "items-start justify-center pt-12";
                if (style.position === "lower_third") alignClass = "items-end justify-center pb-12";
                return (
                  <div
                    key={`text-${layer.clip.id}`}
                    className={`absolute inset-0 flex ${alignClass} pointer-events-none`}
                    style={{
                      opacity,
                      mixBlendMode: mixBlendMode === "normal" ? undefined : (mixBlendMode as React.CSSProperties["mixBlendMode"]),
                      transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scaleX}, ${transform.scaleY}) rotate(${transform.rotation}deg)`,
                      zIndex: index + 10,
                    }}
                  >
                    <span
                      className="text-center px-4 py-2"
                      style={{
                        fontSize: style.fontSize,
                        fontWeight: style.fontWeight,
                        color: style.color,
                        background: style.background,
                        textShadow: "0 1px 4px rgba(0,0,0,0.8)",
                        lineHeight: 1.1,
                      }}
                    >
                      {layer.text}
                    </span>
                  </div>
                );
              }

              if (layer.isImage) {
                return (
                  <img
                    key={`image-${layer.clip.id}`}
                    data-testid="preview-image-layer"
                    src={layer.src}
                    alt={layer.asset.name}
                    className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                    style={{
                      filter,
                      opacity,
                      mixBlendMode:
                        mixBlendMode === "normal"
                          ? undefined
                          : (mixBlendMode as React.CSSProperties["mixBlendMode"]),
                      transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scaleX}, ${transform.scaleY}) rotate(${transform.rotation}deg)`,
                      zIndex: index + 1,
                    }}
                  />
                );
              }

              return (
                <video
                  key={layer.clip.id}
                  data-testid={sourceAssetId ? "source-preview-video" : "preview-layer-video"}
                  ref={(el) => {
                    if (el) videoRefs.current.set(layer.clip.id, el);
                    else videoRefs.current.delete(layer.clip.id);
                    if (sourceAssetId) sourceMediaRef.current = el;
                  }}
                  src={layer.src}
                  controls={Boolean(sourceAssetId)}
                  loop={Boolean(sourceAssetId) && isLooping}
                  className="absolute inset-0 w-full h-full object-contain"
                  style={{
                    filter,
                    opacity,
                    mixBlendMode: mixBlendMode === "normal" ? undefined : (mixBlendMode as React.CSSProperties["mixBlendMode"]),
                    transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scaleX}, ${transform.scaleY}) rotate(${transform.rotation}deg)`,
                    willChange: "transform, opacity",
                    zIndex: index,
                    pointerEvents: sourceAssetId ? "auto" : "none",
                  }}
                  onTimeUpdate={() => handleTimeUpdate(layer)}
                  onPlay={sourceAssetId ? () => onSourcePlaybackState?.(true) : undefined}
                  onPause={sourceAssetId ? () => onSourcePlaybackState?.(false) : undefined}
                  onEnded={sourceAssetId ? () => onSourcePlaybackState?.(false) : undefined}
                  onError={sourceAssetId ? () => setPlaybackError("Unable to play this video. Check its format and file access.") : undefined}
                  // Timeline audio is owned by the AudioMixer (it applies clip,
                  // track and master volume plus keyframes). Letting the <video>
                  // play the same sound too doubled it and beat against the mixer's
                  // element, which is what made timeline playback sound wrong.
                  muted={index > 0 || !sourceAssetId}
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
          {sourceAssetId && playbackError && (
            <div role="alert" className="absolute bottom-3 left-3 right-3 z-50 rounded bg-red-950/90 px-3 py-2 text-xs text-red-200">
              {playbackError}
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
      {showScopes && <ScopesPanel video={scopesVideo} />}
    </div>
  );
};
