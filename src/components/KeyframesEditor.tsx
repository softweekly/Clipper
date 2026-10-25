import type React from "react";
import type { Clip } from "../types/project";
import { useProjectStore } from "../store/projectStore";
import { evaluateKeyframes } from "../utils/keyframes";
import { Plus, Trash2 } from "lucide-react";

interface KeyframesEditorProps {
  clip: Clip;
  clipId: string;
  playheadPosition: number;
}

interface KeyframeableProp {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  format: (v: number) => string;
}

const PROPS: KeyframeableProp[] = [
  { key: "opacity", label: "Opacity", min: 0, max: 1, step: 0.01, defaultValue: 1, format: (v) => `${Math.round(v * 100)}%` },
  { key: "transform.x", label: "Transform X", min: -5000, max: 5000, step: 1, defaultValue: 0, format: (v) => `${v}px` },
  { key: "transform.y", label: "Transform Y", min: -5000, max: 5000, step: 1, defaultValue: 0, format: (v) => `${v}px` },
  { key: "transform.scaleX", label: "Scale X", min: 0, max: 5, step: 0.01, defaultValue: 1, format: (v) => `${v.toFixed(2)}×` },
  { key: "transform.scaleY", label: "Scale Y", min: 0, max: 5, step: 0.01, defaultValue: 1, format: (v) => `${v.toFixed(2)}×` },
  { key: "transform.rotation", label: "Rotation", min: -360, max: 360, step: 1, defaultValue: 0, format: (v) => `${v}°` },
  { key: "effects.blur", label: "Blur", min: 0, max: 50, step: 0.5, defaultValue: 0, format: (v) => `${v}px` },
  { key: "effects.brightness", label: "Brightness", min: 0, max: 200, step: 1, defaultValue: 100, format: (v) => `${v}%` },
  { key: "effects.contrast", label: "Contrast", min: 0, max: 200, step: 1, defaultValue: 100, format: (v) => `${v}%` },
  { key: "effects.saturate", label: "Saturation", min: 0, max: 200, step: 1, defaultValue: 100, format: (v) => `${v}%` },
];

function readValue(clip: Clip, key: string): number {
  switch (key) {
    case "opacity":
      return clip.opacity;
    case "transform.x":
      return clip.transform.x;
    case "transform.y":
      return clip.transform.y;
    case "transform.scaleX":
      return clip.transform.scaleX;
    case "transform.scaleY":
      return clip.transform.scaleY;
    case "transform.rotation":
      return clip.transform.rotation;
    case "effects.blur":
      return (clip.effects.find((e) => e.id === "blur")?.params.value as number) ?? 0;
    case "effects.brightness":
      return (clip.effects.find((e) => e.id === "brightness")?.params.value as number) ?? 100;
    case "effects.contrast":
      return (clip.effects.find((e) => e.id === "contrast")?.params.value as number) ?? 100;
    case "effects.saturate":
      return (clip.effects.find((e) => e.id === "saturate")?.params.value as number) ?? 100;
    default:
      return 0;
  }
}

function formatSeconds(seconds: number): string {
  const m = Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0");
  const s = Math.floor(seconds % 60)
    .toString()
    .padStart(2, "0");
  const ms = Math.round((seconds % 1) * 100)
    .toString()
    .padStart(2, "0");
  return `${m}:${s}.${ms}`;
}

export const KeyframesEditor: React.FC<KeyframesEditorProps> = ({
  clip,
  clipId,
  playheadPosition,
}) => {
  const { setClipKeyframe, removeClipKeyframe } = useProjectStore();
  const [selectedProp, setSelectedProp] = React.useState(PROPS[0].key);

  const prop = PROPS.find((p) => p.key === selectedProp) ?? PROPS[0];
  const keyframes = clip.keyframes?.[prop.key] ?? [];
  const localTime = Math.max(
    0,
    Math.min(clip.duration, playheadPosition - clip.startTime),
  );
  const currentValue =
    evaluateKeyframes(keyframes, localTime) ?? readValue(clip, prop.key);

  return (
    <div className="space-y-2 border-t border-[#222] pt-3">
      <label className="text-[11px] font-medium text-[#aaa]">Keyframes</label>

      <div className="flex gap-2">
        <select
          value={selectedProp}
          onChange={(e) => setSelectedProp(e.target.value)}
          className="flex-1 bg-[#0f0f0f] border border-[#2a2a2a] rounded px-2 py-1 text-xs text-white focus:outline-none"
        >
          {PROPS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
        <button
          onClick={() =>
            setClipKeyframe(clipId, prop.key, {
              time: localTime,
              value: currentValue,
              interpolation: "linear",
            })
          }
          className="bg-[#1a7a4a] hover:bg-[#1f8f59] text-white text-xs font-medium px-2 py-1 rounded transition flex items-center gap-1"
        >
          <Plus size={12} />
          Add
        </button>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="range"
          min={prop.min}
          max={prop.max}
          step={prop.step}
          value={currentValue}
          onChange={(e) => {
            const value = parseFloat(e.target.value);
            setClipKeyframe(clipId, prop.key, {
              time: localTime,
              value,
              interpolation: "linear",
            });
          }}
          className="flex-1 h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500"
        />
        <span className="text-[10px] font-mono text-[#888] w-16 text-right">
          {prop.format(currentValue)}
        </span>
      </div>

      <div className="max-h-28 overflow-y-auto space-y-1">
        {keyframes.length === 0 ? (
          <div className="text-[10px] text-[#555] italic">No keyframes for {prop.label}</div>
        ) : (
          keyframes
            .slice()
            .sort((a: { time: number }, b: { time: number }) => a.time - b.time)
            .map((kf: { time: number; value: number }) => (
              <div
                key={kf.time}
                className="flex items-center justify-between bg-[#1a1a1a] border border-[#2a2a2a] rounded px-2 py-1"
              >
                <span className="text-[10px] text-[#aaa]">
                  {formatSeconds(kf.time)} → {prop.format(kf.value)}
                </span>
                <button
                  onClick={() => removeClipKeyframe(clipId, prop.key, kf.time)}
                  className="text-[9px] text-[#666] hover:text-red-400"
                >
                  <Trash2 size={10} />
                </button>
              </div>
            ))
        )}
      </div>
    </div>
  );
};
