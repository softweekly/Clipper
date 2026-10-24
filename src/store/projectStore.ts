import { create } from "zustand";
import type { ProjectState, Clip, MediaAsset, Effect, Transition, Transform } from "../types/project";

interface HistoryEntry {
  name: string;
  timeline: ProjectState["timeline"];
  mediaBin: ProjectState["mediaBin"];
  captions: ProjectState["captions"];
  transitions: ProjectState["transitions"];
}

interface ProjectStore extends ProjectState {
  // Actions
  setProjectName: (name: string) => void;
  addAsset: (asset: MediaAsset) => void;
  updateAsset: (assetId: string, patch: Partial<MediaAsset>) => void;
  addClipToTrack: (trackId: string, clip: Omit<Clip, "id">) => void;
  moveClip: (clipId: string, newStartTime: number) => void;
  updateClipDuration: (clipId: string, newDuration: number) => void;
  splitClip: (clipId: string, splitTime: number) => void;
  removeClip: (clipId: string) => void;
  setPlayheadPosition: (time: number | ((prev: number) => number)) => void;
  loadProject: (state: ProjectState) => void;
  updateClipEffects: (clipId: string, effect: Effect) => void;
  updateClipOpacity: (clipId: string, opacity: number) => void;
  updateClipTransform: (clipId: string, transform: Transform) => void;
  updateClipVolume: (clipId: string, volume: number) => void;
  addCaptions: (segments: { start: number; end: number; text: string }[]) => void;
  addTransition: (transition: Omit<Transition, "id">) => void;
  updateTransition: (id: string, patch: Partial<Omit<Transition, "id">>) => void;
  removeTransition: (id: string) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  playheadPosition: number;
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
      { id: "v1", type: "video", clips: [] },
      { id: "v2", type: "video", clips: [] },
      { id: "a1", type: "audio", clips: [] },
      { id: "c1", type: "caption", clips: [] },
    ],
    duration: 0,
  },
  mediaBin: [],
  captions: [],
  transitions: [],
};

function pushHistory(
  state: ProjectStore,
  nextState: ProjectState,
): Pick<ProjectStore, "_history" | "_historyIndex" | "canUndo" | "canRedo"> {
  const trimmed = state._history.slice(0, state._historyIndex + 1);
  const entry = cloneHistoryEntry(nextState);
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

  _history: [cloneHistoryEntry(initialProjectState)],
  _historyIndex: 0,
  canUndo: false,
  canRedo: false,

  setProjectName: (name) => set((state) => {
    const next = { ...state, name };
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
      return { ...next, ...pushHistory(state, next) };
    }),

  addClipToTrack: (trackId, clipData) =>
    set((state) => {
      const newClip: Clip = {
        ...clipData,
        id: Math.random().toString(36).substr(2, 9),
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
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId
            ? { ...clip, startTime: Math.max(0, newStartTime) }
            : clip,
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
      return { ...next, ...pushHistory(state, next) };
    }),

  updateClipDuration: (clipId, newDuration) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId
            ? { ...clip, duration: Math.max(0.1, newDuration) }
            : clip,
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
      return { ...next, ...pushHistory(state, next) };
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
        };
        const right: Clip = {
          ...clip,
          id: Math.random().toString(36).substr(2, 9),
          startTime: clip.startTime + localSplit,
          duration: clip.duration - localSplit,
          offset: clip.offset + localSplit,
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
      const next = {
        ...prev,
        id: state.id,
        name: state.name,
        resolution: state.resolution,
        timeline: {
          ...state.timeline,
          duration: computeDuration(state.timeline.tracks),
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
      return { ...next, ...pushHistory(state, next) };
    }),

  updateClipOpacity: (clipId, opacity) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId ? { ...clip, opacity: Math.max(0, Math.min(1, opacity)) } : clip,
        ),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next) };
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
      return { ...next, ...pushHistory(state, next) };
    }),

  updateClipVolume: (clipId, volume) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId ? { ...clip, volume: Math.max(0, Math.min(1, volume)) } : clip,
        ),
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

  addTransition: (transition) =>
    set((state) => {
      const newTransition: Transition = {
        ...transition,
        id: Math.random().toString(36).substr(2, 9),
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
      return { ...next, ...pushHistory(state, next) };
    }),

  removeTransition: (id) =>
    set((state) => {
      const next = { ...state, transitions: state.transitions.filter((t) => t.id !== id) };
      return { ...next, ...pushHistory(state, next) };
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
