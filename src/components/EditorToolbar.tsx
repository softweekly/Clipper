import type React from "react";
import { useState } from "react";
import { useProjectStore } from "../store/projectStore";
import { api } from "../services/api";
import { createMediaAsset } from "../services/mediaImport";
import { applyReframe, trackSubject } from "../services/autoReframe";
import { REFRAME_ASPECTS } from "../lib/reframe";
import type { MediaAsset } from "../types/project";
import { UpscaleDialog } from "./UpscaleDialog";
import {
  deleteSelectionOrClipAtPlayhead,
  splitAtPlayhead,
} from "../lib/timelineActions";
import {
  Scissors,
  Trash2,
  Crop,
  Crosshair,
  Gauge,
  Mic,
  Magnet,
  Grid3X3,
  Type,
  Music,
  Image,
  Undo,
  Redo,
  ZoomIn,
  ZoomOut,
  Group,
  Ungroup,
  Subtitles,
  Zap,
  User,
  Maximize,
  Film,
} from "lucide-react";

interface EditorToolbarProps {
  selectedAssetId: string | null;
  onActiveTabChange: (tab: string) => void;
  snapEnabled: boolean;
  onToggleSnap: () => void;
  gridEnabled: boolean;
  onToggleGrid: () => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  falEnabled?: boolean;
  falImageToVideoModel?: string;
  /** fal model id used by the neural upscale path (blank = Topaz default). */
  falUpscaleModel?: string;
  falDefaultDuration?: number;
  falEnhancePrompt?: boolean;
}

export const EditorToolbar: React.FC<EditorToolbarProps> = ({
  selectedAssetId,
  onActiveTabChange,
  snapEnabled,
  onToggleSnap,
  gridEnabled,
  onToggleGrid,
  onZoomIn,
  onZoomOut,
  falEnabled,
  falImageToVideoModel,
  falUpscaleModel,
  falDefaultDuration,
  falEnhancePrompt,
}) => {
  const {
    undo,
    redo,
    canUndo,
    canRedo,
    timeline,
    playheadPosition,
    selectedClipIds,
    groupSelected,
    ungroup,
    mediaBin,
    updateAsset,
    addCaptions,
    addAsset,
  } = useProjectStore();

  const [processingFor, setProcessingFor] = useState<string | null>(null);
  const [tracking, setTracking] = useState(false);

  const selectedAsset = selectedAssetId
    ? mediaBin.find((a) => a.id === selectedAssetId) ?? null
    : null;

  // Only advertise Split/Delete when they can actually act: the playhead must be
  // strictly inside a clip on an unlocked track, or something must be selected.
  const editableClips = timeline.tracks.filter((track) => !track.locked);
  const clipUnderPlayhead = editableClips
    .flatMap((track) => track.clips)
    .find(
      (clip) =>
        playheadPosition > clip.startTime + 0.001 &&
        playheadPosition < clip.startTime + clip.duration - 0.001 &&
        playheadPosition <= clip.startTime + clip.duration,
    );
  const canSplit = Boolean(clipUnderPlayhead);
  const canDelete = selectedClipIds.length > 0 || Boolean(clipUnderPlayhead);

  // Shared with the Ctrl+B shortcut so both paths behave identically.
  const handleSplit = () => {
    splitAtPlayhead();
  };

  // Shared with the Delete shortcut.
  const handleDelete = () => {
    deleteSelectionOrClipAtPlayhead();
  };

  const selectedGroupId = (() => {
    const clips = timeline.tracks
      .flatMap((t) => t.clips)
      .filter((c) => selectedClipIds.includes(c.id));
    if (clips.length === 0) return null;
    const groupId = clips[0].groupId;
    return groupId && clips.every((c) => c.groupId === groupId) ? groupId : null;
  })();

  const handleGroup = () => {
    groupSelected();
  };

  const handleUngroup = () => {
    if (selectedGroupId) ungroup(selectedGroupId);
  };

  const handleTrackSubject = async () => {
    const clipId = selectedClipIds[0];
    if (!clipId) return;
    setTracking(true);
    try {
      const count = await trackSubject(clipId);
      alert(`Subject tracked: ${count} keyframe(s) added.`);
    } catch (e) {
      console.error("Subject tracking failed", e);
      alert(`Subject tracking failed: ${e}`);
    } finally {
      setTracking(false);
    }
  };

  const handleGenerateCaptions = async () => {
    if (!selectedAsset?.path || selectedAsset.type !== "video") return;
    setProcessingFor(selectedAsset.id);
    try {
      const segments = await api.generateCaptions(selectedAsset.path);
      addCaptions(segments);
    } catch (e) {
      console.error("Caption generation failed", e);
      alert("Caption generation failed. Make sure a Whisper CLI binary is available.");
    } finally {
      setProcessingFor(null);
    }
  };

  const handleGenerateProxy = async () => {
    if (!selectedAsset?.path) return;
    setProcessingFor(selectedAsset.id);
    try {
      const proxyPath = selectedAsset.path.replace(/\.([^.]+)$/, "_proxy.$1");
      await api.generateProxy(selectedAsset.path, proxyPath, 540);
      updateAsset(selectedAsset.id, { proxyPath });
      alert(`Proxy created: ${proxyPath}`);
    } catch (e) {
      console.error("Proxy generation failed", e);
      alert("Proxy generation failed.");
    } finally {
      setProcessingFor(null);
    }
  };

  const [upscaleTarget, setUpscaleTarget] = useState<MediaAsset | null>(null);

  const handleUpscale = () => {
    if (!selectedAsset?.path) return;
    setUpscaleTarget(selectedAsset);
  };

  /** Import a finished upscale as a new asset so it can be edited immediately. */
  const handleUpscaled = async (outputPath: string, engine: "local" | "neural") => {
    // Read the source kind before the dialog target is cleared; the media-bin
    // selection may have moved on by the time the file lands.
    const sourceType = upscaleTarget?.type === "image" ? "image" : "video";
    setUpscaleTarget(null);
    try {
      const metadata = (await api.fetchMediaMetadata(outputPath)) as {
        format?: { duration?: number };
        streams?: { width?: number; height?: number }[];
      };
      const newAsset = createMediaAsset(outputPath, metadata ?? {}, {
        type: sourceType,
      });
      addAsset(newAsset);
      alert(
        engine === "neural"
          ? `Neural upscale complete: ${newAsset.name}`
          : `Upscaled: ${newAsset.name}`,
      );
    } catch (e) {
      console.error("Upscale produced a file but import failed", e);
      alert(`Upscaled to ${outputPath}, but importing it failed: ${e}`);
    }
  };

  const handleRemoveBackground = async () => {
    if (!selectedAsset?.path || selectedAsset.type !== "video") return;
    setProcessingFor(selectedAsset.id);
    try {
      const outputPath = selectedAsset.path.replace(/\.([^.]+)$/, "_nogreen.webm");
      await api.removeBackground(selectedAsset.path, outputPath);
      alert(`Background removed: ${outputPath}`);
    } catch (e) {
      console.error("Background removal failed", e);
      alert("Background removal failed.");
    } finally {
      setProcessingFor(null);
    }
  };

  const handleGenerateVideoFromImage = async () => {
    if (!selectedAsset?.path || selectedAsset.type !== "image") return;
    if (!falEnabled) {
      alert("Enable fal.ai generation in Settings first.");
      return;
    }
    const prompt = window.prompt(
      "Describe how the image should animate into a video:",
      "Cinematic motion, gentle camera movement",
    );
    if (!prompt) return;

    setProcessingFor(selectedAsset.id);
    try {
      const outputPath = await api.generateFalVideo({
        prompt,
        mode: "image_to_video",
        duration: falDefaultDuration ?? 5,
        imagePath: selectedAsset.path,
        enhancePrompt: falEnhancePrompt ?? true,
        model: falImageToVideoModel ?? "fal-ai/luma-dream-machine",
      });

      const metadata = (await api.fetchMediaMetadata(outputPath)) as {
        format?: { duration?: number };
        streams?: { width?: number; height?: number }[];
      };
      const newAsset = createMediaAsset(outputPath, metadata ?? {}, { type: "video" });
      if (!newAsset.duration) newAsset.duration = falDefaultDuration ?? 5;

      addAsset(newAsset);
      alert(`Generated video: ${newAsset.name}`);
    } catch (e) {
      console.error("Image-to-video generation failed", e);
      alert(`Image-to-video generation failed: ${e}`);
    } finally {
      setProcessingFor(null);
    }
  };

  const renderToolButton = (
    IconComponent: React.ElementType,
    label: string,
    action: () => void,
    disabled = false,
    active = false,
    iconColor?: string,
  ) => (
    <button
      key={label}
      onClick={action}
      disabled={disabled}
      className={`p-1.5 rounded transition flex items-center gap-1.5 text-[11px] font-medium ${
        active
          ? "bg-[#1a3a5a] text-blue-300"
          : "hover:bg-[#2a2a2a] text-[#aaa] hover:text-white"
      } disabled:opacity-30 disabled:cursor-not-allowed`}
      title={label}
    >
      <IconComponent size={14} color={iconColor} />
      {label}
    </button>
  );

  return (
    <div className="h-9 bg-[#151515] border-b border-[#2a2a2a] flex items-center px-2 gap-1 overflow-x-auto">
      {renderToolButton(Undo, "Undo", undo, !canUndo)}
      {renderToolButton(Redo, "Redo", redo, !canRedo)}

      <div className="w-px h-5 bg-[#333] mx-1 flex-shrink-0" />

      {renderToolButton(Scissors, "Split", handleSplit, !canSplit)}
      {renderToolButton(Trash2, "Delete", handleDelete, !canDelete)}
      {renderToolButton(Group, "Group", handleGroup, selectedClipIds.length < 2)}
      {renderToolButton(Ungroup, "Ungroup", handleUngroup, !selectedGroupId)}

      <div className="w-px h-5 bg-[#333] mx-1 flex-shrink-0" />

      {renderToolButton(Magnet, "Snap", onToggleSnap, false, snapEnabled)}
      {renderToolButton(Grid3X3, "Grid", onToggleGrid, false, gridEnabled)}
      {renderToolButton(ZoomOut, "Zoom out", onZoomOut ?? (() => {}), !onZoomOut, false, "white")}
      {renderToolButton(ZoomIn, "Zoom in", onZoomIn ?? (() => {}), !onZoomIn, false, "white")}

      <div className="w-px h-5 bg-[#333] mx-1 flex-shrink-0" />

      {renderToolButton(Crop, "Crop", () => onActiveTabChange("effects"))}
      {renderToolButton(Gauge, "Speed", () => onActiveTabChange("effects"))}
      <select
        value=""
        onChange={(event) => {
          const aspect = event.target.value;
          if (!aspect) return;
          const result = applyReframe(REFRAME_ASPECTS[aspect]);
          if (result.applied === 0) {
            alert("Add a video clip to the timeline first.");
          }
        }}
        className="bg-[#1a1a1a] border border-[#333] rounded px-1.5 py-1 text-[10px] text-[#bbb] focus:outline-none"
        title="Auto reframe"
      >
        <option value="">Reframe…</option>
        <option value="9:16">9:16 vertical</option>
        <option value="1:1">1:1 square</option>
        <option value="4:5">4:5 portrait</option>
        <option value="16:9">16:9 landscape</option>
      </select>
      {renderToolButton(
        Crosshair,
        tracking ? "Tracking…" : "Track",
        handleTrackSubject,
        !selectedClipIds[0] || tracking,
      )}
      {renderToolButton(Mic, "Voiceover", () => onActiveTabChange("record"))}
      {renderToolButton(Type, "Text", () => onActiveTabChange("titles"))}
      {renderToolButton(Music, "Audio", () => onActiveTabChange("audio"))}
      {renderToolButton(Image, "Media", () => onActiveTabChange("media"))}

      <div className="w-px h-5 bg-[#333] mx-1 flex-shrink-0" />

      {selectedAsset?.type === "video" && (
        <>
          {renderToolButton(Subtitles, "Captions", handleGenerateCaptions, processingFor === selectedAsset.id)}
          {renderToolButton(Zap, "Proxy", handleGenerateProxy, processingFor === selectedAsset.id)}
          {renderToolButton(User, "Remove BG", handleRemoveBackground, processingFor === selectedAsset.id)}
        </>
      )}
      {(selectedAsset?.type === "video" || selectedAsset?.type === "image") && (
        <>
          {renderToolButton(Maximize, "Upscale", handleUpscale, processingFor === selectedAsset.id)}
        </>
      )}
      {selectedAsset?.type === "image" && falEnabled && (
        <>
          {renderToolButton(Film, "Img2Vid", handleGenerateVideoFromImage, processingFor === selectedAsset.id)}
        </>
      )}

      <UpscaleDialog
        isOpen={upscaleTarget !== null}
        asset={upscaleTarget}
        falEnabled={Boolean(falEnabled)}
        upscaleModel={falUpscaleModel}
        onClose={() => setUpscaleTarget(null)}
        onUpscaled={(outputPath, engine) => void handleUpscaled(outputPath, engine)}
      />
    </div>
  );
};
