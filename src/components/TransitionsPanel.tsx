import React, { useMemo } from "react";
import { useProjectStore } from "../store/projectStore";
import { Wand2, Trash2, Clock, AlertCircle } from "lucide-react";
import type { Transition } from "../types/project";
import { LibraryPanel, type LibraryItem } from "./LibraryPanel";
import { TRANSITION_CATALOG, TRANSITION_CATEGORIES } from "../lib/transitionsCatalog";

const TRANSITION_TYPES: { value: Transition["type"]; label: string }[] = [
  { value: "dissolve", label: "Dissolve" },
  { value: "fade_to_black", label: "Fade to Black" },
  { value: "fade_from_black", label: "Fade from Black" },
  { value: "wipe_right", label: "Wipe Right" },
  { value: "wipe_left", label: "Wipe Left" },
  { value: "wipe_up", label: "Wipe Up" },
  { value: "wipe_down", label: "Wipe Down" },
  { value: "slide_left", label: "Slide Left" },
  { value: "slide_right", label: "Slide Right" },
  { value: "slide_up", label: "Slide Up" },
  { value: "slide_down", label: "Slide Down" },
  { value: "zoom_in", label: "Zoom In" },
  { value: "zoom_out", label: "Zoom Out" },
  { value: "blur", label: "Blur" },
  { value: "pixelate", label: "Pixelate" },
  { value: "circle_open", label: "Circle Open" },
  { value: "circle_close", label: "Circle Close" },
  { value: "diag_tl", label: "Diagonal Top-Left" },
  { value: "diag_tr", label: "Diagonal Top-Right" },
  { value: "diag_bl", label: "Diagonal Bottom-Left" },
  { value: "diag_br", label: "Diagonal Bottom-Right" },
];

export const TransitionsPanel: React.FC = () => {
  const {
    timeline,
    mediaBin,
    transitions,
    updateTransition,
    removeTransition,
    addTransition,
    playheadPosition,
  } = useProjectStore();

  const enriched = useMemo(() => {
    return transitions
      .map((t) => {
        const track = timeline.tracks.find((tr) => tr.id === t.trackId);
        const fromClip = track?.clips.find((c) => c.id === t.fromClipId);
        const toClip = track?.clips.find((c) => c.id === t.toClipId);
        const fromAsset = fromClip
          ? mediaBin.find((a) => a.id === fromClip.assetId)
          : undefined;
        const toAsset = toClip
          ? mediaBin.find((a) => a.id === toClip.assetId)
          : undefined;
        const maxDuration = Math.min(
          fromClip?.duration ?? Infinity,
          toClip?.duration ?? Infinity,
        );
        return {
          transition: t,
          fromName: fromAsset?.name || fromClip?.id || "?",
          toName: toAsset?.name || toClip?.id || "?",
          startTime: fromClip ? fromClip.startTime + fromClip.duration : 0,
          maxDuration: Number.isFinite(maxDuration) ? maxDuration : 2,
          isValid: !!fromClip && !!toClip,
        };
      })
      .sort((a, b) => a.startTime - b.startTime);
  }, [timeline.tracks, mediaBin, transitions]);

  const transitionCategories = TRANSITION_CATEGORIES.map((category) => ({
    id: category,
    label: category,
    items: TRANSITION_CATALOG.filter((t) => t.category === category).map((t) => ({
      id: t.value,
      label: t.label,
      description: `Apply a ${t.label.toLowerCase()} transition`,
    })),
  }));

  const ADJACENT_EPSILON = 0.001;
  const findAdjacentPair = () => {
    for (const track of timeline.tracks) {
      if (track.type !== "video") continue;
      const sorted = [...track.clips].sort((a, b) => a.startTime - b.startTime);
      for (let i = 0; i < sorted.length - 1; i++) {
        const from = sorted[i];
        const to = sorted[i + 1];
        const boundary = from.startTime + from.duration;
        if (Math.abs(to.startTime - boundary) <= ADJACENT_EPSILON && Math.abs(playheadPosition - boundary) <= 0.5) {
          return { trackId: track.id, fromClipId: from.id, toClipId: to.id, fromDuration: from.duration, toDuration: to.duration };
        }
      }
    }
    return null;
  };

  const handleLibraryClick = (item: LibraryItem) => {
    const pair = findAdjacentPair();
    if (!pair) return;
    const maxDuration = Math.min(pair.fromDuration, pair.toDuration) / 2;
    addTransition({
      trackId: pair.trackId,
      fromClipId: pair.fromClipId,
      toClipId: pair.toClipId,
      type: item.id as Transition["type"],
      duration: maxDuration > 0.1 && Number.isFinite(maxDuration) ? Math.min(maxDuration, 1) : 0.5,
    });
  };

  return (
    <div className="flex flex-col h-full bg-[#121212] text-white overflow-hidden">
      <div className="p-3 border-b border-[#222]">
        <h2 className="text-sm font-bold text-[#ddd] flex items-center gap-2">
          <Wand2 size={14} className="text-purple-400" />
          Transitions
        </h2>
        <p className="text-[10px] text-[#777] mt-1">
          Click the handle between two adjacent timeline clips to add a transition, then
          edit it here.
        </p>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        <LibraryPanel
          title="Transition Presets"
          categories={transitionCategories}
          onItemClick={handleLibraryClick}
          emptyMessage="No transition presets available."
          footer={
            <div className="text-[10px] text-[#666]">
              Move the playhead to the boundary of two adjacent clips, then pick a preset.
            </div>
          }
        />

        <div className="border-t border-[#222] pt-2">
          <h3 className="text-[11px] font-semibold text-[#aaa] mb-2">Active Transitions</h3>
          {enriched.length === 0 ? (
            <div className="text-center p-4 text-[#555]">
              <Wand2 size={20} className="mx-auto mb-1 opacity-50" />
              <p className="text-[10px]">No active transitions.</p>
            </div>
          ) : (
            enriched.map(({ transition, fromName, toName, startTime, maxDuration, isValid }) => (
            <div
              key={transition.id}
              className={`bg-[#1a1a1a] border rounded p-3 space-y-3 ${
                isValid ? "border-[#2a2a2a]" : "border-[#4a2a2a]"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[#ccc] truncate">
                    {fromName} → {toName}
                  </p>
                  <p className="text-[10px] text-[#666]">
                    at {formatTime(startTime)} ·{" "}
                    {TRANSITION_TYPES.find((t) => t.value === transition.type)?.label || transition.type}
                  </p>
                </div>
                <button
                  onClick={() => removeTransition(transition.id)}
                  className="text-[#888] hover:text-red-400 transition"
                  title="Remove transition"
                >
                  <Trash2 size={14} />
                </button>
              </div>

              {!isValid && (
                <div className="flex items-center gap-1.5 text-[10px] text-[#e68a8a]">
                  <AlertCircle size={12} />
                  Source clips have changed; recreate this transition.
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[10px] font-medium text-[#aaa]">Type</label>
                <select
                  value={transition.type}
                  onChange={(e) =>
                    updateTransition(transition.id, {
                      type: e.target.value as Transition["type"],
                    })
                  }
                  className="w-full bg-[#0f0f0f] border border-[#2a2a2a] rounded px-2 py-1.5 text-xs text-white focus:outline-none"
                >
                  {TRANSITION_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-[#aaa]">
                  <label className="flex items-center gap-1">
                    <Clock size={12} />
                    Duration
                  </label>
                  <span className="font-mono">{transition.duration.toFixed(1)}s</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={Math.max(0.1, maxDuration)}
                  step={0.1}
                  value={Math.min(transition.duration, maxDuration)}
                  onChange={(e) =>
                    updateTransition(transition.id, {
                      duration: parseFloat(e.target.value),
                    })
                  }
                  className="w-full h-1 bg-[#333] rounded-lg appearance-none cursor-pointer accent-purple-500"
                />
                <p className="text-[9px] text-[#555]">
                  max {maxDuration.toFixed(1)}s based on shorter adjacent clip
                </p>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
    </div>
  );
};

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const frames = Math.floor((seconds % 1) * 30);
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}:${frames.toString().padStart(2, "0")}`;
}
