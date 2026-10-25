import type React from "react";
import { useState, useRef, useEffect } from "react";
import { api, type RenderSegment } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import { open } from "@tauri-apps/plugin-dialog";
import { projectService } from "../services/projectService";
import { parseDirectorResponse } from "../utils/aiDirector";
import type { ProjectState, MediaAsset, Clip } from "../types/project";

interface AiChatProps {
  settings: {
    ollamaUrl: string;
    model: string;
    falEnabled?: boolean;
    falModel?: string;
    falImageModel?: string;
    falImageToVideoModel?: string;
    falEnhancePrompt?: boolean;
    falDefaultDuration?: number;
  };
  selectedClipId?: string | null;
}

async function importMediaPath(path: string): Promise<MediaAsset | null> {
  const metadata = (await api.fetchMediaMetadata(path)) as {
    format?: { duration?: number };
    streams?: Array<{ width?: number; height?: number }>;
  };
  const ext = path.split(".").pop()?.toLowerCase() || "";
  const type = ["mp4", "mov", "avi", "mkv", "webm"].includes(ext)
    ? "video"
    : ["mp3", "wav", "aac", "flac", "ogg"].includes(ext)
      ? "audio"
      : "image";
  return {
    id: Math.random().toString(36).substr(2, 9),
    path,
    name: path.split(/[\\/]/).pop() || path,
    duration: metadata.format?.duration || 0,
    type,
    resolution: {
      width: metadata.streams?.[0]?.width || 0,
      height: metadata.streams?.[0]?.height || 0,
    },
  };
}

function addGeneratedClip(
  addClipToTrack: (trackId: string, clip: Omit<Clip, "id" | "groupId">) => void,
  asset: MediaAsset,
  insertAt: number,
) {
  addClipToTrack("v1", {
    assetId: asset.id,
    startTime: insertAt,
    duration: asset.duration,
    offset: 0,
    layer: 0,
    effects: [],
    opacity: 1,
    volume: 1,
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    keyframes: {},
  });
}

export const AiChat: React.FC<AiChatProps> = ({ settings, selectedClipId }) => {
  const [messages, setMessages] = useState<
    { role: "user" | "ai" | "status"; text: string }[]
  >([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [useFal, setUseFal] = useState(settings.falEnabled ?? false);
  const [falStatus, setFalStatus] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setUseFal(settings.falEnabled ?? false);
  }, [settings.falEnabled]);

  const {
    mediaBin,
    timeline,
    resolution,
    addAsset,
    addClipToTrack,
    setPlayheadPosition,
    updateClip,
    updateClipDuration,
    updateClipVolume,
    updateClipOpacity,
    updateClipTransform,
    updateClipSpeed,
    updateClipEffects,
    setClipKeyframe,
    applyClipAudioPreset,
  } = useProjectStore();

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let mounted = true;

    api.onFalGenerationStatus((payload) => {
      if (!mounted) return;
      setFalStatus(payload.status);
      if (payload.phase === "done" || payload.phase === "failed") {
        setTimeout(() => setFalStatus(null), 5000);
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      mounted = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, falStatus]);

  const buildContext = () => {
    const assets = mediaBin.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      duration: a.duration,
      resolution: a.resolution,
    }));
    const clips = timeline.tracks.flatMap((t) =>
      t.clips.map((c) => ({
        id: c.id,
        track: t.id,
        assetId: c.assetId,
        startTime: c.startTime,
        duration: c.duration,
        offset: c.offset,
      })),
    );
    return JSON.stringify({
      assets,
      clips,
      resolution,
      duration: timeline.duration,
      selectedClipId,
      falEnabled: useFal,
      falModel: settings.falModel,
      falImageModel: settings.falImageModel,
      falImageToVideoModel: settings.falImageToVideoModel,
    });
  };

  const runFalGeneration = async (
    tool: string,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    if (tool === "generate_video_with_fal") {
      const mode =
        (args.mode as string) === "image_to_video"
          ? "image_to_video"
          : "text_to_video";
      let imagePath: string | undefined;
      if (mode === "image_to_video") {
        const imageAssetId = args.image_asset_id as string | undefined;
        const explicitPath = args.image_path as string | undefined;
        if (imageAssetId) {
          const imageAsset = mediaBin.find((a) => a.id === imageAssetId);
          imagePath = imageAsset?.path;
        } else {
          imagePath = explicitPath;
        }
        if (!imagePath) {
          return { error: "image asset or path required for image-to-video" };
        }
      }

      const insertAt =
        (args.start_time as number) ?? Math.max(0, timeline.duration);
      const duration =
        (args.duration as number) ?? settings.falDefaultDuration ?? 5;
      const aspectRatio =
        (args.aspect_ratio as string) ??
        `${resolution.width}:${resolution.height}`;
      const enhancePrompt =
        typeof args.enhance_prompt === "boolean"
          ? args.enhance_prompt
          : (settings.falEnhancePrompt ?? true);
      const defaultModel =
        mode === "image_to_video"
          ? (settings.falImageToVideoModel ?? settings.falModel)
          : settings.falModel;
      const falModel =
        (args.model as string) ?? defaultModel ?? "fal-ai/luma-dream-machine";

      setFalStatus("Submitting to fal.ai...");
      const outputPath = await api.generateFalVideo({
        prompt: args.prompt as string,
        mode,
        duration,
        aspectRatio,
        imagePath,
        enhancePrompt,
        model: falModel,
      });

      const asset = await importMediaPath(outputPath);
      if (!asset) return { error: "Failed to import generated video" };
      addAsset(asset);
      addGeneratedClip(addClipToTrack, asset, insertAt);
      return {
        path: outputPath,
        assetId: asset.id,
        name: asset.name,
        duration: asset.duration,
        addedToTimeline: true,
        mode,
      };
    }

    if (tool === "generate_image_with_fal") {
      const aspectRatio =
        (args.aspect_ratio as string) ??
        `${resolution.width}:${resolution.height}`;
      const enhancePrompt =
        typeof args.enhance_prompt === "boolean"
          ? args.enhance_prompt
          : (settings.falEnhancePrompt ?? true);
      const imageModel =
        (args.model as string) ??
        settings.falImageModel ??
        "fal-ai/flux/dev";

      setFalStatus("Submitting image request to fal.ai...");
      const outputPath = await api.generateFalImage({
        prompt: args.prompt as string,
        aspectRatio,
        enhancePrompt,
        model: imageModel,
      });

      const asset = await importMediaPath(outputPath);
      if (!asset) return { error: "Failed to import generated image" };
      addAsset(asset);
      return {
        path: outputPath,
        assetId: asset.id,
        name: asset.name,
        type: asset.type,
      };
    }

    return { error: "unknown fal tool" };
  };

  const adjustSelectedClip = (
    clipId: string,
    action: string,
    value: number | undefined,
    effectId?: string,
  ): Record<string, unknown> => {
    const clip = timeline.tracks
      .flatMap((t) => t.clips)
      .find((c) => c.id === clipId);
    if (!clip) {
      return { error: "Selected clip not found" };
    }

    switch (action) {
      case "shorten_start": {
        const by = value ?? 1;
        const newDuration = Math.max(0.1, clip.duration - by);
        const trimmed = clip.duration - newDuration;
        updateClip(clipId, {
          startTime: clip.startTime + trimmed,
          duration: newDuration,
          offset: clip.offset + trimmed,
        });
        return { action, clipId, newDuration, newOffset: clip.offset + trimmed };
      }
      case "shorten_end": {
        const by = value ?? 1;
        updateClipDuration(clipId, Math.max(0.1, clip.duration - by));
        return { action, clipId, newDuration: Math.max(0.1, clip.duration - by) };
      }
      case "lengthen_start": {
        const by = value ?? 1;
        const newDuration = clip.duration + by;
        const newOffset = Math.max(0, clip.offset - by);
        const newStartTime = Math.max(0, clip.startTime - by);
        updateClip(clipId, {
          startTime: newStartTime,
          duration: newDuration,
          offset: newOffset,
        });
        return { action, clipId, newDuration, newOffset };
      }
      case "lengthen_end": {
        const by = value ?? 1;
        updateClipDuration(clipId, clip.duration + by);
        return { action, clipId, newDuration: clip.duration + by };
      }
      case "set_volume": {
        if (value === undefined) {
          return { error: "value required for set_volume" };
        }
        updateClipVolume(clipId, Math.max(0, Math.min(1, value)));
        return { action, clipId, volume: Math.max(0, Math.min(1, value)) };
      }
      case "set_opacity": {
        if (value === undefined) {
          return { error: "value required for set_opacity" };
        }
        updateClipOpacity(clipId, Math.max(0, Math.min(1, value)));
        return { action, clipId, opacity: Math.max(0, Math.min(1, value)) };
      }
      case "set_scale": {
        if (value === undefined) {
          return { error: "value required for set_scale" };
        }
        updateClipTransform(clipId, { ...clip.transform, scaleX: value, scaleY: value });
        return { action, clipId, scale: value };
      }
      case "set_rotation": {
        if (value === undefined) {
          return { error: "value required for set_rotation" };
        }
        updateClipTransform(clipId, { ...clip.transform, rotation: value });
        return { action, clipId, rotation: value };
      }
      case "set_x": {
        if (value === undefined) {
          return { error: "value required for set_x" };
        }
        updateClipTransform(clipId, { ...clip.transform, x: value });
        return { action, clipId, x: value };
      }
      case "set_y": {
        if (value === undefined) {
          return { error: "value required for set_y" };
        }
        updateClipTransform(clipId, { ...clip.transform, y: value });
        return { action, clipId, y: value };
      }
      case "set_speed": {
        if (value === undefined) {
          return { error: "value required for set_speed" };
        }
        updateClipSpeed(clipId, value);
        return { action, clipId, speed: value };
      }
      case "add_zoom": {
        const targetScale = value ?? 1.2;
        const current = clip.transform.scaleX;
        const mid = clip.duration / 2;
        const makeKeyframes = (propValue: number) => [
          { time: 0, value: current, interpolation: "linear" as const },
          { time: mid, value: propValue, interpolation: "linear" as const },
          { time: clip.duration, value: current, interpolation: "linear" as const },
        ];
        updateClip(clipId, {
          keyframes: {
            ...clip.keyframes,
            scaleX: makeKeyframes(targetScale),
            scaleY: makeKeyframes(targetScale),
          },
        });
        return { action, clipId, targetScale };
      }
      case "fade_volume_in": {
        applyClipAudioPreset(clipId, "fadeIn");
        return { action, clipId };
      }
      case "fade_volume_out": {
        applyClipAudioPreset(clipId, "fadeOut");
        return { action, clipId };
      }
      case "add_effect": {
        if (!effectId) {
          return { error: "effect_id required for add_effect" };
        }
        updateClipEffects(clipId, {
          id: effectId,
          type: "color",
          params: {},
          enabled: true,
        });
        return { action, clipId, effectId };
      }
      default:
        return { error: `Unsupported adjust_selected_clip action: ${action}` };
    }
  };

  const executeTool = async (tool: string, args: Record<string, unknown>) => {
    switch (tool) {
      case "get_media_metadata":
        return await api.getMetadata(args.path as string);

      case "add_asset": {
        const selected = await open({
          multiple: false,
          filters: [
            {
              name: "Media",
              extensions: [
                "mp4",
                "mov",
                "avi",
                "mkv",
                "mp3",
                "wav",
                "aac",
                "png",
                "jpg",
                "jpeg",
              ],
            },
            { name: "All files", extensions: ["*"] },
          ],
        });
        if (!selected || Array.isArray(selected)) {
          return { error: "No file selected" };
        }
        const metadata = (await api.fetchMediaMetadata(selected)) as {
          format?: { duration?: number };
          streams?: Array<{ width?: number; height?: number }>;
        };
        const ext = selected.split(".").pop()?.toLowerCase() || "";
        const type = ["mp4", "mov", "avi", "mkv", "webm"].includes(ext)
          ? "video"
          : ["mp3", "wav", "aac", "flac", "ogg"].includes(ext)
            ? "audio"
            : "image";
        const asset: MediaAsset = {
          id: Math.random().toString(36).substr(2, 9),
          path: selected,
          name: selected.split(/[\\/]/).pop() || selected,
          duration: metadata.format?.duration || 0,
          type,
          resolution: {
            width: metadata.streams?.[0]?.width || 0,
            height: metadata.streams?.[0]?.height || 0,
          },
        };
        addAsset(asset);
        return { assetId: asset.id, name: asset.name };
      }

      case "import_media_path": {
        const path = args.path as string;
        const asset = await importMediaPath(path);
        if (!asset) return { error: "Failed to import media" };
        addAsset(asset);
        return { assetId: asset.id, name: asset.name, duration: asset.duration };
      }

      case "generate_video_with_fal":
      case "generate_image_with_fal": {
        if (!useFal) {
          return { error: "fal.ai generation is disabled" };
        }
        const isVideo = tool === "generate_video_with_fal";
        const duration = isVideo
          ? ((args.duration as number) ?? settings.falDefaultDuration ?? 5)
          : 0;
        const estimatedCost = isVideo
          ? `~$${(duration * 0.25).toFixed(2)} (estimate only)`
          : "~$0.03–$0.10 (estimate only)";
        const confirmed = window.confirm(
          `This will use your fal.ai API key and may incur charges.\nEstimated cost: ${estimatedCost}\n\nDo you want to continue?`,
        );
        if (!confirmed) {
          return { cancelled: true };
        }
        return runFalGeneration(tool, args);
      }

      case "add_clip": {
        const asset = mediaBin.find((a) => a.id === (args.asset_id as string));
        if (!asset) return { error: "Asset not found" };
        addClipToTrack(args.track_id as string || "v1", {
          assetId: asset.id,
          startTime: (args.start_time as number) || 0,
          duration: (args.duration as number) || asset.duration,
          offset: (args.offset as number) || 0,
          layer: 0,
          effects: [],
          opacity: 1,
          volume: 1,
          transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
          keyframes: {},
        });
        return { added: true };
      }

      case "set_playhead": {
        setPlayheadPosition((args.time as number) || 0);
        return { time: args.time };
      }

      case "adjust_selected_clip": {
        const clipId = (args.clip_id as string) || selectedClipId;
        if (!clipId) {
          return { error: "No clip selected" };
        }
        return adjustSelectedClip(
          clipId,
          (args.action as string) || "",
          args.value as number | undefined,
          args.effect_id as string | undefined,
        );
      }

      case "add_keyframe": {
        const clipId = (args.clip_id as string) || selectedClipId;
        if (!clipId) {
          return { error: "No clip selected" };
        }
        const property = args.property as string;
        const time = args.time as number;
        const value = args.value as number;
        if (property === undefined || time === undefined || value === undefined) {
          return { error: "property, time, and value are required for add_keyframe" };
        }
        const interpolation = (args.interpolation as "linear" | "hold") || "linear";
        setClipKeyframe(clipId, property, { time, value, interpolation });
        return { clipId, property, time, value, interpolation };
      }

      case "export_timeline": {
        const segments: RenderSegment[] = [];
        for (const track of timeline.tracks) {
          for (const clip of track.clips) {
            const asset = mediaBin.find((a) => a.id === clip.assetId);
            if (!asset?.path) continue;
            segments.push({
              path: asset.path,
              offset: clip.offset,
              duration: clip.duration,
            });
          }
        }
        if (segments.length === 0) {
          return { error: "No clips to export" };
        }
        const { captions } = useProjectStore.getState();
        await api.exportTimeline(segments, {
          outputPath: (args.output_path as string) || "export_output.mp4",
          resolution,
          captions,
        });
        return { output: args.output_path || "export_output.mp4" };
      }

      case "save_project": {
        const { captions, transitions } = useProjectStore.getState();
        const state: ProjectState = {
          id: "project-1",
          name: "AI Project",
          resolution,
          timeline,
          mediaBin,
          captions,
          transitions,
        };
        await projectService.saveProject(state);
        return { saved: true };
      }

      case "trim_media":
        return await api.trimMedia(
          args.input_path as string,
          args.output_path as string,
          args.start as number,
          args.duration as number,
        );

      case "render_sequence":
        return await api.renderSequence(
          args.input_paths as string[],
          args.output_path as string,
        );

      case "start_recording":
        return await api.startRecording(
          args.output_path as string,
          args.crop || null,
          !!args.record_mic,
        );

      case "stop_recording":
        return await api.stopRecording();

      default:
        return { error: `Unknown tool: ${tool}` };
    }
  };

  const handleSend = async () => {
    if (!input.trim()) return;

    const userMsg = { role: "user" as const, text: input };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsLoading(true);

    try {
      const context = buildContext();
      const raw = await api.chatWithAi(settings.model, input, context);

      const parsed = parseDirectorResponse(raw);
      if (!parsed.ok) {
        setMessages((prev) => [
          ...prev,
          {
            role: "ai" as const,
            text: raw || `Error parsing AI response: ${parsed.error}`,
          },
        ]);
        setIsLoading(false);
        return;
      }

      const { response: directorResponse, tool_calls } = parsed.response;
      const results: Record<string, unknown>[] = [];
      for (const call of tool_calls) {
        const result = await executeTool(call.tool, call.args);
        results.push({ tool: call.tool, result });
      }

      let displayText = directorResponse || "";
      if (tool_calls.length > 0) {
        displayText += `\n\nExecuted ${tool_calls.length} tool(s): ${tool_calls
          .map((c) => c.tool)
          .join(", ")}.`;
      }

      setMessages((prev) => [
        ...prev,
        { role: "ai" as const, text: displayText.trim() },
      ]);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        { role: "ai" as const, text: `Error: ${error}` },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#121212] border-l border-[#222] w-full">
      <div className="p-4 border-b border-[#222] font-bold text-sm uppercase text-[#aaa] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
          AI Director
        </div>
        <span className="text-[10px] text-[#666] font-mono">{settings.model}</span>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 && (
          <div className="text-center py-10 space-y-2">
            <div className="text-3xl opacity-20">🤖</div>
            <p className="text-xs text-[#666]">
              Ready to direct. Try: &quot;Import a video and place it on the
              timeline at 5s&quot; or &quot;Export the project.&quot;
              {settings.falEnabled && (
                <>
                  {" "}
                  fal.ai generation is enabled — try &quot;Generate a
                  5-second clip of a sunset over the ocean&quot; or &quot;Create
                  an image of a futuristic city skyline.&quot;
                </>
              )}
            </p>
          </div>
        )}
        {messages.map((msg, i) => (
          <div
            key={i}
            className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[85%] p-3 rounded-xl text-sm shadow-sm ${
                msg.role === "user"
                  ? "bg-blue-600 text-white rounded-tr-none"
                  : msg.role === "status"
                    ? "bg-[#2a1a00] text-[#ffaa33] rounded-tl-none border border-[#3a2a00]"
                    : "bg-[#1a1a1a] text-[#ccc] rounded-tl-none border border-[#2a2a2a]"
              }`}
            >
              {msg.text}
            </div>
          </div>
        ))}
        {isLoading && (
          <div className="flex justify-start">
            <div className="bg-[#1a1a1a] text-[#888] p-3 rounded-xl text-xs animate-pulse border border-[#2a2a2a] rounded-tl-none">
              AI Director is thinking...
            </div>
          </div>
        )}
        {falStatus && (
          <div className="flex justify-start">
            <div className="bg-[#2a1a00] text-[#ffaa33] p-3 rounded-xl text-xs border border-[#3a2a00] rounded-tl-none flex items-center gap-2">
              <span className="w-2 h-2 bg-yellow-500 rounded-full animate-pulse" />
              {falStatus}
            </div>
          </div>
        )}
      </div>

      <div className="p-3 border-t border-[#222] bg-[#121212]/80 backdrop-blur-sm">
        {settings.falEnabled && (
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[10px] text-[#aaa]">Use fal.ai for generation</span>
            <button
              onClick={() => setUseFal(!useFal)}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition ${
                useFal ? "bg-purple-600" : "bg-[#333]"
              }`}
            >
              <span
                className={`inline-block h-2.5 w-2.5 transform rounded-full bg-white transition ${
                  useFal ? "translate-x-4" : "translate-x-0.5"
                }`}
              />
            </button>
          </div>
        )}
        <div className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSend()}
            className="flex-1 bg-[#0a0a0a] border border-[#333] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500 transition"
            placeholder="Command the director..."
          />
          <button
            onClick={handleSend}
            disabled={isLoading}
            className="bg-blue-600 hover:bg-blue-700 px-3 py-2 rounded-lg transition disabled:opacity-50 font-bold"
          >
            ➔
          </button>
        </div>
      </div>
    </div>
  );
};
