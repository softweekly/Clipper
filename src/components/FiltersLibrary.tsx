import type React from "react";
import { Image } from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import { LibraryPanel, type LibraryCategory } from "./LibraryPanel";

interface FilterPreset {
  id: string;
  label: string;
  description: string;
  effects: { id: string; params: Record<string, unknown> }[];
}

const categories: LibraryCategory[] = [
  {
    id: "cinematic",
    label: "Cinematic",
    items: [
      { id: "vivid", label: "Vivid", description: "Punchy color and contrast" },
      { id: "cool", label: "Cool Teal", description: "Subtle cool grade" },
      { id: "warm", label: "Warm Gold", description: "Warm sunlight tone" },
    ],
  },
  {
    id: "bw",
    label: "Black & White",
    items: [
      { id: "bw", label: "Classic B&W", description: "Pure black and white" },
      { id: "noir", label: "Film Noir", description: "High contrast monochrome" },
    ],
  },
  {
    id: "vintage",
    label: "Vintage",
    items: [
      { id: "sepia", label: "Sepia", description: "Old photograph look" },
      { id: "faded", label: "Faded", description: "Low contrast retro look" },
    ],
  },
  {
    id: "stylized",
    label: "Stylized",
    items: [
      { id: "invert", label: "Invert", description: "Inverted colors" },
      { id: "hue", label: "Hue Shift", description: "Rotate hue by 90°" },
    ],
  },
];

const PRESETS: Record<string, FilterPreset> = {
  vivid: {
    id: "vivid",
    label: "Vivid",
    description: "Punchy color and contrast",
    effects: [
      { id: "saturate", params: { value: 150 } },
      { id: "contrast", params: { value: 120 } },
      { id: "brightness", params: { value: 105 } },
    ],
  },
  cool: {
    id: "cool",
    label: "Cool Teal",
    description: "Subtle cool grade",
    effects: [
      { id: "hue-rotate", params: { value: 180 } },
      { id: "saturate", params: { value: 80 } },
    ],
  },
  warm: {
    id: "warm",
    label: "Warm Gold",
    description: "Warm sunlight tone",
    effects: [
      { id: "hue-rotate", params: { value: 340 } },
      { id: "saturate", params: { value: 120 } },
    ],
  },
  bw: {
    id: "bw",
    label: "Classic B&W",
    description: "Pure black and white",
    effects: [{ id: "grayscale", params: { value: 100 } }],
  },
  noir: {
    id: "noir",
    label: "Film Noir",
    description: "High contrast monochrome",
    effects: [
      { id: "grayscale", params: { value: 100 } },
      { id: "contrast", params: { value: 150 } },
    ],
  },
  sepia: {
    id: "sepia",
    label: "Sepia",
    description: "Old photograph look",
    effects: [
      { id: "sepia", params: { value: 80 } },
      { id: "contrast", params: { value: 110 } },
    ],
  },
  faded: {
    id: "faded",
    label: "Faded",
    description: "Low contrast retro look",
    effects: [
      { id: "contrast", params: { value: 80 } },
      { id: "saturate", params: { value: 70 } },
    ],
  },
  invert: {
    id: "invert",
    label: "Invert",
    description: "Inverted colors",
    effects: [{ id: "invert", params: { value: 100 } }],
  },
  hue: {
    id: "hue",
    label: "Hue Shift",
    description: "Rotate hue by 90°",
    effects: [{ id: "hue-rotate", params: { value: 90 } }],
  },
};

interface FiltersLibraryProps {
  selectedClipId: string | null;
}

export const FiltersLibrary: React.FC<FiltersLibraryProps> = ({ selectedClipId }) => {
  const updateClipEffects = useProjectStore((state) => state.updateClipEffects);

  const handleItemClick = (item: { id: string; label: string; description: string }) => {
    if (!selectedClipId) return;
    const preset = PRESETS[item.id];
    if (!preset) return;
    preset.effects.forEach((effect) => {
      updateClipEffects(selectedClipId, {
        id: effect.id,
        type: "color",
        params: effect.params,
        enabled: true,
      });
    });
  };

  return (
    <LibraryPanel
      title="Filters Library"
      icon={<Image size={14} />}
      categories={categories.map((category) => ({
        ...category,
        items: category.items.map((item) => ({
          ...item,
          disabled: !selectedClipId,
        })),
      }))}
      onItemClick={handleItemClick}
      emptyMessage="No filters available."
      footer={
        selectedClipId ? (
          <div className="text-[10px] text-[#666]">Filters apply to the selected clip.</div>
        ) : (
          <div className="text-[10px] text-[#666]">Select a clip to apply a filter.</div>
        )
      }
    />
  );
};
