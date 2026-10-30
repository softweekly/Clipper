import { create } from "zustand";
import type { ProjectState, Clip, Keyframe, MediaAsset, Effect, Transition, Transform } from "../types/project";

interface HistoryEntry {
  name: string;
  timeline: ProjectState["timeline"];
  mediaBin: ProjectState["mediaBin"];
  captions: ProjectState["captions"];
  transitions: ProjectState["transitions"];
  /**
   * Identifies the gesture that produced this entry (e.g. `move:clip-1`).
   * Consecutive entries with the same key inside the coalescing window collapse,
   * so dragging a clip or sliding a fader is a single undo step.
   */
  key?: string;
  /** Timestamp of the last update, used for the coalescing window. */
  at?: number;
}

interface ProjectStore extends ProjectState {
  // Actions
  setProjectName: (name: string) => void;
  addAsset: (asset: MediaAsset) => void;
  updateAsset: (assetId: string, patch: Partial<MediaAsset>) => void;
  addClipToTrack: (trackId: string, clip: Omit<Clip, "id">) => void;
  moveClip: (clipId: string, newStartTime: number) => void;
  moveClipToTrack: (clipId: string, trackId: string, newStartTime?: number) => void;
  updateClipDuration: (clipId: string, newDuration: number) => void;
  updateClip: (clipId: string, patch: Partial<Omit<Clip, "id">>) => void;
  splitClip: (clipId: string, splitTime: number) => void;
  removeClip: (clipId: string) => void;
  setPlayheadPosition: (time: number | ((prev: number) => number)) => void;
  loadProject: (state: ProjectState) => void;
  updateClipEffects: (clipId: string, effect: Effect) => void;
  updateClipOpacity: (clipId: string, opacity: number) => void;
  updateClipTransform: (clipId: string, transform: Partial<Transform>) => void;
  updateClipVolume: (clipId: string, volume: number) => void;
  updateClipSpeed: (clipId: string, speed: number) => void;
  updateTrackVolume: (trackId: string, volume: number) => void;
  updateMasterVolume: (volume: number) => void;
  setClipKeyframe: (clipId: string, property: string, keyframe: Keyframe) => void;
  removeClipKeyframe: (clipId: string, property: string, time: number) => void;
  applyClipAudioPreset: (clipId: string, preset: "fadeIn" | "fadeOut" | "normalize") => void;
  addCaptions: (segments: { start: number; end: number; text: string }[]) => void;
  clearCaptions: () => void;

  addTransition: (transition: Omit<Transition, "id">) => void;
  updateTransition: (id: string, patch: Partial<Omit<Transition, "id">>) => void;
  removeTransition: (id: string) => void;
  setProjectSettings: (patch: { name?: string; width?: number; height?: number; fps?: number }) => void;
  resetProject: () => void;
  selectClip: (clipId: string, additive?: boolean, rangeAnchor?: string | null) => void;
  clearSelection: () => void;
  groupSelected: () => void;
  ungroup: (groupId: string) => void;
  setTrackLocked: (trackId: string, locked: boolean) => void;
  setTrackVisible: (trackId: string, visible: boolean) => void;
  setTrackMuted: (trackId: string, muted: boolean) => void;
  addTrack: (type: "video" | "audio") => void;
  removeTrack: (trackId: string) => void;
  setTrackSolo: (trackId: string, solo: boolean) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  playheadPosition: number;
  selectedClipIds: string[];
  // Internal history state
  _history: HistoryEntry[];
  _historyIndex: number;
}

const MAX_HISTORY = 50;

const computeDuration = (tracks: { clips: { startTime: number; duration: number }[] }[]) => {
  const allClips = tracks.flatMap((t) => t.clips);
  return Math.max(0, ...allClips.map((c) => c.startTime + c.duration));
};

function safeClone<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

const cloneHistoryEntry = (state: ProjectState): HistoryEntry => ({
  name: state.name,
  timeline: safeClone(state.timeline),
  mediaBin: safeClone(state.mediaBin),
  captions: safeClone(state.captions),
  transitions: safeClone(state.transitions),
});


const initialProjectState: ProjectState = {
  id: "project-1",
  name: "Untitled Project",
  resolution: { width: 1920, height: 1080, fps: 30 },
  timeline: {
    tracks: [
      { id: "v1", type: "video", clips: [], visible: true, locked: false, muted: false, solo: false, volume: 1 },
      { id: "v2", type: "video", clips: [], visible: true, locked: false, muted: false, solo: false, volume: 1 },
      { id: "a1", type: "audio", clips: [], visible: true, locked: false, muted: false, solo: false, volume: 1 },
      { id: "c1", type: "caption", clips: [], visible: true, locked: false, muted: false, solo: false, volume: 1 },
    ],
    duration: 0,
  },
  mediaBin: [],
  captions: [],
  transitions: [],
  masterVolume: 1,
};

/**
 * Window in which repeated updates sharing a history key collapse into one
 * entry: long enough to cover a slider drag, short enough that two deliberate
 * adjustments remain separate undo steps.
 */
const COALESCE_WINDOW_MS = 600;

/**
 * Continuous gestures (timeline drags) open a transaction so every update inside
 * it collapses into one undo step however long the gesture lasts.
 */
let transactionDepth = 0;
let activeTransactionKey: string | null = null;
let transactionNeedsFreshEntry = false;

/** Start grouping history updates into a single undo step. */
export function beginHistoryTransaction(key: string): void {
  transactionDepth += 1;
  activeTransactionKey = key;
  transactionNeedsFreshEntry = true;
}

/** Close the gesture opened by {@link beginHistoryTransaction}. */
export function endHistoryTransaction(): void {
  transactionDepth = Math.max(0, transactionDepth - 1);
  if (transactionDepth === 0) {
    activeTransactionKey = null;
    transactionNeedsFreshEntry = false;
  }
}

function pushHistory(
  state: ProjectStore,
  nextState: ProjectState,
  key?: string,
): Pick<ProjectStore, "_history" | "_historyIndex" | "canUndo" | "canRedo"> {
  const now = Date.now();
  const inTransaction = activeTransactionKey !== null;
  const effectiveKey = activeTransactionKey ?? key;
  const tip = state._history[state._historyIndex];
  const atTip = state._historyIndex === state._history.length - 1;

  // The first update inside a transaction must always start a fresh entry, so a
  // gesture that repeats the previous one is not merged into it.
  const startsFresh = inTransaction && transactionNeedsFreshEntry;
  if (inTransaction) transactionNeedsFreshEntry = false;

  const sameGesture = effectiveKey !== undefined && tip?.key === effectiveKey;
  const recent = now - (tip?.at ?? 0) <= COALESCE_WINDOW_MS;
  const collapse =
    Boolean(effectiveKey) && sameGesture && atTip && !startsFresh && (inTransaction || recent);

  if (collapse) {
    // Replace the in-progress entry: undo still lands on the state from before
    // the gesture began.
    const nextHistory = [...state._history];
    nextHistory[state._historyIndex] = {
      ...cloneHistoryEntry(nextState),
      key: effectiveKey,
      at: now,
    };
    return {
      _history: nextHistory,
      _historyIndex: state._historyIndex,
      canUndo: state._historyIndex > 0,
      canRedo: false,
    };
  }

  const trimmed = state._history.slice(0, state._historyIndex + 1);
  const entry: HistoryEntry = { ...cloneHistoryEntry(nextState), key: effectiveKey, at: now };
  const nextHistory = [...trimmed, entry];
  if (nextHistory.length > MAX_HISTORY) {
    nextHistory.shift();
  }
  const nextIndex = nextHistory.length - 1;

  return {
    _history: nextHistory,
    _historyIndex: nextIndex,
    canUndo: nextIndex > 0,
    canRedo: false,
  };
}

export const useProjectStore = create<ProjectStore>((set) => ({
  ...initialProjectState,
  playheadPosition: 0,
  selectedClipIds: [],

  _history: [cloneHistoryEntry(initialProjectState)],
  _historyIndex: 0,
  canUndo: false,
  canRedo: false,

  setProjectName: (name) => set((state) => {
    const next = { ...state, name };
    return { ...next, ...pushHistory(state, next, "project:name") };
  }),

  resetProject: () =>
    set((state) => {
      const next = { ...initialProjectState, id: Math.random().toString(36).slice(2, 9) };
      return { ...next, ...pushHistory(state, next) };
    }),

  addAsset: (asset) =>
    set((state) => {
      const next = { ...state, mediaBin: [...state.mediaBin, asset] };
      return { ...next, ...pushHistory(state, next) };
    }),

  updateAsset: (assetId, patch) =>
    set((state) => {
      const next = {
        ...state,
        mediaBin: state.mediaBin.map((a) => (a.id === assetId ? { ...a, ...patch } : a)),
      };
      return { ...next, ...pushHistory(state, next, `asset:${assetId}`) };
    }),

  addClipToTrack: (trackId, clipData) =>
    set((state) => {
      const newClip: Clip = {
        ...clipData,
        keyframes: clipData.keyframes ?? {},
        speed: clipData.speed ?? 1,
        id: Math.random().toString(36).slice(2, 11),
      };

      const newTracks = state.timeline.tracks.map((track) => {
        if (track.id === trackId) {
          return { ...track, clips: [...track.clips, newClip] };
        }
        return track;
      });

      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks: newTracks,
          duration: computeDuration(newTracks),
        },
      };
      return { ...next, ...pushHistory(state, next) };
    }),

  moveClip: (clipId, newStartTime) =>
    set((state) => {
      const movedClip = state.timeline.tracks
        .flatMap((t) => t.clips)
        .find((c) => c.id === clipId);
      const groupId = movedClip?.groupId;
      const delta = Math.max(0, newStartTime) - (movedClip?.startTime ?? 0);

      // A click that does not actually move the clip should not touch history.
      if (Math.abs(delta) < 1e-6) return state;

      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id === clipId) {
            return { ...clip, startTime: Math.max(0, newStartTime) };
          }
          if (groupId && clip.groupId === groupId) {
            return { ...clip, startTime: Math.max(0, clip.startTime + delta) };
          }
          return clip;
        }),
      }));
      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks: newTracks,
          duration: computeDuration(newTracks),
        },
      };
      return { ...next, ...pushHistory(state, next, `move:${clipId}`) };
    }),

  moveClipToTrack: (clipId, trackId, newStartTime) =>
    set((state) => {
      const source = state.timeline.tracks.find((track) =>
        track.clips.some((clip) => clip.id === clipId),
      );
      if (!source) return state;

      const clip = source.clips.find((c) => c.id === clipId);
      if (!clip) return state;
      if (state.timeline.tracks.find((t) => t.id === trackId)?.locked) return state;
      if (source.locked) return state;

      const moved = {
        ...clip,
        startTime: Math.max(0, newStartTime ?? clip.startTime),
      };

      const newTracks = state.timeline.tracks.map((track) => {
        if (track.id === source.id) {
          return { ...track, clips: track.clips.filter((c) => c.id !== clipId) };
        }
        if (track.id === trackId) {
          return { ...track, clips: [...track.clips, moved] };
        }
        return track;
      });

      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks: newTracks,
          duration: computeDuration(newTracks),
        },
      };
      return { ...next, ...pushHistory(state, next, `move:${clipId}`) };
    }),

  setProjectSettings: (patch) =>
    set((state) => {
      const next = {
        ...state,
        name: patch.name ?? state.name,
        resolution: {
          width: patch.width ?? state.resolution.width,
          height: patch.height ?? state.resolution.height,
          fps: patch.fps ?? state.resolution.fps,
        },
      };
      return { ...next, ...pushHistory(state, next, "project:settings") };
    }),

  updateClipDuration: (clipId, newDuration) =>
    set((state) => {
      const target = Math.max(0.1, newDuration);
      const existing = state.timeline.tracks
        .flatMap((track) => track.clips)
        .find((clip) => clip.id === clipId);
      if (!existing || Math.abs(existing.duration - target) < 1e-6) return state;

      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId ? { ...clip, duration: target } : clip,
        ),
      }));
      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks: newTracks,
          duration: computeDuration(newTracks),
        },
      };
      return { ...next, ...pushHistory(state, next, `resize:${clipId}`) };
    }),

  updateClip: (clipId, patch) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId ? { ...clip, ...patch } : clip,
        ),
      }));
      const next = {
        ...state,
        timeline: { ...state.timeline, tracks: newTracks, duration: computeDuration(newTracks) },
      };
      return { ...next, ...pushHistory(state, next, `clip:${clipId}`) };
    }),

  splitClip: (clipId, splitTime) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => {
        const clipIndex = track.clips.findIndex((c) => c.id === clipId);
        if (clipIndex === -1) return track;

        const clip = track.clips[clipIndex];
        const localSplit = splitTime - clip.startTime;
        if (localSplit <= 0 || localSplit >= clip.duration) return track;

        const left: Clip = {
          ...clip,
          duration: localSplit,
          groupId: undefined,
        };
        const right: Clip = {
          ...clip,
          id: Math.random().toString(36).slice(2, 11),
          startTime: clip.startTime + localSplit,
          duration: clip.duration - localSplit,
          offset: clip.offset + localSplit * (clip.speed ?? 1),
          groupId: undefined,
        };

        const clips = [...track.clips];
        clips.splice(clipIndex, 1, left, right);
        return { ...track, clips };
      });

      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks: newTracks,
          duration: computeDuration(newTracks),
        },
      };
      return { ...next, ...pushHistory(state, next) };
    }),

  removeClip: (clipId) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.filter((c) => c.id !== clipId),
      }));
      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks: newTracks,
          duration: computeDuration(newTracks),
        },
      };
      return { ...next, ...pushHistory(state, next) };
    }),

  setPlayheadPosition: (time) =>
    set((state) => ({
      playheadPosition:
        typeof time === "function" ? time(state.playheadPosition) : time,
    })),

  loadProject: (state) =>
    set((prev) => {
      const tracks = state.timeline.tracks.map((track) => ({
        visible: true,
        locked: false,
        muted: false,
        solo: false,
        ...track,
      }));
      const next = {
        ...prev,
        id: state.id,
        name: state.name,
        resolution: state.resolution,
        timeline: {
          ...state.timeline,
          tracks,
          duration: computeDuration(tracks),
        },
        mediaBin: state.mediaBin,
        captions: state.captions || [],
        playheadPosition: 0,
      };
      return { ...next, ...pushHistory(prev, next) };
    }),

  updateClipEffects: (clipId, effect) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          const others = clip.effects.filter((e) => e.id !== effect.id);
          return { ...clip, effects: [...others, { ...effect, enabled: effect.enabled ?? true }] };
        }),
      }));
      const next = {
        ...state,
        timeline: { ...state.timeline, tracks: newTracks },
      };
      return { ...next, ...pushHistory(state, next, `effect:${clipId}:${effect.id}`) };
    }),

  updateClipOpacity: (clipId, opacity) =>
    set((state) => {
      const target = Math.max(0, Math.min(1, opacity));
      const existing = state.timeline.tracks
        .flatMap((track) => track.clips)
        .find((clip) => clip.id === clipId);
      if (!existing || Math.abs(existing.opacity - target) < 1e-6) return state;

      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId ? { ...clip, opacity: target } : clip,
        ),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `opacity:${clipId}`) };
    }),

  updateClipTransform: (clipId, transform) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId ? { ...clip, transform: { ...clip.transform, ...transform } } : clip,
        ),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `transform:${clipId}`) };
    }),

  updateClipVolume: (clipId, volume) =>
    set((state) => {
      const target = Math.max(0, Math.min(1, volume));
      const existing = state.timeline.tracks
        .flatMap((track) => track.clips)
        .find((clip) => clip.id === clipId);
      if (!existing || Math.abs(existing.volume - target) < 1e-6) return state;

      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId ? { ...clip, volume: target } : clip,
        ),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `volume:${clipId}`) };
    }),

  updateClipSpeed: (clipId, speed) =>
    set((state) => {
      const target = Math.max(0.125, Math.min(8, speed));
      const existing = state.timeline.tracks
        .flatMap((track) => track.clips)
        .find((clip) => clip.id === clipId);
      if (!existing || Math.abs((existing.speed ?? 1) - target) < 1e-6) return state;

      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId ? { ...clip, speed: target } : clip,
        ),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `speed:${clipId}`) };
    }),

  updateTrackVolume: (trackId, volume) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) =>
        track.id === trackId ? { ...track, volume: Math.max(0, Math.min(1, volume)) } : track,
      );
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `track-volume:${trackId}`) };
    }),

  updateMasterVolume: (volume) =>
    set((state) => {
      const next = { ...state, masterVolume: Math.max(0, Math.min(1, volume)) };
      return { ...next, ...pushHistory(state, next, "master-volume") };
    }),

  setClipKeyframe: (clipId, property, keyframe) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          const list = (clip.keyframes[property] ?? []).filter((k) => k.time !== keyframe.time);
          const updated = [...list, { ...keyframe }].sort((a, b) => a.time - b.time);
          return { ...clip, keyframes: { ...clip.keyframes, [property]: updated } };
        }),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next) };
    }),

  removeClipKeyframe: (clipId, property, time) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          const updated = (clip.keyframes[property] ?? []).filter((k) => k.time !== time);
          return { ...clip, keyframes: { ...clip.keyframes, [property]: updated } };
        }),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next) };
    }),

  applyClipAudioPreset: (clipId, preset) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          const list = [...(clip.keyframes.volume ?? [])];
          const end = Math.max(0, clip.duration - 0.001);
          if (preset === "fadeIn") {
            list.push({ time: 0, value: 0, interpolation: "linear" });
            list.push({ time: Math.min(1, end), value: clip.volume, interpolation: "linear" });
          } else if (preset === "fadeOut") {
            list.push({ time: Math.max(0, end - 1), value: clip.volume, interpolation: "linear" });
            list.push({ time: end, value: 0, interpolation: "linear" });
          } else if (preset === "normalize") {
            // normalization is handled as an audio filter/effect
            const others = clip.effects.filter((e) => e.id !== "audio-normalize");
            const normalizeEffect: Effect = {
              id: "audio-normalize",
              type: "audio_filter",
              params: { enabled: true },
              enabled: true,
            };
            return { ...clip, effects: [...others, normalizeEffect] };
          }
          const updated = list
            .filter((k, idx, arr) => idx === arr.findIndex((o) => o.time === k.time))
            .sort((a, b) => a.time - b.time);
          return { ...clip, keyframes: { ...clip.keyframes, volume: updated } };
        }),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next) };
    }),

  addCaptions: (segments) =>
    set((state) => {
      const newCaptions = segments.map((seg, idx) => ({
        id: `cap-${Date.now()}-${idx}`,
        startTime: seg.start,
        endTime: seg.end,
        text: seg.text,
        style: {},
      }));
      const next = { ...state, captions: [...state.captions, ...newCaptions] };
      return { ...next, ...pushHistory(state, next) };
    }),

  clearCaptions: () =>
    set((state) => {
      if (state.captions.length === 0) return state;
      const next = { ...state, captions: [] };
      return { ...next, ...pushHistory(state, next) };
    }),

  addTransition: (transition) =>
    set((state) => {
      const newTransition: Transition = {
        ...transition,
        id: Math.random().toString(36).slice(2, 11),
      };
      const next = {
        ...state,
        transitions: [...state.transitions.filter((t) => t.fromClipId !== transition.fromClipId || t.toClipId !== transition.toClipId), newTransition],
      };
      return { ...next, ...pushHistory(state, next) };
    }),

  updateTransition: (id, patch) =>
    set((state) => {
      const next = {
        ...state,
        transitions: state.transitions.map((t) => (t.id === id ? { ...t, ...patch } : t)),
      };
      return { ...next, ...pushHistory(state, next, `transition:${id}`) };
    }),

  removeTransition: (id) =>
    set((state) => {
      const next = { ...state, transitions: state.transitions.filter((t) => t.id !== id) };
      return { ...next, ...pushHistory(state, next) };
    }),

  selectClip: (clipId, additive, rangeAnchor) =>
    set((state) => {
      let selected = [...state.selectedClipIds];
      if (additive) {
        if (selected.includes(clipId)) {
          selected = selected.filter((id) => id !== clipId);
        } else {
          selected.push(clipId);
        }
      } else if (rangeAnchor) {
        const allClips = state.timeline.tracks.flatMap((t) => t.clips);
        const anchorIndex = allClips.findIndex((c) => c.id === rangeAnchor);
        const targetIndex = allClips.findIndex((c) => c.id === clipId);
        if (anchorIndex !== -1 && targetIndex !== -1) {
          const [start, end] =
            anchorIndex < targetIndex
              ? [anchorIndex, targetIndex]
              : [targetIndex, anchorIndex];
          const rangeIds = allClips.slice(start, end + 1).map((c) => c.id);
          selected = Array.from(new Set([...selected, ...rangeIds]));
        }
      } else {
        selected = [clipId];
      }
      return { selectedClipIds: selected };
    }),

  clearSelection: () => set({ selectedClipIds: [] }),

  groupSelected: () =>
    set((state) => {
      const selected = state.selectedClipIds;
      if (selected.length < 2) return state;
      const groupId = Math.random().toString(36).slice(2, 11);
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          selected.includes(clip.id) ? { ...clip, groupId } : clip,
        ),
      }));
      const next = {
        ...state,
        selectedClipIds: [],
        timeline: { ...state.timeline, tracks: newTracks },
      };
      return { ...next, ...pushHistory(state, next) };
    }),

  ungroup: (groupId) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.groupId === groupId ? { ...clip, groupId: undefined } : clip,
        ),
      }));
      const next = {
        ...state,
        timeline: { ...state.timeline, tracks: newTracks },
      };
      return { ...next, ...pushHistory(state, next) };
    }),

  setTrackLocked: (trackId, locked) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) =>
        track.id === trackId ? { ...track, locked } : track,
      );
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `track:${trackId}:locked`) };
    }),

  setTrackVisible: (trackId, visible) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) =>
        track.id === trackId ? { ...track, visible } : track,
      );
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `track:${trackId}:visible`) };
    }),

  addTrack: (type) =>
    set((state) => {
      // Next free id of this kind: v1..vN, a1..aN.
      const prefix = type === "audio" ? "a" : "v";
      const used = new Set(state.timeline.tracks.map((track) => track.id));
      let index = 1;
      while (used.has(`${prefix}${index}`)) index += 1;
      const track = {
        id: `${prefix}${index}`,
        type,
        clips: [],
        volume: 1,
        visible: true,
        muted: false,
        locked: false,
      };

      // Video stacks upwards above the audio tracks; audio goes at the bottom.
      const tracks = [...state.timeline.tracks];
      if (type === "video") {
        const firstAudio = tracks.findIndex((entry) => entry.type === "audio");
        tracks.splice(firstAudio === -1 ? tracks.length : firstAudio, 0, track);
      } else {
        tracks.push(track);
      }

      const next = { ...state, timeline: { ...state.timeline, tracks } };
      return { ...next, ...pushHistory(state, next) };
    }),

  removeTrack: (trackId) =>
    set((state) => {
      const track = state.timeline.tracks.find((entry) => entry.id === trackId);
      // The clips go with the track. That is undoable (the history snapshot keeps
      // the whole timeline), so there is no reason to make the user clear a track
      // by hand first. Only the last remaining track is protected, because a
      // timeline with no tracks has nowhere to drop media.
      if (!track || state.timeline.tracks.length <= 1) {
        return state;
      }
      const tracks = state.timeline.tracks.filter((entry) => entry.id !== trackId);
      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks,
        },
        // Transitions referencing the removed track would dangle.
        transitions: state.transitions.filter((entry) => entry.trackId !== trackId),
      };
      return { ...next, ...pushHistory(state, next) };
    }),

  setTrackMuted: (trackId, muted) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) =>
        track.id === trackId ? { ...track, muted } : track,
      );
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `track:${trackId}:muted`) };
    }),

  setTrackSolo: (trackId, solo) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) =>
        track.id === trackId ? { ...track, solo } : track,
      );
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `track:${trackId}:solo`) };
    }),

  undo: () =>
    set((state) => {
      if (state._historyIndex <= 0) return state;
      const entry = state._history[state._historyIndex - 1];
      return {
        ...state,
        name: entry.name,
        timeline: { ...entry.timeline, duration: computeDuration(entry.timeline.tracks) },
        mediaBin: entry.mediaBin,
        captions: entry.captions,
        transitions: entry.transitions,
        _historyIndex: state._historyIndex - 1,
        canUndo: state._historyIndex - 1 > 0,
        canRedo: true,
      };
    }),

  redo: () =>
    set((state) => {
      if (state._historyIndex >= state._history.length - 1) return state;
      const entry = state._history[state._historyIndex + 1];
      return {
        ...state,
        name: entry.name,
        timeline: { ...entry.timeline, duration: computeDuration(entry.timeline.tracks) },
        mediaBin: entry.mediaBin,
        captions: entry.captions,
        transitions: entry.transitions,
        _historyIndex: state._historyIndex + 1,
        canUndo: true,
        canRedo: state._historyIndex + 1 < state._history.length - 1,
      };
    }),
}));
