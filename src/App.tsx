import React, { useState, useEffect, useCallback } from "react";
import { MediaBin } from "./components/MediaBin";
import { FilmoraTimeline } from "./components/FilmoraTimeline";
import { DualViewer } from "./components/DualViewer";
import { EditorToolbar } from "./components/EditorToolbar";
import { SettingsModal, type AiSettings } from "./components/SettingsModal";
import { EffectsPanel } from "./components/EffectsPanel";
import { RecordingPanel } from "./components/RecordingPanel";
import { TransitionsPanel } from "./components/TransitionsPanel";
import { TitlesLibrary } from "./components/TitlesLibrary";
import { AudioLibrary } from "./components/AudioLibrary";
import { FiltersLibrary } from "./components/FiltersLibrary";
import { StickersLibrary } from "./components/StickersLibrary";
import { TemplatesLibrary } from "./components/TemplatesLibrary";
import { AiChat } from "./components/AiChat";
import { AudioMixer } from "./components/AudioMixer";
import { ExportDialog } from "./components/ExportDialog";
import { RenderQueuePanel } from "./components/RenderQueuePanel";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { RenderSegment, RenderLayer } from "./services/api";
import { api } from "./services/api";
import { importMediaPath } from "./services/mediaImport";
import { projectService } from "./services/projectService";
import { useProjectStore } from "./store/projectStore";
import type { MediaAsset, ProjectState } from "./types/project";
import {
  Film,
  Music,
  Type,
  Wand2,
  Sparkles,
  Image,
  Clapperboard,
  Settings,
  Download,
  Layers,
  MessageSquare,
  Save,
  FolderOpen,
  Monitor,
  Volume2,
} from "lucide-react";

type TopTab = "media" | "audio" | "titles" | "transitions" | "effects" | "filters" | "stickers" | "templates" | "record";

export const App: React.FC = () => {
  const [activeTopTab, setActiveTopTab] = useState<TopTab>("media");
  const [viewerMode, setViewerMode] = useState<"single" | "dual">("single");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false);
  const [isMixerOpen, setIsMixerOpen] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [aiSettings, setAiSettings] = useState<AiSettings>(() => {
    try {
      const raw = localStorage.getItem("clipper-ai-settings");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AiSettings>;
        return {
          provider: parsed.provider ?? "ollama",
          baseUrl: parsed.baseUrl ?? "http://localhost:11434",
          apiKey: parsed.apiKey ?? null,
          model: parsed.model ?? "llama3.2",
          ollamaUrl: parsed.ollamaUrl ?? parsed.baseUrl ?? "http://localhost:11434",
          falEnabled: parsed.falEnabled ?? false,
          falModel: parsed.falModel ?? "fal-ai/luma-dream-machine",
          falImageModel: parsed.falImageModel ?? "fal-ai/flux/dev",
          falImageToVideoModel: parsed.falImageToVideoModel ?? "fal-ai/luma-dream-machine",
          falEnhancePrompt: parsed.falEnhancePrompt ?? true,
          falDefaultDuration: parsed.falDefaultDuration ?? 5,
        };
      }
    } catch {
      // Ignore parse errors.
    }
    return {
      provider: "ollama",
      baseUrl: "http://localhost:11434",
      apiKey: null,
      model: "llama3.2",
      ollamaUrl: "http://localhost:11434",
      falEnabled: false,
      falModel: "fal-ai/luma-dream-machine",
      falImageModel: "fal-ai/flux/dev",
      falImageToVideoModel: "fal-ai/luma-dream-machine",
      falEnhancePrompt: true,
      falDefaultDuration: 5,
    };
  });

  // Sync AI provider config to the Tauri backend whenever settings change.
  useEffect(() => {
    void api.setAiProviderConfig({
      provider: aiSettings.provider,
      baseUrl: aiSettings.baseUrl,
      apiKey: aiSettings.apiKey,
      model: aiSettings.model,
    });
  }, [aiSettings.provider, aiSettings.baseUrl, aiSettings.apiKey, aiSettings.model]);

  const [recentProjects, setRecentProjects] = useState<string[]>([]);
  const [showRecent, setShowRecent] = useState(false);
  const [previewQuality, setPreviewQuality] = useState<"full" | "half" | "quarter">("full");
  const [encoder, setEncoder] = useState<string | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [gridEnabled, setGridEnabled] = useState(true);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isRenderQueueOpen, setIsRenderQueueOpen] = useState(false);
  const [exportSegments, setExportSegments] = useState<RenderSegment[]>([]);

  const {
    timeline,
    playheadPosition,
    addAsset,
    addClipToTrack,
    addCaptions,
    mediaBin,
    resolution,
    name,
    loadProject: loadProjectState,
    undo,
    redo,
    captions,
    transitions,
  } = useProjectStore();

  // Report the encoder FFmpeg would actually pick, instead of a hardcoded label.
  useEffect(() => {
    let cancelled = false;
    void api
      .detectHwEncoders()
      .then((encoders) => {
        if (cancelled) return;
        const list = Array.isArray(encoders) ? encoders : [];
        setEncoder(list[0] ?? "libx264");
      })
      .catch(() => {
        if (!cancelled) setEncoder("libx264");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const sync = async () => {
      const state: ProjectState = {
        id: "project-1",
        name,
        resolution,
        timeline,
        mediaBin,
        captions,
        transitions,
        masterVolume: 1,
      };
      try {
        await invoke("sync_mcp_state", { state: JSON.stringify(state) });
      } catch (e) {
        // MCP bridge is best-effort; don't spam the user.
        console.error("MCP state sync failed", e);
      }
    };
    void sync();
  }, [timeline, mediaBin, captions, transitions, resolution, name]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    void (async () => {
      unlisten = await listen<{
        id: number;
        tool: string;
        args: Record<string, unknown>;
      }>("mcp:tool-request", async (event) => {
        if (cancelled) return;
        const { id, tool, args } = event.payload;
        let result: Record<string, unknown> | unknown;

        try {
          switch (tool) {
            case "get_media_metadata": {
              const path = String(args.path ?? "");
              result = await api.fetchMediaMetadata(path);
              break;
            }
            case "add_asset": {
              const path = String(args.path ?? "");
              const asset = await importMediaPath(path);
              addAsset(asset);
              result = { asset_id: asset.id, name: asset.name, duration: asset.duration };
              break;
            }
            case "add_clip": {
              const assetId = String(args.asset_id ?? "");
              const startTime = Number(args.start_time ?? 0);
              const duration = Number(args.duration ?? 5);
              const offset = Number(args.offset ?? 0);
              const videoTrack = timeline.tracks.find((t) => t.type === "video");
              if (!videoTrack) throw new Error("No video track available");
              addClipToTrack(videoTrack.id, {
                assetId,
                startTime,
                duration,
                offset,
                layer: 0,
                effects: [],
                opacity: 1,
                volume: 1,
                transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
                keyframes: {},
              });
              result = { added: true };
              break;
            }
            case "export_video": {
              const outputPath = String(args.output_path ?? "");
              const segments = buildRenderSegments(
                timeline.tracks,
                mediaBin,
                transitions,
                effectsToFfmpegFilter,
              );
              if (segments.length === 0) throw new Error("No timeline content to export");
              await api.exportTimeline(segments, {
                outputPath,
                resolution,
                captions,
              });
              result = { output_path: outputPath };
              break;
            }
            case "generate_captions": {
              const path = String(args.path ?? "");
              const segments = await api.generateCaptions(path);
              addCaptions(segments);
              result = { segments };
              break;
            }
            default:
              throw new Error(`Unsupported MCP tool: ${tool}`);
          }
        } catch (e) {
          result = { error: e instanceof Error ? e.message : String(e) };
        }

        try {
          await invoke("mcp_action_response", { id, result });
        } catch (e) {
          console.error("MCP action response failed", e);
        }
      });
    })();

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, [
    addAsset,
    addClipToTrack,
    addCaptions,
    timeline,
    mediaBin,
    transitions,
    captions,
    resolution,
  ]);

  // Autosave every 60 seconds when the project has content.
  useEffect(() => {
    const hasContent = timeline.tracks.some((t) => t.clips.length > 0) || mediaBin.length > 0;
    if (!hasContent) return;

    const id = setInterval(() => {
      const state: ProjectState = {
        id: "project-1",
        name,
        resolution,
        timeline,
        mediaBin,
        captions,
        transitions,
        masterVolume: 1,
      };
      void projectService.autosave(state);
    }, 60000);

    return () => clearInterval(id);
  }, [timeline, mediaBin, resolution, name, captions]);

  const handleImport = useCallback((assets: MediaAsset[]) => {
    for (const asset of assets) {
      addAsset(asset);
    }
  }, [addAsset]);

  const handlePlayPause = () => {
    setIsPlaying((p) => !p);
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        undo();
      } else if (e.ctrlKey && (e.key === "y" || e.key === "Y")) {
        e.preventDefault();
        redo();
      } else if (e.key === " ") {
        e.preventDefault();
        handlePlayPause();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [undo, redo, handlePlayPause]);

  const handleExport = () => {
    const segments = buildRenderSegments(
      timeline.tracks,
      mediaBin,
      transitions,
      effectsToFfmpegFilter,
    );

    if (segments.length === 0) {
      alert("No clips on the timeline to export.");
      return;
    }

    setExportSegments(segments);
    setIsExportOpen(true);
  };

  const buildRenderSegments = (
    tracks: typeof timeline.tracks,
    assets: typeof mediaBin,
    allTransitions: typeof transitions,
    filterFn: (effects: { id: string; params: Record<string, unknown>; enabled?: boolean }[]) => string | undefined,
  ): RenderSegment[] => {
    const videoTracks = tracks.filter((t) => t.type === "video");
    const activeVideoTracks = videoTracks.filter((t) => t.clips.length > 0);

    // Fast single-track path with transitions.
    if (activeVideoTracks.length === 1 && allTransitions.length === 0) {
      return buildSingleTrackSegments(activeVideoTracks[0], assets, filterFn);
    }

    // Multi-track interval compositing.
    return buildMultiTrackSegments(videoTracks, assets, allTransitions, filterFn);
  };

  const buildSingleTrackSegments = (
    track: (typeof timeline.tracks)[number],
    assets: typeof mediaBin,
    filterFn: (effects: { id: string; params: Record<string, unknown>; enabled?: boolean }[]) => string | undefined,
  ): RenderSegment[] => {
    const sortedClips = [...track.clips].sort((a, b) => a.startTime - b.startTime);
    return sortedClips
      .map((clip) => {
        const asset = assets.find((a) => a.id === clip.assetId);
        if (!asset?.path) return null;
        const layerDuration = clip.duration * (clip.speed ?? 1);
        const kfs = buildClipKeyframes(clip, 0, clip.duration);
        return {
          duration: clip.duration,
          layers: [
            {
              path: asset.path,
              offset: clip.offset,
              duration: layerDuration,
              opacity: clip.opacity,
              opacityKeyframes: kfs.opacityKeyframes,
              volume: clip.volume,
              volumeKeyframes: clip.keyframes?.volume,
              audioFilter: getAudioFilter(clip.effects),
              speed: clip.speed,
              transform: clip.transform,
              transformXKeyframes: kfs.transformXKeyframes,
              transformYKeyframes: kfs.transformYKeyframes,
              transformScaleXKeyframes: kfs.transformScaleXKeyframes,
              transformScaleYKeyframes: kfs.transformScaleYKeyframes,
              transformRotationKeyframes: kfs.transformRotationKeyframes,
              effectKeyframes: kfs.effectKeyframes,
              blendMode: getBlendMode(clip.effects),
              filter: filterFn(clip.effects),
            },
          ],
        };
      })
      .filter((seg): seg is NonNullable<typeof seg> => seg !== null);
  };

  const getAudioFilter = (
    effects: { id: string; params: Record<string, unknown>; enabled?: boolean }[],
  ): string | undefined => {
    const filters: string[] = [];
    const normalize = effects.find((e) => e.id === "audio-normalize" && e.enabled !== false);
    if (normalize) {
      filters.push("loudnorm=I=-16:TP=-1.5:LRA=11");
    }
    const noiseReduction = effects.find(
      (e) => e.id === "audio-noise-reduction" && e.enabled !== false,
    );
    if (noiseReduction) {
      filters.push("afftdn=nr=80:nf=-25");
    }
    return filters.length === 0 ? undefined : filters.join(",");
  };

  const adjustVolumeKeyframes = (
    keyframes:
      | { time: number; value: number; interpolation: "linear" | "hold" }[]
      | undefined,
    clipOffset: number,
    layerOffset: number,
    duration: number,
  ):
    | { time: number; value: number; interpolation: "linear" | "hold" }[]
    | undefined => {
    return adjustKeyframes(keyframes, clipOffset, layerOffset, duration);
  };

  const adjustKeyframes = (
    keyframes:
      | { time: number; value: number; interpolation: "linear" | "hold" }[]
      | undefined,
    clipOffset: number,
    layerOffset: number,
    duration: number,
  ):
    | { time: number; value: number; interpolation: "linear" | "hold" }[]
    | undefined => {
    if (!keyframes || keyframes.length === 0) return undefined;
    const offset = layerOffset - clipOffset;
    return keyframes
      .map((kf) => ({ ...kf, time: kf.time - offset }))
      .filter((kf) => kf.time >= -0.001 && kf.time <= duration + 0.001)
      .map((kf) => ({ ...kf, time: Math.max(0, kf.time) }));
  };

  const buildClipKeyframes = (
    clip: (typeof timeline.tracks)[number]["clips"][number],
    layerOffsetInClipTime: number,
    layerDuration: number,
  ) => {
    const keyframes = clip.keyframes ?? {};
    return {
      opacityKeyframes: adjustKeyframes(keyframes.opacity, 0, layerOffsetInClipTime, layerDuration),
      transformXKeyframes: adjustKeyframes(keyframes["transform.x"], 0, layerOffsetInClipTime, layerDuration),
      transformYKeyframes: adjustKeyframes(keyframes["transform.y"], 0, layerOffsetInClipTime, layerDuration),
      transformScaleXKeyframes: adjustKeyframes(keyframes["transform.scaleX"], 0, layerOffsetInClipTime, layerDuration),
      transformScaleYKeyframes: adjustKeyframes(keyframes["transform.scaleY"], 0, layerOffsetInClipTime, layerDuration),
      transformRotationKeyframes: adjustKeyframes(keyframes["transform.rotation"], 0, layerOffsetInClipTime, layerDuration),
      effectKeyframes: Object.fromEntries(
        Object.entries(keyframes)
          .filter(([k]) => k.startsWith("effects."))
          .map(([k, v]) => [
            k.replace("effects.", ""),
            adjustKeyframes(v, 0, layerOffsetInClipTime, layerDuration),
          ]),
      ) as Record<string, { time: number; value: number; interpolation: "linear" | "hold" }[]>,
    };
  };

  const buildMultiTrackSegments = (
    videoTracks: (typeof timeline.tracks)[number][],
    assets: typeof mediaBin,
    allTransitions: typeof transitions,
    filterFn: (effects: { id: string; params: Record<string, unknown>; enabled?: boolean }[]) => string | undefined,
  ): RenderSegment[] => {
    const allClips = videoTracks.flatMap((track) =>
      track.clips.map((clip) => ({ ...clip, trackId: track.id })),
    );
    if (allClips.length === 0) return [];

    // Collect all time boundaries including transition cut points.
    const boundaries = new Set<number>();
    for (const clip of allClips) {
      boundaries.add(clip.startTime);
      boundaries.add(clip.startTime + clip.duration);
    }
    for (const t of allTransitions) {
      const fromClip = allClips.find((c) => c.id === t.fromClipId);
      const toClip = allClips.find((c) => c.id === t.toClipId);
      if (!fromClip || !toClip) continue;
      const half = Math.min(t.duration / 2, fromClip.duration, toClip.duration);
      if (half <= 0.05) continue;
      const cut = fromClip.startTime + fromClip.duration;
      boundaries.add(Math.max(0, cut - half));
      boundaries.add(cut + half);
    }
    const sorted = Array.from(boundaries).sort((a, b) => a - b);

    const segments: RenderSegment[] = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      const start = sorted[i];
      const end = sorted[i + 1];
      const intervalDuration = end - start;
      if (intervalDuration < 0.001) continue;

      const layers: RenderLayer[] = [];
      for (const track of videoTracks) {
        const clipAtStart = track.clips.find(
          (c) => start >= c.startTime && start < c.startTime + c.duration,
        );

        if (clipAtStart) {
          const asset = assets.find((a) => a.id === clipAtStart.assetId);
          if (!asset?.path) continue;

          const clipEnd = clipAtStart.startTime + clipAtStart.duration;
          const nextOnTrack = track.clips.find(
            (c) => Math.abs(c.startTime - clipEnd) < 0.02,
          );
          const activeTransition = nextOnTrack
            ? allTransitions.find(
                (t) => t.trackId === track.id && t.fromClipId === clipAtStart.id && t.toClipId === nextOnTrack?.id,
              )
            : undefined;

          if (activeTransition && nextOnTrack && start + intervalDuration > clipEnd - activeTransition.duration / 2) {
            const half = Math.min(
              activeTransition.duration / 2,
              clipAtStart.duration,
              nextOnTrack.duration,
            );
            if (half > 0.05) {
              const nextAsset = nextOnTrack && assets.find((a) => a.id === nextOnTrack.assetId);
              if (nextAsset?.path) {
                const layerOffsetInClipTime = clipAtStart.duration - half;
                const layerDuration = intervalDuration * (clipAtStart.speed ?? 1);
                const kfs = buildClipKeyframes(clipAtStart, layerOffsetInClipTime, intervalDuration);
                layers.push({
                  path: asset.path,
                  offset: clipAtStart.offset + layerOffsetInClipTime * (clipAtStart.speed ?? 1),
                  duration: layerDuration,
                  opacity: clipAtStart.opacity,
                  opacityKeyframes: kfs.opacityKeyframes,
                  volume: clipAtStart.volume,
                  volumeKeyframes: adjustVolumeKeyframes(
                    clipAtStart.keyframes?.volume,
                    0,
                    start - clipAtStart.startTime,
                    intervalDuration,
                  ),
                  audioFilter: getAudioFilter(clipAtStart.effects),
                  speed: clipAtStart.speed,
                  transform: clipAtStart.transform,
                  transformXKeyframes: kfs.transformXKeyframes,
                  transformYKeyframes: kfs.transformYKeyframes,
                  transformScaleXKeyframes: kfs.transformScaleXKeyframes,
                  transformScaleYKeyframes: kfs.transformScaleYKeyframes,
                  transformRotationKeyframes: kfs.transformRotationKeyframes,
                  effectKeyframes: kfs.effectKeyframes,
                  blendMode: getBlendMode(clipAtStart.effects),
                  filter: filterFn(clipAtStart.effects),
                  transition: {
                    toPath: nextAsset.path,
                    toOffset: nextOnTrack.offset,
                    type: activeTransition.type,
                    duration: activeTransition.duration,
                  },
                });
                continue;
              }
            }
          }

          const layerOffsetInClipTime = start - clipAtStart.startTime;
          const layerDuration = intervalDuration * (clipAtStart.speed ?? 1);
          const kfs = buildClipKeyframes(clipAtStart, layerOffsetInClipTime, intervalDuration);
          layers.push({
            path: asset.path,
            offset: clipAtStart.offset + layerOffsetInClipTime * (clipAtStart.speed ?? 1),
            duration: layerDuration,
            opacity: clipAtStart.opacity,
            opacityKeyframes: kfs.opacityKeyframes,
            volume: clipAtStart.volume,
            volumeKeyframes: adjustVolumeKeyframes(
              clipAtStart.keyframes?.volume,
              0,
              layerOffsetInClipTime,
              intervalDuration,
            ),
            audioFilter: getAudioFilter(clipAtStart.effects),
            speed: clipAtStart.speed,
            transform: clipAtStart.transform,
            transformXKeyframes: kfs.transformXKeyframes,
            transformYKeyframes: kfs.transformYKeyframes,
            transformScaleXKeyframes: kfs.transformScaleXKeyframes,
            transformScaleYKeyframes: kfs.transformScaleYKeyframes,
            transformRotationKeyframes: kfs.transformRotationKeyframes,
            effectKeyframes: kfs.effectKeyframes,
            blendMode: getBlendMode(clipAtStart.effects),
            filter: filterFn(clipAtStart.effects),
          });
        }
      }

      if (layers.length > 0) {
        segments.push({ duration: intervalDuration, layers });
      }
    }

    return mergeIdenticalSegments(segments);
  };

  const mergeIdenticalSegments = (segments: RenderSegment[]): RenderSegment[] => {
    if (segments.length === 0) return [];
    const merged: RenderSegment[] = [segments[0]];
    for (let i = 1; i < segments.length; i++) {
      const prev = merged[merged.length - 1];
      const curr = segments[i];
      if (layerSetsEqual(prev.layers, curr.layers)) {
        prev.duration += curr.duration;
      } else {
        merged.push(curr);
      }
    }
    return merged;
  };

  const layerSetsEqual = (a?: RenderLayer[], b?: RenderLayer[]): boolean => {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i].path !== b[i].path) return false;
      if (Math.abs(a[i].offset - b[i].offset) > 0.001) return false;
      if (Math.abs((a[i].opacity ?? 1) - (b[i].opacity ?? 1)) > 0.01) return false;
      if (Math.abs((a[i].volume ?? 1) - (b[i].volume ?? 1)) > 0.01) return false;
      if (JSON.stringify(a[i].volumeKeyframes ?? []) !== JSON.stringify(b[i].volumeKeyframes ?? [])) return false;
      if (JSON.stringify(a[i].opacityKeyframes ?? []) !== JSON.stringify(b[i].opacityKeyframes ?? [])) return false;
      if (JSON.stringify(a[i].transformXKeyframes ?? []) !== JSON.stringify(b[i].transformXKeyframes ?? [])) return false;
      if (JSON.stringify(a[i].transformYKeyframes ?? []) !== JSON.stringify(b[i].transformYKeyframes ?? [])) return false;
      if (JSON.stringify(a[i].transformScaleXKeyframes ?? []) !== JSON.stringify(b[i].transformScaleXKeyframes ?? [])) return false;
      if (JSON.stringify(a[i].transformScaleYKeyframes ?? []) !== JSON.stringify(b[i].transformScaleYKeyframes ?? [])) return false;
      if (JSON.stringify(a[i].transformRotationKeyframes ?? []) !== JSON.stringify(b[i].transformRotationKeyframes ?? [])) return false;
      if (JSON.stringify(a[i].effectKeyframes ?? {}) !== JSON.stringify(b[i].effectKeyframes ?? {})) return false;
      if (Math.abs((a[i].speed ?? 1) - (b[i].speed ?? 1)) > 0.001) return false;
      if ((a[i].blendMode ?? "normal") !== (b[i].blendMode ?? "normal")) return false;
      if (a[i].filter !== b[i].filter) return false;
    }
    return true;
  };

  const getBlendMode = (effects: { id: string; params: Record<string, unknown>; enabled?: boolean }[]): string => {
    const blend = effects.find((e) => e.id === "blend-mode" && e.enabled !== false);
    return (blend?.params.value as string) || "normal";
  };

  const effectsToFfmpegFilter = (effects: { id: string; params: Record<string, unknown>; enabled?: boolean }[]): string | undefined => {
    const parts: string[] = [];
    for (const effect of effects) {
      if (effect.enabled === false) continue;
      const value = effect.params.value as number | string;
      switch (effect.id) {
        case "blur":
          parts.push(`boxblur=${value}:${value}`);
          break;
        case "brightness":
          parts.push(`eq=brightness=${((value as number) - 100) / 100}`);
          break;
        case "contrast":
          parts.push(`eq=contrast=${(value as number) / 100}`);
          break;
        case "saturate":
          parts.push(`eq=saturation=${(value as number) / 100}`);
          break;
        case "hue-rotate":
          parts.push(`hue=h=${(value as number) * 3.14159 / 180}`);
          break;
        case "grayscale":
          if ((value as number) > 0) parts.push(`colorchannelmixer=.3:.4:.3:0:.3:.4:.3:0:.3:.4:.3`);
          break;
        case "sepia":
          if ((value as number) > 0) parts.push(`colorchannelmixer=.39:.769:.189:0:.349:.686:.168:0:.272:.534:.131`);
          break;
        case "invert":
          if ((value as number) > 0) parts.push(`negate`);
          break;
        case "lut": {
          const path = (value as string).replace(/'/g, "'\\''");
          if (path) parts.push(`lut3d=file='${path}'`);
          break;
        }
        case "chroma-key": {
          const params = effect.params as Record<string, unknown>;
          const color = (params.color as string) || "#00ff00";
          const similarity = Number(params.similarity ?? 0.15);
          const blend = Number(params.blend ?? 0.1);
          const hex = color.replace("#", "0x");
          parts.push(
            `chromakey=color=${hex}:similarity=${similarity.toFixed(2)}:blend=${blend.toFixed(2)}`,
          );
          break;
        }
      }
    }
    return parts.length > 0 ? parts.join(",") : undefined;
  };

  const handleSave = async () => {
    try {
      const state: ProjectState = {
        id: "project-1",
        name,
        resolution,
        timeline,
        mediaBin,
        captions,
        transitions,
        masterVolume: 1,
      };
      await projectService.saveProject(state);
    } catch (e) {
      alert("Save failed: " + e);
    }
  };

  const handleLoad = async () => {
    try {
      const state = await projectService.loadProject();
      if (state) {
        loadProjectState(state);
        setRecentProjects(projectService.getRecentProjects());
      }
    } catch (e) {
      alert("Load failed: " + e);
    }
  };

  const handleLoadRecent = async (path: string) => {
    try {
      const state = await projectService.loadProjectAtPath(path);
      if (state) {
        loadProjectState(state);
        setRecentProjects(projectService.getRecentProjects());
      }
    } catch (e) {
      alert("Load failed: " + e);
    }
  };

  const topTabs: { id: TopTab; label: string; icon: React.ElementType }[] = [
    { id: "media", label: "Media", icon: Film },
    { id: "audio", label: "Audio", icon: Music },
    { id: "titles", label: "Titles", icon: Type },
    { id: "transitions", label: "Transitions", icon: Wand2 },
    { id: "effects", label: "Effects", icon: Sparkles },
    { id: "filters", label: "Filters", icon: Image },
    { id: "stickers", label: "Stickers", icon: Clapperboard },
    { id: "templates", label: "Templates", icon: Layers },
    { id: "record", label: "Record", icon: Monitor },
  ];

  return (
    <div
      data-testid="app-container"
      className="h-screen w-screen bg-[#0a0a0a] text-white flex flex-col overflow-hidden font-sans select-none"
    >
      {/* Top bar: menu + tabs + actions */}
      <header className="h-[58px] bg-[#121212] border-b border-[#222] flex flex-col z-20">
        {/* Menu row */}
        <div className="h-6 flex items-center px-3 justify-between border-b border-[#1a1a1a]">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5">
              <div className="w-5 h-5 bg-gradient-to-br from-[#1a7a4a] to-[#0f4a2a] rounded-sm rotate-45" />
              <span className="font-bold text-sm tracking-tight text-[#eee]">CLIPPER</span>
            </div>
            <button
              onClick={() => setIsMixerOpen(!isMixerOpen)}
              className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium transition ml-4 ${
                isMixerOpen ? "bg-[#1a3a5a] text-blue-300" : "text-[#aaa] hover:text-white hover:bg-[#222]"
              }`}
            >
              <Volume2 size={12} />
              Mixer
            </button>
            <nav className="flex items-center gap-3 text-[10px] text-[#999] ml-2">
              <button className="hover:text-white">File</button>
              <button className="hover:text-white">Edit</button>
              <button className="hover:text-white">Tools</button>
              <button className="hover:text-white">View</button>
              <button className="hover:text-white">Help</button>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setIsAiPanelOpen(!isAiPanelOpen)}
              className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium transition ${
                isAiPanelOpen ? "bg-[#1a3a5a] text-blue-300" : "text-[#aaa] hover:text-white hover:bg-[#222]"
              }`}
            >
              <MessageSquare size={12} />
              AI Director
            </button>
            <button
              onClick={handleSave}
              className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium text-[#aaa] hover:text-white hover:bg-[#222] transition"
              title="Save Project"
            >
              <Save size={12} />
              Save
            </button>
            <button
              onClick={handleLoad}
              className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium text-[#aaa] hover:text-white hover:bg-[#222] transition"
              title="Load Project"
            >
              <FolderOpen size={12} />
              Open
            </button>
            {recentProjects.length > 0 && (
              <div className="relative">
                <button
                  onClick={() => setShowRecent(!showRecent)}
                  className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium text-[#aaa] hover:text-white hover:bg-[#222] transition"
                >
                  Recent
                </button>
                {showRecent && (
                  <div className="absolute right-0 top-7 w-56 bg-[#1a1a1a] border border-[#333] rounded shadow-lg z-50 py-1">
                    {recentProjects.map((path) => (
                      <button
                        key={path}
                        onClick={() => {
                          void handleLoadRecent(path);
                          setShowRecent(false);
                        }}
                        className="w-full text-left px-3 py-1.5 text-[10px] text-[#ccc] hover:bg-[#2a2a2a] truncate"
                        title={path}
                      >
                        {path.split(/[\\/]/).pop() || path}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <button
              onClick={() => setIsRenderQueueOpen(true)}
              className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium text-[#aaa] hover:text-white hover:bg-[#222] transition"
              title="Render Queue"
            >
              <Film size={12} />
              Queue
            </button>
            <button
              onClick={() => setIsSettingsOpen(true)}
              className="p-1 rounded text-[#aaa] hover:text-white hover:bg-[#222] transition"
              title="Settings"
            >
              <Settings size={14} />
            </button>
            <button
              data-testid="export-button"
              onClick={handleExport}
              className="bg-[#00c853] hover:bg-[#00e060] text-black text-xs font-bold px-4 py-1 rounded flex items-center gap-1.5 transition"
            >
              <Download size={14} />
              Export
            </button>
          </div>
        </div>

        {/* Resource tabs row */}
        <div className="h-[34px] flex items-center px-2 gap-1">
          {topTabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTopTab(tab.id)}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-[11px] font-medium transition ${
                activeTopTab === tab.id
                  ? "bg-[#1f1f1f] text-white"
                  : "text-[#999] hover:text-white hover:bg-[#1a1a1a]"
              }`}
            >
              <tab.icon size={13} />
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main workspace */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left source panel */}
        <aside
          data-testid="source-panel"
          className="flex-shrink-0 w-72 bg-[#121212] border-r border-[#222] transition-all duration-200"
        >
          {activeTopTab === "media" && (
            <MediaBin
              onImport={handleImport}
              onSelectAsset={setSelectedAssetId}
              onOpenRecord={() => setActiveTopTab("record")}
            />
          )}
          {activeTopTab === "audio" && <AudioLibrary selectedClipId={selectedClipId} />}
          {activeTopTab === "titles" && <TitlesLibrary />}
          {activeTopTab === "transitions" && <TransitionsPanel />}
          {activeTopTab === "effects" && <EffectsPanel selectedClipId={selectedClipId} />}
          {activeTopTab === "filters" && <FiltersLibrary selectedClipId={selectedClipId} />}
          {activeTopTab === "stickers" && <StickersLibrary />}
          {activeTopTab === "templates" && <TemplatesLibrary />}
          {activeTopTab === "record" && <RecordingPanel />}
        </aside>

        {/* Center preview + timeline */}
        <div className="flex-1 flex flex-col overflow-hidden bg-[#0a0a0a]">
          <DualViewer
            viewerMode={viewerMode}
            onToggleViewerMode={() => setViewerMode((m) => (m === "single" ? "dual" : "single"))}
            selectedAssetId={selectedAssetId}
            previewQuality={previewQuality}
            onPreviewQualityChange={setPreviewQuality}
            isPlaying={isPlaying}
            setIsPlaying={setIsPlaying}
            isLooping={isLooping}
            onToggleLoop={() => setIsLooping((l) => !l)}
          />

          {/* Timeline area */}
          <EditorToolbar
            selectedAssetId={selectedAssetId}
            onActiveTabChange={(tab) => setActiveTopTab(tab as TopTab)}
            snapEnabled={snapEnabled}
            onToggleSnap={() => setSnapEnabled((s) => !s)}
            gridEnabled={gridEnabled}
            onToggleGrid={() => setGridEnabled((g) => !g)}
            onZoomIn={() => setTimelineZoom((z) => Math.min(z * 1.25, 8))}
            onZoomOut={() => setTimelineZoom((z) => Math.max(z / 1.25, 0.25))}
            falEnabled={aiSettings.falEnabled}
            falImageToVideoModel={aiSettings.falImageToVideoModel}
            falDefaultDuration={aiSettings.falDefaultDuration}
            falEnhancePrompt={aiSettings.falEnhancePrompt}
          />

          <div data-testid="timeline-area" className="h-[260px] flex-shrink-0 border-t border-[#222]">
            <FilmoraTimeline
              onClipSelect={(id) => setSelectedClipId(id)}
              onPlayheadDrag={() => {}}
              snapEnabled={snapEnabled}
              gridEnabled={gridEnabled}
              zoom={timelineZoom}
            />
          </div>
        </div>

        {/* Right AI panel */}
        <aside
          className={`flex-shrink-0 bg-[#121212] border-l border-[#222] transition-all duration-200 overflow-hidden ${
            isAiPanelOpen ? "w-80 opacity-100" : "w-0 opacity-0"
          }`}
        >
          <AiChat settings={aiSettings} selectedClipId={selectedClipId} />
        </aside>
      </div>

      <AudioMixer
        isPlaying={isPlaying}
        playheadPosition={playheadPosition}
        isOpen={isMixerOpen}
      />

      <ExportDialog
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        segments={exportSegments}
        captions={captions}
        resolution={resolution}
        defaultFilename={`${name.replace(/\s+/g, "_") || "export"}.mp4`}
      />

      <RenderQueuePanel
        isOpen={isRenderQueueOpen}
        onClose={() => setIsRenderQueueOpen(false)}
      />

      {/* Footer */}
      <footer className="h-5 bg-[#0f0f0f] border-t border-[#1a1a1a] flex items-center px-3 justify-between text-[9px] text-[#666]">
        <div className="flex gap-4">
          <span>Ready</span>
          <span>
            Encoder: {encoder ? (encoder.includes("nvenc") ? "NVENC" : encoder.includes("amf") ? "AMF" : encoder.includes("qsv") ? "QuickSync" : "CPU (libx264)") : "detecting…"}
          </span>
        </div>
        <span>
          {resolution.width}x{resolution.height} @ {resolution.fps}fps
        </span>
      </footer>

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={aiSettings}
        onSave={(s) => setAiSettings(s)}
      />
    </div>
  );
};
