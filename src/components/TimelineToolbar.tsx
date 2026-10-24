import type React from "react";
import { useProjectStore } from "../store/projectStore";
import {
  Undo,
  Redo,
  Scissors,
  Trash2,
  Crop,
  Gauge,
  Mic,
  Magnet,
  ZoomIn,
  ZoomOut,
  Grid3X3,
  Type,
  Music,
  Image,
} from "lucide-react";

export const TimelineToolbar: React.FC = () => {
  const { undo, redo, canUndo, canRedo } = useProjectStore();

  const tools = [
    { icon: Scissors, label: "Split" },
    { icon: Trash2, label: "Delete" },
    { icon: Crop, label: "Crop" },
    { icon: Gauge, label: "Speed" },
    { icon: Mic, label: "Voiceover" },
    { icon: Magnet, label: "Snap" },
    { icon: Grid3X3, label: "Grid" },
    { icon: Type, label: "Text" },
    { icon: Music, label: "Audio" },
    { icon: Image, label: "Media" },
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
          onClick={() => {}}
          className="p-1.5 rounded hover:bg-[#2a2a2a] text-[#aaa] hover:text-white transition"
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
