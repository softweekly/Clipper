import type React from "react";
import { useState } from "react";
import { useProjectStore } from "../store/projectStore";
import { api } from "../services/api";
import { createMediaAsset } from "../services/mediaImport";
import {
  deleteSelectionOrClipAtPlayhead,
  splitAtPlayhead,
} from "../lib/timelineActions";
import {
  Scissors,
  Trash2,
  Crop,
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
      alert("Enable fal.ai generation in AI Director Settings first.");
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
      {selectedAsset?.type === "image" && falEnabled && (
        <>
          {renderToolButton(Film, "Img2Vid", handleGenerateVideoFromImage, processingFor === selectedAsset.id)}
        </>
      )}
    </div>
  );
};
