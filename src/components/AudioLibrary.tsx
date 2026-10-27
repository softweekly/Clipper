import type React from "react";
import { Music } from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import { LibraryPanel, type LibraryCategory } from "./LibraryPanel";

const categories: LibraryCategory[] = [
  {
    id: "audio-tools",
    label: "Audio Tools",
    items: [
      { id: "normalize", label: "Normalize", description: "Even out loudness across the clip" },
      { id: "noise-reduction", label: "Noise Reduction", description: "Reduce background hiss and noise" },
      { id: "fade-in", label: "Fade In", description: "Ramp volume up at the start" },
      { id: "fade-out", label: "Fade Out", description: "Ramp volume down at the end" },
    ],
  },
  {
    id: "sound-effects",
    label: "Sound Effects",
    items: [
      { id: "beep", label: "Beep", description: "Short beep tone" },
      { id: "whoosh", label: "Whoosh", description: "Fast air whoosh" },
      { id: "explosion", label: "Explosion", description: "Low impact boom" },
      { id: "applause", label: "Applause", description: "Crowd applause" },
    ],
  },
];

interface AudioLibraryProps {
  selectedClipId: string | null;
}

export const AudioLibrary: React.FC<AudioLibraryProps> = ({ selectedClipId }) => {
  const { applyClipAudioPreset, updateClipEffects } = useProjectStore();

  const handleItemClick = (item: { id: string; label: string; description: string }) => {
    if (!selectedClipId) return;
    switch (item.id) {
      case "normalize":
        applyClipAudioPreset(selectedClipId, "normalize");
        break;
      case "noise-reduction":
        updateClipEffects(selectedClipId, {
          id: "audio-noise-reduction",
          type: "audio_filter",
          params: { enabled: true },
          enabled: true,
        });
        break;
      case "fade-in":
        applyClipAudioPreset(selectedClipId, "fadeIn");
        break;
      case "fade-out":
        applyClipAudioPreset(selectedClipId, "fadeOut");
        break;
      default:
        // Sound effects are placeholders until assets are available.
        break;
    }
  };

  return (
    <LibraryPanel
      title="Audio Library"
      icon={<Music size={14} />}
      categories={categories.map((category) => ({
        ...category,
        items: category.items.map((item) => ({
          ...item,
          disabled: !selectedClipId,
        })),
      }))}
      onItemClick={handleItemClick}
      emptyMessage="No audio items available."
      footer={
        selectedClipId ? (
          <div className="text-[10px] text-[#666]">Audio tools apply to the selected clip.</div>
        ) : (
          <div className="text-[10px] text-[#666]">Select a clip to apply audio tools.</div>
        )
      }
    />
  );
};
