import React from "react";
import type { Clip, KeyframeInterpolation } from "../types/project";
import { useProjectStore } from "../store/projectStore";
import { DEFAULT_BEZIER, evaluateKeyframes } from "../utils/keyframes";
import { KeyframeCurve } from "./KeyframeCurve";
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

const INTERPOLATIONS: { value: KeyframeInterpolation; label: string }[] = [
  { value: "linear", label: "Linear" },
  { value: "ease", label: "Ease" },
  { value: "ease-in", label: "Ease In" },
  { value: "ease-out", label: "Ease Out" },
  { value: "hold", label: "Hold" },
  { value: "bezier", label: "Bezier" },
];

const VALUE_READERS: Record<string, (clip: Clip) => number> = {
  opacity: (clip) => clip.opacity,
  "transform.x": (clip) => clip.transform.x,
  "transform.y": (clip) => clip.transform.y,
  "transform.scaleX": (clip) => clip.transform.scaleX,
  "transform.scaleY": (clip) => clip.transform.scaleY,
  "transform.rotation": (clip) => clip.transform.rotation,
  "effects.blur": (clip) => (clip.effects.find((e) => e.id === "blur")?.params.value as number) ?? 0,
  "effects.brightness": (clip) => (clip.effects.find((e) => e.id === "brightness")?.params.value as number) ?? 100,
  "effects.contrast": (clip) => (clip.effects.find((e) => e.id === "contrast")?.params.value as number) ?? 100,
  "effects.saturate": (clip) => (clip.effects.find((e) => e.id === "saturate")?.params.value as number) ?? 100,
};

function readValue(clip: Clip, key: string): number {
  return VALUE_READERS[key]?.(clip) ?? 0;
}

function formatSeconds(seconds: number): string {
  const m = Math.floor(seconds / 60).toString().padStart(2, "0");
  const s = Math.floor(seconds % 60).toString().padStart(2, "0");
  const ms = Math.round((seconds % 1) * 100).toString().padStart(2, "0");
  return `${m}:${s}.${ms}`;
}

export const KeyframesEditor: React.FC<KeyframesEditorProps> = ({
  clip,
  clipId,
  playheadPosition,
}) => {
  const { setClipKeyframe, updateClipKeyframe, removeClipKeyframe } =
    useProjectStore();
  const [selectedProp, setSelectedProp] = React.useState(PROPS[0].key);
  const [selectedKeyframeTime, setSelectedKeyframeTime] = React.useState<number | null>(null);

  const prop = PROPS.find((p) => p.key === selectedProp) ?? PROPS[0];
  const keyframes = React.useMemo(
    () => clip.keyframes?.[prop.key] ?? [],
    [clip.keyframes, prop.key],
  );
  const localTime = Math.max(
    0,
    Math.min(clip.duration, playheadPosition - clip.startTime),
  );
  const currentValue =
    evaluateKeyframes(keyframes, localTime) ?? readValue(clip, prop.key);
  const selectedKeyframe =
    keyframes.find((keyframe) => keyframe.time === selectedKeyframeTime) ?? null;

  const addKeyframeAt = (time: number, value: number) => {
    setClipKeyframe(clipId, prop.key, {
      time: Math.max(0, Math.min(clip.duration, time)),
      value,
      interpolation: "linear",
    });
  };

  return (
    <div className="space-y-2 border-t border-[#222] pt-3">
      <div className="flex items-center justify-between">
        <label className="text-[11px] font-medium text-[#aaa]">Keyframes</label>
        <span className="text-[9px] text-[#555]">drag points · double-click to add</span>
      </div>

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
          onClick={() => addKeyframeAt(localTime, currentValue)}
          className="bg-[#1a7a4a] hover:bg-[#1f8f59] text-white text-xs font-medium px-2 py-1 rounded transition flex items-center gap-1"
        >
          <Plus size={12} />
          Add
        </button>
      </div>

      <KeyframeCurve
        clipId={clipId}
        property={prop.key}
        keyframes={keyframes}
        duration={clip.duration}
        playheadTime={localTime}
        min={prop.min}
        max={prop.max}
        defaultValue={readValue(clip, prop.key)}
        onAdd={addKeyframeAt}
      />

      <div className="flex items-center gap-2">
        <input
          type="range"
          min={prop.min}
          max={prop.max}
          step={prop.step}
          value={currentValue}
          onChange={(e) => addKeyframeAt(localTime, parseFloat(e.target.value))}
          className="flex-1 h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500"
        />
        <span className="text-[10px] font-mono text-[#888] w-16 text-right">
          {prop.format(currentValue)}
        </span>
      </div>

      <div className="max-h-36 overflow-y-auto space-y-1">
        {keyframes.length === 0 ? (
          <div className="text-[10px] text-[#555] italic">
            No keyframes for {prop.label}
          </div>
        ) : (
          keyframes.map((keyframe) => (
            <div
              key={keyframe.time}
              onClick={() => setSelectedKeyframeTime(keyframe.time)}
              className={`flex items-center gap-1.5 border rounded px-1.5 py-1 cursor-pointer transition ${
                selectedKeyframeTime === keyframe.time
                  ? "bg-[#1a2a1f] border-[#2a4a2a]"
                  : "bg-[#1a1a1a] border-[#2a2a2a]"
              }`}
            >
              <span className="text-[10px] text-[#aaa] w-14">
                {formatSeconds(keyframe.time)}
              </span>
              <span className="text-[10px] text-[#888] flex-1">
                {prop.format(keyframe.value)}
              </span>
              <select
                value={keyframe.interpolation}
                onChange={(e) =>
                  updateClipKeyframe(clipId, prop.key, keyframe.time, {
                    interpolation: e.target.value as KeyframeInterpolation,
                    ...(e.target.value === "bezier" && !keyframe.bezier
                      ? { bezier: [...DEFAULT_BEZIER] as [number, number, number, number] }
                      : {}),
                  })
                }
                className="bg-[#0f0f0f] border border-[#2a2a2a] rounded px-1 py-0.5 text-[9px] text-white focus:outline-none"
              >
                {INTERPOLATIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <button
                onClick={() =>
                  removeClipKeyframe(clipId, prop.key, keyframe.time)
                }
                className="text-[#666] hover:text-red-400"
              >
                <Trash2 size={10} />
              </button>
            </div>
          ))
        )}
      </div>

      {selectedKeyframe?.interpolation === "bezier" ? (
        <div className="space-y-1 border-t border-[#222] pt-2">
          <div className="text-[9px] text-[#777]">Bezier handles</div>
          {(["x1", "y1", "x2", "y2"] as const).map((label, index) => {
            const bezier = selectedKeyframe.bezier ?? DEFAULT_BEZIER;
            return (
              <div key={label} className="flex items-center gap-2">
                <span className="text-[9px] text-[#777] w-5">{label}</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={bezier[index]}
                  onChange={(event) => {
                    const next = [...bezier] as [number, number, number, number];
                    next[index] = parseFloat(event.target.value);
                    updateClipKeyframe(clipId, prop.key, selectedKeyframe.time, {
                      bezier: next,
                    });
                  }}
                  className="flex-1 h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500"
                />
                <span className="text-[9px] font-mono text-[#888] w-8 text-right">
                  {bezier[index].toFixed(2)}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};
