import type React from "react";
import { useProjectStore } from "../store/projectStore";
import { Scissors, Trash2, Crop, Gauge, Mic, Magnet, Grid3X3, Type, Music, Image, Undo, Redo, ZoomIn, ZoomOut, Group, Ungroup } from "lucide-react";

export const TimelineToolbar: React.FC = () => {
  const {
    undo,
    redo,
    canUndo,
    canRedo,
    splitClip,
    removeClip,
    playheadPosition,
    timeline,
    selectedClipIds,
    groupSelected,
    ungroup,
  } = useProjectStore();

  const handleSplit = () => {
    for (const track of timeline.tracks) {
      if (track.locked) continue;
      const clip = track.clips.find(
        (c) => playheadPosition >= c.startTime && playheadPosition <= c.startTime + c.duration,
      );
      if (clip) {
        splitClip(clip.id, playheadPosition);
        break;
      }
    }
  };

  const handleDelete = () => {
    for (const track of timeline.tracks) {
      if (track.locked) continue;
      const clip = track.clips.find(
        (c) => playheadPosition >= c.startTime && playheadPosition <= c.startTime + c.duration,
      );
      if (clip) {
        removeClip(clip.id);
        break;
      }
    }
  };

  const selectedGroupId = (() => {
    const clips = timeline.tracks.flatMap((t) => t.clips).filter((c) => selectedClipIds.includes(c.id));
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

  const tools = [
    { icon: Scissors, label: "Split", action: handleSplit },
    { icon: Trash2, label: "Delete", action: handleDelete },
    { icon: Crop, label: "Crop", action: () => {} },
    { icon: Gauge, label: "Speed", action: () => {} },
    { icon: Mic, label: "Voiceover", action: () => {} },
    { icon: Magnet, label: "Snap", action: () => {} },
    { icon: Grid3X3, label: "Grid", action: () => {} },
    { icon: Type, label: "Text", action: () => {} },
    { icon: Music, label: "Audio", action: () => {} },
    { icon: Image, label: "Media", action: () => {} },
    { icon: Group, label: "Group", action: handleGroup, disabled: selectedClipIds.length < 2 },
    { icon: Ungroup, label: "Ungroup", action: handleUngroup, disabled: !selectedGroupId },
  ];

  return (
    <div className="h-9 bg-[#151515] border-b border-[#2a2a2a] flex items-center px-2 gap-1">
      <button
        onClick={undo}
        disabled={!canUndo}
        className="p-1.5 rounded hover:bg-[#2a2a2a] text-[#aaa] hover:text-white transition disabled:opacity-30 disabled:cursor-not-allowed"
        title="Undo (Ctrl+Z)"
      >
        <Undo size={14} />
      </button>
      <button
        onClick={redo}
        disabled={!canRedo}
        className="p-1.5 rounded hover:bg-[#2a2a2a] text-[#aaa] hover:text-white transition disabled:opacity-30 disabled:cursor-not-allowed"
        title="Redo (Ctrl+Y)"
      >
        <Redo size={14} />
      </button>

      <div className="w-px h-5 bg-[#333] mx-1" />

      {tools.map((tool) => (
        <button
          key={tool.label}
          onClick={tool.action}
          disabled={tool.disabled}
          className="p-1.5 rounded hover:bg-[#2a2a2a] text-[#aaa] hover:text-white transition disabled:opacity-30 disabled:cursor-not-allowed"
          title={tool.label}
        >
          <tool.icon size={14} />
        </button>
      ))}

      <div className="w-px h-5 bg-[#333] mx-1" />

      <button className="p-1.5 rounded hover:bg-[#2a2a2a] text-[#aaa] hover:text-white transition" title="Zoom out">
        <ZoomOut size={14} />
      </button>
      <div className="w-20 h-1 bg-[#333] rounded-full mx-1">
        <div className="w-1/2 h-full bg-[#666] rounded-full" />
      </div>
      <button className="p-1.5 rounded hover:bg-[#2a2a2a] text-[#aaa] hover:text-white transition" title="Zoom in">
        <ZoomIn size={14} />
      </button>
    </div>
  );
};
