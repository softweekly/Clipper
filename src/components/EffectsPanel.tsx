import type React from "react";
import { useState } from "react";
import { Wand2 } from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import { api } from "../services/api";
import type { Transform, Effect, SpeedCurve } from "../types/project";
import { EFFECT_CATALOG } from "../lib/effectsCatalog";
import {
  buildColorMatchCandidates,
  colorSampleTime,
  describeColorMatch,
} from "../lib/colorMatch";
import {
  SPEED_CURVE_PRESETS,
  SPEED_MAX,
  SPEED_MIN,
  clipSourceTimeAt,
  rampToCurve,
  speedCurvePreset,
} from "../lib/speedCurve";
import { LibraryPanel, type LibraryItem, type LibraryCategory } from "./LibraryPanel";
import { KeyframesEditor } from "./KeyframesEditor";
import { SpeedCurveEditor } from "./SpeedCurveEditor";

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

function formatSeconds(seconds: number): string {
  const m = Math.floor(seconds / 60).toString().padStart(2, "0");
  const s = Math.floor(seconds % 60).toString().padStart(2, "0");
  const ms = Math.round((seconds % 1) * 100)
    .toString()
    .padStart(2, "0");
  return `${m}:${s}.${ms}`;
}

const AUDIO_FILTERS = [
  { id: "audio-normalize", label: "Normalize Loudness" },
  { id: "audio-noise-reduction", label: "Noise Reduction" },
];

function effectFromItem(item: LibraryItem): Effect {
  if (item.id.startsWith("audio-")) {
    return { id: item.id, type: "audio_filter", params: { ...(item.params || {}) }, enabled: item.enabled ?? true };
  }
  if (item.id === "chroma-key") {
    return { id: "chroma-key", type: "ai_segmentation", params: { ...(item.params || {}) }, enabled: item.enabled ?? true };
  }
  return { id: item.id, type: "color", params: { ...(item.params || {}) }, enabled: item.enabled ?? true };
}

export const EffectsPanel: React.FC<EffectsPanelProps> = ({ selectedClipId }) => {
  const {
    timeline,
    mediaBin,
    updateClipEffects,
    updateClipOpacity,
    updateClipTransform,
    updateClipVolume,
    updateClipSpeed,
    setClipSpeedRamp,
    setClipSpeedCurve,
    setClipKeyframe,
    removeClipKeyframe,
    applyClipAudioPreset,
    playheadPosition,
    referenceBank,
  } = useProjectStore();

  const selectedClip = selectedClipId
    ? timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === selectedClipId)
    : null;

  const [colorMatchBusy, setColorMatchBusy] = useState(false);
  const [colorMatchNote, setColorMatchNote] = useState<string | null>(null);
  const [matchRefKey, setMatchRefKey] = useState("");
  const [matchBusy, setMatchBusy] = useState(false);
  const [matchNote, setMatchNote] = useState<string | null>(null);

  const matchCandidates = buildColorMatchCandidates(
    mediaBin,
    referenceBank ?? [],
    selectedClip?.assetId,
  );

  const applyColorMatch = (
    clipId: string,
    match: { brightnessEffect: number; contrastEffect: number; saturationEffect: number },
  ) => {
    updateClipEffects(clipId, {
      id: "brightness",
      type: "color",
      params: { value: match.brightnessEffect },
      enabled: true,
    });
    updateClipEffects(clipId, {
      id: "contrast",
      type: "color",
      params: { value: match.contrastEffect },
      enabled: true,
    });
    updateClipEffects(clipId, {
      id: "saturate",
      type: "color",
      params: { value: match.saturationEffect },
      enabled: true,
    });
  };

  const handleMatchToReference = async () => {
    if (!selectedClip) return;
    const candidate = matchCandidates.find((entry) => entry.key === matchRefKey);
    if (!candidate) {
      setMatchNote("Pick a reference first.");
      return;
    }
    const asset = mediaBin.find((entry) => entry.id === selectedClip.assetId);
    if (!asset?.path) {
      setMatchNote("This clip's source file is missing.");
      return;
    }

    const localTime = Math.max(
      0,
      Math.min(selectedClip.duration, playheadPosition - selectedClip.startTime),
    );
    const targetSourceTime = selectedClip.offset + clipSourceTimeAt(selectedClip, localTime);

    setMatchBusy(true);
    setMatchNote(null);
    try {
      const match = await api.matchColorToReference(
        asset.path,
        Math.max(0, targetSourceTime),
        candidate.path,
        colorSampleTime(candidate.duration),
      );
      applyColorMatch(selectedClip.id, match);
      setMatchNote(describeColorMatch(match.difference, match.diagnosis));
    } catch (e) {
      setMatchNote(`Match failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setMatchBusy(false);
    }
  };

  const handleColorMatch = async () => {
    if (!selectedClip) return;
    const asset = mediaBin.find(
      (candidate) => candidate.id === selectedClip.assetId,
    );
    if (!asset?.path) {
      setColorMatchNote("This clip's source file is missing.");
      return;
    }
    const localTime = Math.max(
      0,
      Math.min(selectedClip.duration, playheadPosition - selectedClip.startTime),
    );
    const sourceTime = selectedClip.offset + clipSourceTimeAt(selectedClip, localTime);

    setColorMatchBusy(true);
    setColorMatchNote(null);
    try {
      const stats = await api.analyzeMediaColor(
        asset.path,
        Math.max(0, sourceTime),
      );
      updateClipEffects(selectedClip.id, {
        id: "brightness",
        type: "color",
        params: { value: stats.brightnessEffect },
        enabled: true,
      });
      updateClipEffects(selectedClip.id, {
        id: "contrast",
        type: "color",
        params: { value: stats.contrastEffect },
        enabled: true,
      });
      updateClipEffects(selectedClip.id, {
        id: "saturate",
        type: "color",
        params: { value: stats.saturationEffect },
        enabled: true,
      });
      setColorMatchNote(stats.diagnosis);
    } catch (error) {
      setColorMatchNote(error instanceof Error ? error.message : String(error));
    } finally {
      setColorMatchBusy(false);
    }
  };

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
    updateClipEffects(selectedClipId!, { id: effectId, type: "color", params: { value }, enabled: getEffectEnabled(effectId) });
  };

  const toggleEffect = (effectId: string) => {
    const effect = selectedClip?.effects.find((e) => e.id === effectId);
    updateClipEffects(selectedClipId!, {
      id: effectId,
      type: "color",
      params: { value: effect?.params.value ?? COLOR_EFFECTS.find((e) => e.id === effectId)?.defaultValue ?? 0 },
      enabled: !(effect?.enabled ?? true),
    });
  };

  const resetEffect = (effectId: string) => {
    const def = COLOR_EFFECTS.find((e) => e.id === effectId);
    if (!def) return;
    updateClipEffects(selectedClipId!, { id: effectId, type: "color", params: { value: def.defaultValue }, enabled: true });
  };

  const updateTransformField = (field: keyof Transform, value: number) => {
    updateClipTransform(selectedClipId!, { [field]: value } as Partial<Transform>);
  };

  const transform = selectedClip?.transform ?? { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 };
  const opacity = selectedClip?.opacity ?? 1;
  const volume = selectedClip?.volume ?? 1;
  const volumeKeyframes = selectedClip?.keyframes?.volume ?? [];
  const blendMode = (selectedClip?.effects.find((e) => e.id === "blend-mode")?.params.value as string) || "normal";
  const lutPath = (selectedClip?.effects.find((e) => e.id === "lut")?.params.value as string) || "";
  const speed = selectedClip?.speed ?? 1;
  const speedRamp = selectedClip?.speedRamp;
  const speedCurve = selectedClip?.speedCurve;
  const chromaKeyEffect = selectedClip?.effects.find((e) => e.id === "chroma-key");
  const chromaKey = {
    enabled: chromaKeyEffect?.enabled ?? false,
    color: (chromaKeyEffect?.params.color as string) || "#00ff00",
    similarity: Number(chromaKeyEffect?.params.similarity ?? 0.15),
    blend: Number(chromaKeyEffect?.params.blend ?? 0.1),
  };

  const effectCategories: LibraryCategory[] = EFFECT_CATALOG.map((category) => ({
    ...category,
    items: category.items.map((item) => ({
      ...item,
      disabled: !selectedClipId,
    })),
  }));

  if (!selectedClip || !selectedClipId) {
    return (
      <div className="flex flex-col h-full bg-[#121212] text-white overflow-hidden">
        <div className="p-3 border-b border-[#222]">
          <h2 className="text-sm font-bold text-[#ddd]">Effects Library</h2>
        </div>
        <div className="flex-1 overflow-y-auto">
          <LibraryPanel
            title=""
            categories={effectCategories}
            onItemClick={(item) => {
              if (!selectedClipId) return;
              updateClipEffects(selectedClipId, effectFromItem(item));
            }}
            emptyMessage="No effects available."
          />
          <div className="p-4 text-[10px] text-center text-[#555]">Select a clip on the timeline to apply effects.</div>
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
        {/* Effects Library */}
        <div className="space-y-2">
          <LibraryPanel
            title="Library"
            categories={effectCategories}
            onItemClick={(item) => updateClipEffects(selectedClipId, effectFromItem(item))}
            emptyMessage="No effects available."
          />
        </div>

        {/* AI color match */}
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => void handleColorMatch()}
            disabled={colorMatchBusy}
            className="w-full flex items-center justify-center gap-1.5 bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#3a3a3a] disabled:opacity-40 text-[#ddd] text-[10px] font-bold py-1.5 rounded transition"
          >
            <Wand2 size={11} />
            {colorMatchBusy ? "Analyzing…" : "Auto color match"}
          </button>
          {colorMatchNote ? (
            <p className="text-[9px] text-[#888]">{colorMatchNote}</p>
          ) : null}

          {/* Match to a reference clip or Reference Bank look */}
          <select
            value={matchRefKey}
            aria-label="Color match reference"
            data-testid="color-match-reference"
            onChange={(event) => {
              setMatchRefKey(event.target.value);
              setMatchNote(null);
            }}
            className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded px-1.5 py-1 text-[9px] text-white focus:outline-none"
          >
            <option value="">
              {matchCandidates.length > 0
                ? "Match to a reference…"
                : "Add another clip or reference first"}
            </option>
            {matchCandidates.map((candidate) => (
              <option key={candidate.key} value={candidate.key}>
                {candidate.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void handleMatchToReference()}
            disabled={matchBusy || !matchRefKey}
            className="w-full flex items-center justify-center gap-1.5 bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#3a3a3a] disabled:opacity-40 text-[#ddd] text-[10px] font-bold py-1.5 rounded transition"
          >
            <Wand2 size={11} />
            {matchBusy ? "Matching…" : "Match to reference"}
          </button>
          {matchNote ? (
            <p data-testid="color-match-note" className="text-[9px] text-[#888]">
              {matchNote}
            </p>
          ) : null}
        </div>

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


        {/* Speed */}
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-[#aaa]">Speed</label>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={SPEED_MIN}
              max={SPEED_MAX}
              step={0.125}
              value={speed}
              disabled={Boolean(speedCurve)}
              onChange={(e) => updateClipSpeed(selectedClipId, parseFloat(e.target.value))}
              className="flex-1 h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500 disabled:opacity-40"
            />
            <input
              type="number"
              min={SPEED_MIN}
              max={SPEED_MAX}
              step={0.125}
              value={speed}
              disabled={Boolean(speedCurve)}
              onChange={(e) => updateClipSpeed(selectedClipId, parseFloat(e.target.value) || 1)}
              className="w-16 bg-[#1a1a1a] border border-[#333] rounded text-[11px] px-2 py-1 text-[#ccc] disabled:opacity-40"
            />
          </div>
          <div className="flex justify-between text-[10px] text-[#888]">
            <span>{SPEED_MIN}×</span>
            <span className="text-[#ccc]">{speed.toFixed(3)}×</span>
            <span>{SPEED_MAX}×</span>
          </div>

          {/* Freeform curve toggle */}
          <label className="flex items-center gap-1.5 text-[10px] text-[#777] cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={Boolean(speedCurve)}
              aria-label="Speed curve"
              onChange={(event) => {
                if (!selectedClipId) return;
                if (!event.target.checked) {
                  setClipSpeedCurve(selectedClipId, null);
                  return;
                }
                const seeded = speedRamp
                  ? rampToCurve(speedRamp, selectedClip.duration)
                  : {
                      points: [
                        { time: 0, speed, interpolation: "linear" as const },
                        { time: selectedClip.duration, speed, interpolation: "linear" as const },
                      ],
                    };
                setClipSpeedCurve(selectedClipId, seeded);
              }}
              className="accent-[#0d9488]"
            />
            Speed curve
            <span className="text-[9px] text-[#555]">freeform</span>
          </label>

          {speedCurve ? (
            <div className="space-y-1.5 pt-1">
              <SpeedCurveEditor
                clipId={selectedClipId}
                points={speedCurve.points}
                duration={selectedClip.duration}
                playheadTime={Math.max(0, playheadPosition - selectedClip.startTime)}
                onChange={(points) => setClipSpeedCurve(selectedClipId, { points })}
              />
              <div className="flex items-center gap-1.5">
                <select
                  value=""
                  aria-label="Speed curve preset"
                  data-testid="speed-curve-presets"
                  onChange={(event) => {
                    const preset = speedCurvePreset(
                      event.target.value,
                      selectedClip.duration,
                      speed,
                    );
                    if (preset) setClipSpeedCurve(selectedClipId, preset);
                  }}
                  className="flex-1 bg-[#0f0f0f] border border-[#2a2a2a] rounded px-1.5 py-0.5 text-[9px] text-white focus:outline-none"
                >
                  <option value="">Apply a preset…</option>
                  {SPEED_CURVE_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id} title={preset.description}>
                      {preset.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setClipSpeedCurve(selectedClipId, null)}
                  className="px-1.5 py-0.5 rounded border border-[#3a3a3a] text-[9px] text-[#999] hover:bg-[#222]"
                >
                  Remove
                </button>
              </div>
              <p className="text-[9px] text-[#666]">Audio pitch is preserved per segment.</p>
            </div>
          ) : (
            <>
              <label className="flex items-center gap-1.5 text-[10px] text-[#777] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={Boolean(speedRamp)}
                  aria-label="Speed ramp"
                  onChange={(event) => {
                    if (!selectedClipId) return;
                    setClipSpeedRamp(
                      selectedClipId,
                      event.target.checked ? { start: speed, end: speed } : null,
                    );
                  }}
                  className="accent-[#1a7a4a]"
                />
                Speed ramp
              </label>

              {speedRamp ? (
                <div className="space-y-1 pt-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] text-[#777] w-8">Start</span>
                    <input
                      type="range"
                      min={0.25}
                      max={4}
                      step={0.05}
                      value={speedRamp.start}
                      onChange={(event) => {
                        if (!selectedClipId) return;
                        setClipSpeedRamp(selectedClipId, {
                          ...speedRamp,
                          start: parseFloat(event.target.value),
                        });
                      }}
                      className="flex-1 h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500"
                    />
                    <span className="text-[9px] font-mono text-[#888] w-10 text-right">
                      {speedRamp.start.toFixed(2)}×
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] text-[#777] w-8">End</span>
                    <input
                      type="range"
                      min={0.25}
                      max={4}
                      step={0.05}
                      value={speedRamp.end}
                      onChange={(event) => {
                        if (!selectedClipId) return;
                        setClipSpeedRamp(selectedClipId, {
                          ...speedRamp,
                          end: parseFloat(event.target.value),
                        });
                      }}
                      className="flex-1 h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500"
                    />
                    <span className="text-[9px] font-mono text-[#888] w-10 text-right">
                      {speedRamp.end.toFixed(2)}×
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] text-[#777] w-8">Curve</span>
                    <select
                      value={speedRamp.curve ?? "linear"}
                      onChange={(event) => {
                        if (!selectedClipId) return;
                        setClipSpeedRamp(selectedClipId, {
                          ...speedRamp,
                          curve: event.target.value as SpeedCurve,
                        });
                      }}
                      className="flex-1 bg-[#0f0f0f] border border-[#2a2a2a] rounded px-1.5 py-0.5 text-[9px] text-white focus:outline-none"
                    >
                      <option value="linear">Linear</option>
                      <option value="ease">Ease</option>
                      <option value="ease-in">Ease in</option>
                      <option value="ease-out">Ease out</option>
                    </select>
                  </div>
                  <p className="text-[9px] text-[#666]">Audio pitch is preserved per segment.</p>
                </div>
              ) : null}
            </>
          )}
        </div>
        {/* Volume */}
        <div className="space-y-2">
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
            <span className="text-[10px] font-mono text-[#888] w-12 text-right">
              {Math.round(volume * 100)}%
            </span>
          </div>

          <div className="flex gap-2">
            <button
              onClick={() => applyClipAudioPreset(selectedClipId, "fadeIn")}
              className="flex-1 bg-[#1a1a1a] hover:bg-[#252525] border border-[#333] rounded text-[10px] text-[#aaa] py-1 transition"
            >
              Fade In
            </button>
            <button
              onClick={() => applyClipAudioPreset(selectedClipId, "fadeOut")}
              className="flex-1 bg-[#1a1a1a] hover:bg-[#252525] border border-[#333] rounded text-[10px] text-[#aaa] py-1 transition"
            >
              Fade Out
            </button>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[10px] text-[#888]">Volume keyframes</span>
              <button
                onClick={() => {
                  if (!selectedClip) return;
                  const localTime = playheadPosition - selectedClip.startTime;
                  const clamped = Math.max(0, Math.min(selectedClip.duration, localTime));
                  setClipKeyframe(selectedClipId, "volume", {
                    time: clamped,
                    value: volume,
                    interpolation: "linear",
                  });
                }}
                className="text-[10px] text-blue-400 hover:text-blue-300"
              >
                + at playhead
              </button>
            </div>
            <div className="max-h-24 overflow-y-auto space-y-1">
              {volumeKeyframes.length === 0 ? (
                <div className="text-[10px] text-[#555] italic">No keyframes</div>
              ) : (
                volumeKeyframes
                  .slice()
                  .sort((a, b) => a.time - b.time)
                  .map((kf) => (
                    <div
                      key={kf.time}
                      className="flex items-center justify-between bg-[#1a1a1a] border border-[#2a2a2a] rounded px-2 py-1"
                    >
                      <span className="text-[10px] text-[#aaa]">
                        {formatSeconds(kf.time)} → {Math.round(kf.value * 100)}%
                      </span>
                      <button
                        onClick={() => removeClipKeyframe(selectedClipId, "volume", kf.time)}
                        className="text-[9px] text-[#666] hover:text-red-400"
                      >
                        ×
                      </button>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>

        {
          selectedClip && selectedClipId && (
            <KeyframesEditor
              clip={selectedClip}
              clipId={selectedClipId}
              playheadPosition={playheadPosition}
            />
          )
        }

        {/* Audio filters */}
        <div className="space-y-2 border-t border-[#222] pt-3">
          <label className="text-[11px] font-medium text-[#aaa]">Audio Filters</label>
          <div className="space-y-1">
            {AUDIO_FILTERS.map(({ id, label }) => {
              const enabled =
                selectedClip?.effects.find((e) => e.id === id)?.enabled ?? false;
              return (
                <button
                  key={id}
                  onClick={() => {
                    if (!selectedClipId) return;
                    updateClipEffects(selectedClipId, {
                      id,
                      type: "audio_filter",
                      params: { enabled: !enabled },
                      enabled: !enabled,
                    });
                  }}
                  className={`w-full text-left text-[10px] px-2 py-1 rounded border transition ${
                    enabled
                      ? "bg-[#1a2e1f] border-[#2a4a2a] text-green-400"
                      : "bg-[#1a1a1a] border-[#333] text-[#aaa]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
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



        {/* Chroma Key */}
        <div className="space-y-2 border-t border-[#222] pt-3">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-medium text-[#aaa]">Chroma Key</label>
            <button
              onClick={() => {
                if (!selectedClipId) return;
                updateClipEffects(selectedClipId, {
                  id: "chroma-key",
                  type: "ai_segmentation",
                  params: {
                    color: chromaKey.color,
                    similarity: chromaKey.similarity,
                    blend: chromaKey.blend,
                  },
                  enabled: !chromaKey.enabled,
                });
              }}
              className={`text-[10px] px-2 py-0.5 rounded border transition ${
                chromaKey.enabled
                  ? "bg-[#1a2e1f] border-[#2a4a2a] text-green-400"
                  : "bg-[#1a1a1a] border-[#333] text-[#aaa]"
              }`}
            >
              {chromaKey.enabled ? "On" : "Off"}
            </button>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] text-[#888]">Key Color</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={chromaKey.color}
                disabled={!chromaKey.enabled}
                onChange={(e) => {
                  if (!selectedClipId) return;
                  updateClipEffects(selectedClipId, {
                    id: "chroma-key",
                    type: "ai_segmentation",
                    params: { ...chromaKey, color: e.target.value },
                    enabled: chromaKey.enabled,
                  });
                }}
                className="w-8 h-8 rounded bg-transparent border-0 p-0 disabled:opacity-30"
              />
              <input
                type="text"
                value={chromaKey.color}
                disabled={!chromaKey.enabled}
                onChange={(e) => {
                  if (!selectedClipId) return;
                  updateClipEffects(selectedClipId, {
                    id: "chroma-key",
                    type: "ai_segmentation",
                    params: { ...chromaKey, color: e.target.value },
                    enabled: chromaKey.enabled,
                  });
                }}
                className="flex-1 bg-[#1a1a1a] border border-[#333] rounded text-[11px] px-2 py-1 text-[#ccc] disabled:opacity-30"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] text-[#888]">Similarity</label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={chromaKey.similarity}
              disabled={!chromaKey.enabled}
              onChange={(e) => {
                if (!selectedClipId) return;
                updateClipEffects(selectedClipId, {
                  id: "chroma-key",
                  type: "ai_segmentation",
                  params: { ...chromaKey, similarity: parseFloat(e.target.value) },
                  enabled: chromaKey.enabled,
                });
              }}
              className="w-full h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500 disabled:opacity-30"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[10px] text-[#888]">Blend</label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={chromaKey.blend}
              disabled={!chromaKey.enabled}
              onChange={(e) => {
                if (!selectedClipId) return;
                updateClipEffects(selectedClipId, {
                  id: "chroma-key",
                  type: "ai_segmentation",
                  params: { ...chromaKey, blend: parseFloat(e.target.value) },
                  enabled: chromaKey.enabled,
                });
              }}
              className="w-full h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-blue-500 disabled:opacity-30"
            />
          </div>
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
