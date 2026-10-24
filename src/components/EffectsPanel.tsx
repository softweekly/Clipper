import type React from "react";
import { useProjectStore } from "../store/projectStore";

interface EffectsPanelProps {
  selectedClipId: string | null;
}

const EFFECTS = [
  { id: "blur", label: "Gaussian Blur", type: "blur", defaultValue: 0, min: 0, max: 10, step: 0.5, unit: "px" },
  { id: "brightness", label: "Brightness", type: "brightness", defaultValue: 100, min: 0, max: 200, step: 1, unit: "%" },
  { id: "contrast", label: "Contrast", type: "contrast", defaultValue: 100, min: 0, max: 200, step: 1, unit: "%" },
  { id: "saturate", label: "Saturation", type: "saturate", defaultValue: 100, min: 0, max: 200, step: 1, unit: "%" },
  { id: "hue-rotate", label: "Hue Rotate", type: "hue-rotate", defaultValue: 0, min: 0, max: 360, step: 1, unit: "deg" },
  { id: "grayscale", label: "Grayscale", type: "grayscale", defaultValue: 0, min: 0, max: 100, step: 1, unit: "%" },
  { id: "sepia", label: "Sepia", type: "sepia", defaultValue: 0, min: 0, max: 100, step: 1, unit: "%" },
  { id: "invert", label: "Invert", type: "invert", defaultValue: 0, min: 0, max: 100, step: 1, unit: "%" },
];

export const EffectsPanel: React.FC<EffectsPanelProps> = ({ selectedClipId }) => {
  const { timeline, updateClipEffects } = useProjectStore();

  const selectedClip = selectedClipId
    ? timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === selectedClipId)
    : null;

  const getEffectValue = (effectId: string) => {
    const effect = selectedClip?.effects.find((e) => e.id === effectId);
    const def = EFFECTS.find((e) => e.id === effectId);
    if (effect && typeof effect.params.value === "number") {
      return effect.params.value;
    }
    return def?.defaultValue ?? 0;
  };

  const handleChange = (effectId: string, value: number) => {
    if (!selectedClipId) return;
    updateClipEffects(selectedClipId, { id: effectId, type: "color", params: { value } });
  };

  const resetEffect = (effectId: string) => {
    if (!selectedClipId) return;
    const def = EFFECTS.find((e) => e.id === effectId);
    if (!def) return;
    updateClipEffects(selectedClipId, { id: effectId, type: "color", params: { value: def.defaultValue } });
  };

  if (!selectedClip) {
    return (
      <div className="flex flex-col h-full bg-[#121212] text-white overflow-hidden">
        <div className="p-3 border-b border-[#222]">
          <h2 className="text-sm font-bold text-[#ddd]">Effects</h2>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center text-[#555] p-6">
          <p className="text-xs text-center">Select a clip on the timeline to adjust effects.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-[#121212] text-white overflow-hidden">
      <div className="p-3 border-b border-[#222]">
        <h2 className="text-sm font-bold text-[#ddd]">Effects: {selectedClip.assetId}</h2>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {EFFECTS.map((effect) => {
          const value = getEffectValue(effect.id);
          return (
            <div key={effect.id} className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-[#aaa]">{effect.label}</label>
                <button
                  onClick={() => resetEffect(effect.id)}
                  className="text-[9px] text-[#666] hover:text-white"
                >
                  Reset
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={effect.min}
                  max={effect.max}
                  step={effect.step}
                  value={value}
                  onChange={(e) => handleChange(effect.id, parseFloat(e.target.value))}
                  className="flex-1 h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500"
                />
                <span className="text-[10px] font-mono text-[#888] w-12 text-right">
                  {value}
                  {effect.unit}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
