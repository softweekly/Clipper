import type React from "react";
import { Type } from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import { TITLE_TEMPLATES } from "../lib/titlesCatalog";
import { LibraryPanel, type LibraryCategory } from "./LibraryPanel";

const categories: LibraryCategory[] = [
  {
    id: "titles",
    label: "Title Cards",
    items: TITLE_TEMPLATES.map((t) => ({
      id: t.id,
      label: t.label,
      description: `Add a ${t.label.toLowerCase()} to the timeline`,
    })),
  },
];

export const TitlesLibrary: React.FC = () => {
  const { playheadPosition, addAsset, addClipToTrack, timeline } = useProjectStore();

  const handleItemClick = (item: { id: string; label: string; description: string }) => {
    const template = TITLE_TEMPLATES.find((t) => t.id === item.id);
    if (!template) return;
    const text = window.prompt("Enter title text:", template.defaultText);
    if (!text) return;

    const assetId = `title-${Date.now()}`;
    addAsset({
      id: assetId,
      path: "",
      name: text,
      duration: template.duration,
      type: "text",
      resolution: { width: 1920, height: 1080 },
    });

    const firstVideoTrack = timeline.tracks.find((t) => t.type === "video")?.id ?? "v1";
    addClipToTrack(firstVideoTrack, {
      assetId,
      startTime: playheadPosition,
      duration: template.duration,
      offset: 0,
      layer: 1,
      effects: [
        {
          id: "text-overlay",
          type: "transform",
          params: { text, style: template.style },
          enabled: true,
        },
      ],
      opacity: 1,
      volume: 0,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
  };

  return (
    <LibraryPanel
      title="Titles Library"
      icon={<Type size={14} />}
      categories={categories}
      onItemClick={handleItemClick}
      emptyMessage="No title templates available."
      footer={
        <div className="text-[10px] text-[#666]">Click a template to add a text clip at the playhead.</div>
      }
    />
  );
};
