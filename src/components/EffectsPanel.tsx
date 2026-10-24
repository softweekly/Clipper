import type React from "react";
import { useProjectStore } from "../store/projectStore";
import type { Transform } from "../types/project";

interface EffectsPanelProps {
  selectedClipId: string | null;
}

const BLEND_MODES = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "soft-light",
  "hard-light",
  "color-dodge",
  "color-burn",
  "difference",
  "exclusion",
];

const COLOR_EFFECTS = [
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
  const {
    timeline,
    updateClipEffects,
    updateClipOpacity,
    updateClipTransform,
    updateClipVolume,
  } = useProjectStore();

  const selectedClip = selectedClipId
    ? timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === selectedClipId)
    : null;

  const getEffectValue = (effectId: string) => {
    const effect = selectedClip?.effects.find((e) => e.id === effectId && e.enabled !== false);
    const def = COLOR_EFFECTS.find((e) => e.id === effectId);
    if (effect && typeof effect.params.value === "number") {
      return effect.params.value;
    }
    return def?.defaultValue ?? 0;
  };

  const getEffectEnabled = (effectId: string) => {
    const effect = selectedClip?.effects.find((e) => e.id === effectId);
    return effect?.enabled ?? true;
  };

  const handleChange = (effectId: string, value: number) => {
    if (!selectedClipId) return;
    updateClipEffects(selectedClipId, { id: effectId, type: "color", params: { value }, enabled: getEffectEnabled(effectId) });
  };

  const toggleEffect = (effectId: string) => {
    if (!selectedClipId) return;
    const effect = selectedClip?.effects.find((e) => e.id === effectId);
    updateClipEffects(selectedClipId, {
      id: effectId,
      type: "color",
      params: { value: effect?.params.value ?? COLOR_EFFECTS.find((e) => e.id === effectId)?.defaultValue ?? 0 },
      enabled: !(effect?.enabled ?? true),
    });
  };

  const resetEffect = (effectId: string) => {
    if (!selectedClipId) return;
    const def = COLOR_EFFECTS.find((e) => e.id === effectId);
    if (!def) return;
    updateClipEffects(selectedClipId, { id: effectId, type: "color", params: { value: def.defaultValue }, enabled: true });
  };

  const updateTransformField = (field: keyof Transform, value: number) => {
    if (!selectedClipId) return;
    updateClipTransform(selectedClipId, { [field]: value } as Partial<Transform>);
  };

  const transform = selectedClip?.transform ?? { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 };
  const opacity = selectedClip?.opacity ?? 1;
  const volume = selectedClip?.volume ?? 1;
  const blendMode = (selectedClip?.effects.find((e) => e.id === "blend-mode")?.params.value as string) || "normal";
  const lutPath = (selectedClip?.effects.find((e) => e.id === "lut")?.params.value as string) || "";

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
      <div className="flex-1 overflow-y-auto p-3 space-y-5">
        {/* Opacity */}
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-[#aaa]">Opacity</label>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={opacity}
              onChange={(e) => updateClipOpacity(selectedClipId, parseFloat(e.target.value))}
              className="flex-1 h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500"
            />
            <span className="text-[10px] font-mono text-[#888] w-12 text-right">{Math.round(opacity * 100)}%</span>
          </div>
        </div>

        {/* Volume */}
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-[#aaa]">Volume</label>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => updateClipVolume(selectedClipId, parseFloat(e.target.value))}
              className="flex-1 h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500"
            />
            <span className="text-[10px] font-mono text-[#888] w-12 text-right">{Math.round(volume * 100)}%</span>
          </div>
        </div>

        {/* Blend mode */}
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-[#aaa]">Blend Mode</label>
          <select
            value={blendMode}
            onChange={(e) =>
              updateClipEffects(selectedClipId, {
                id: "blend-mode",
                type: "color",
                params: { value: e.target.value },
                enabled: true,
              })
            }
            className="w-full bg-[#1a1a1a] border border-[#333] rounded text-[11px] px-2 py-1 text-[#ccc]"
          >
            {BLEND_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>

        {/* Transform */}
        <div className="space-y-2">
          <label className="text-[11px] font-medium text-[#aaa]">Transform</label>
          <div className="grid grid-cols-2 gap-2">
            <NumberField label="X" value={transform.x} onChange={(v) => updateTransformField("x", v)} />
            <NumberField label="Y" value={transform.y} onChange={(v) => updateTransformField("y", v)} />
            <NumberField label="Scale X" value={transform.scaleX} onChange={(v) => updateTransformField("scaleX", v)} step={0.01} />
            <NumberField label="Scale Y" value={transform.scaleY} onChange={(v) => updateTransformField("scaleY", v)} step={0.01} />
            <NumberField label="Rotation" value={transform.rotation} onChange={(v) => updateTransformField("rotation", v)} />
          </div>
        </div>

        {/* LUT */}
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-[#aaa]">LUT / Color Cube</label>
          <input
            type="text"
            value={lutPath}
            onChange={(e) =>
              updateClipEffects(selectedClipId, {
                id: "lut",
                type: "lut",
                params: { value: e.target.value },
                enabled: true,
              })
            }
            placeholder="/path/to/lut.cube"
            className="w-full bg-[#1a1a1a] border border-[#333] rounded text-[11px] px-2 py-1 text-[#ccc]"
          />
        </div>

        {/* Color effects */}
        <div className="space-y-3">
          <label className="text-[11px] font-medium text-[#aaa]">Color & Filters</label>
          {COLOR_EFFECTS.map((effect) => {
            const value = getEffectValue(effect.id);
            const enabled = getEffectEnabled(effect.id);
            return (
              <div key={effect.id} className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className={`text-[11px] font-medium ${enabled ? "text-[#aaa]" : "text-[#555]"}`}>{effect.label}</label>
                  <div className="flex items-center gap-2">
                    <button onClick={() => toggleEffect(effect.id)} className={`text-[9px] ${enabled ? "text-blue-400" : "text-[#555]"}`}>
                      {enabled ? "On" : "Off"}
                    </button>
                    <button onClick={() => resetEffect(effect.id)} className="text-[9px] text-[#666] hover:text-white">
                      Reset
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={effect.min}
                    max={effect.max}
                    step={effect.step}
                    value={value}
                    disabled={!enabled}
                    onChange={(e) => handleChange(effect.id, parseFloat(e.target.value))}
                    className="flex-1 h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500 disabled:opacity-30"
                  />
                  <span className={`text-[10px] font-mono w-12 text-right ${enabled ? "text-[#888]" : "text-[#555]"}`}>
                    {value}
                    {effect.unit}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

const NumberField: React.FC<{
  label: string;
  value: number;
  onChange: (value: number) => void;
  step?: number;
}> = ({ label, value, onChange, step = 1 }) => (
  <div className="flex items-center gap-2">
    <label className="text-[10px] text-[#777] w-14">{label}</label>
    <input
      type="number"
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
      className="flex-1 bg-[#1a1a1a] border border-[#333] rounded text-[11px] px-2 py-1 text-[#ccc]"
    />
  </div>
);
