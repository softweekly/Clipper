import React, { useEffect, useState } from "react";
import { Image } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { useProjectStore } from "../store/projectStore";
import { api } from "../services/api";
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
  const [builtinLuts, setBuiltinLuts] = useState<
    Array<{ name: string; path: string }>
  >([]);

  useEffect(() => {
    void api
      .listBuiltinLuts()
      .then((luts) => setBuiltinLuts(Array.isArray(luts) ? luts : []))
      .catch(() => setBuiltinLuts([]));
  }, []);
  const clip = useProjectStore((state) =>
    state.timeline.tracks
      .flatMap((track) => track.clips)
      .find((candidate) => candidate.id === selectedClipId),
  );
  const lutEffect = clip?.effects.find(
    (effect) => effect.id === "lut" && effect.enabled !== false,
  );
  const lutPath =
    typeof lutEffect?.params.value === "string" ? lutEffect.params.value : "";
  const lutStrength = Number(lutEffect?.params.strength ?? 1);

  const handleImportLut = async () => {
    if (!selectedClipId) return;
    try {
      const selected = await open({
        filters: [
          { name: "3D LUT", extensions: ["cube", "3dl"] },
          { name: "All files", extensions: ["*"] },
        ],
        multiple: false,
      });
      if (!selected || Array.isArray(selected)) return;
      updateClipEffects(selectedClipId, {
        id: "lut",
        type: "color",
        params: { value: selected, strength: 1 },
        enabled: true,
      });
    } catch (error) {
      console.error("LUT import failed", error);
    }
  };

  const handleLutStrength = (strength: number) => {
    if (!selectedClipId || !lutPath) return;
    updateClipEffects(selectedClipId, {
      id: "lut",
      type: "color",
      params: { value: lutPath, strength },
      enabled: true,
    });
  };

  const handleRemoveLut = () => {
    if (!selectedClipId) return;
    updateClipEffects(selectedClipId, {
      id: "lut",
      type: "color",
      params: { value: "" },
      enabled: false,
    });
  };

  const handleItemClick = (item: { id: string; label: string; description: string }) => {
    if (!selectedClipId) return;
    if (item.id.startsWith("lut:")) {
      updateClipEffects(selectedClipId, {
        id: "lut",
        type: "color",
        params: { value: item.id.slice("lut:".length), strength: 1 },
        enabled: true,
      });
      return;
    }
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

  const allCategories: LibraryCategory[] =
    builtinLuts.length > 0
      ? [
          ...categories,
          {
            id: "luts",
            label: "3D LUTs",
            items: builtinLuts.map((lut) => ({
              id: `lut:${lut.path}`,
              label: lut.name,
              description: `Apply the ${lut.name} look`,
            })),
          },
        ]
      : categories;

  return (
    <LibraryPanel
      title="Filters Library"
      icon={<Image size={14} />}
      categories={allCategories.map((category) => ({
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
          <div className="space-y-2">
            <div className="text-[10px] text-[#666]">Filters apply to the selected clip.</div>
            <div className="border-t border-[#222] pt-2 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-medium text-[#aaa]">3D LUT</span>
                {lutPath ? (
                  <button
                    onClick={handleRemoveLut}
                    className="text-[9px] text-[#666] hover:text-red-400 transition"
                  >
                    Remove
                  </button>
                ) : null}
              </div>
              <button
                onClick={() => void handleImportLut()}
                className="w-full bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#3a3a3a] text-[#ddd] text-[10px] py-1.5 rounded transition"
              >
                {lutPath ? "Replace .cube…" : "Import .cube…"}
              </button>
              {lutPath ? (
                <>
                  <div className="text-[9px] text-[#777] truncate" title={lutPath}>
                    {lutPath.split(/[\\/]/).pop()}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] text-[#777] w-12">Strength</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={lutStrength}
                      onChange={(event) =>
                        handleLutStrength(parseFloat(event.target.value))
                      }
                      className="flex-1 h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500"
                    />
                    <span className="text-[9px] font-mono text-[#888] w-8 text-right">
                      {Math.round(lutStrength * 100)}%
                    </span>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="text-[10px] text-[#666]">Select a clip to apply a filter.</div>
        )
      }
    />
  );
};
