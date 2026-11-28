import { create } from "zustand";
import type { ProjectState, Clip, Keyframe, MediaAsset, Effect, Transition, Transform, ReferenceAsset, SpeedRamp, FreeformSpeedCurve, SpeedPoint } from "../types/project";
import { noteRedo, noteUndo, resetTelemetry } from "../services/editTelemetry";
import type { PacingPlan } from "../types/pacing";
import {
  clipSourceTimeAt,
  normalizeSpeedCurve,
  removeSpeedPoint,
  sliceClipSpeed,
  trimClipHead,
  upsertSpeedPoint,
} from "../lib/speedCurve";

interface HistoryEntry {
  name: string;
  timeline: ProjectState["timeline"];
  mediaBin: ProjectState["mediaBin"];
  referenceBank: ProjectState["referenceBank"];
  captions: ProjectState["captions"];
  transitions: ProjectState["transitions"];
  key?: string;
  at?: number;
}

export interface ProjectStore extends ProjectState {
  setProjectName: (name: string) => void;
  addAsset: (asset: MediaAsset) => void;
  updateAsset: (assetId: string, patch: Partial<MediaAsset>) => void;
  addClipToTrack: (trackId: string, clip: Omit<Clip, "id">) => void;
  moveClip: (clipId: string, newStartTime: number) => void;
  moveClipToTrack: (clipId: string, trackId: string, newStartTime?: number) => void;
  updateClipDuration: (clipId: string, newDuration: number) => void;
  updateClip: (clipId: string, patch: Partial<Omit<Clip, "id">>) => void;
  splitClip: (clipId: string, splitTime: number) => void;
  rippleTrimClip: (clipId: string, edge: "start" | "end", newDuration: number) => void;
  rollTrimClips: (leftClipId: string, rightClipId: string, delta: number) => void;
  slipClip: (clipId: string, deltaOffset: number) => void;
  slideClip: (clipId: string, newStartTime: number) => void;
  removeClip: (clipId: string) => void;
  replaceClipVoice: (
    clipId: string,
    replacement: {
      assetId: string;
      voiceId: string;
      voiceName: string;
      duration: number;
    },
  ) => void;
  restoreClipVoice: (clipId: string) => void;
  setPlayheadPosition: (time: number | ((prev: number) => number)) => void;
  loadProject: (state: ProjectState) => void;
  updateClipEffects: (clipId: string, effect: Effect) => void;
  updateClipOpacity: (clipId: string, opacity: number) => void;
  updateClipTransform: (clipId: string, transform: Partial<Transform>) => void;
  updateClipVolume: (clipId: string, volume: number) => void;
  updateClipSpeed: (clipId: string, speed: number) => void;
  setClipSpeedRamp: (clipId: string, ramp: SpeedRamp | null) => void;
  setClipSpeedCurve: (clipId: string, curve: FreeformSpeedCurve | null) => void;
  upsertClipSpeedPoint: (clipId: string, point: SpeedPoint) => void;
  removeClipSpeedPoint: (clipId: string, time: number) => void;
  updateTrackVolume: (trackId: string, volume: number) => void;
  updateMasterVolume: (volume: number) => void;
  setClipKeyframe: (clipId: string, property: string, keyframe: Keyframe) => void;
  updateClipKeyframe: (
    clipId: string,
    property: string,
    fromTime: number,
    patch: Partial<Pick<Keyframe, "time" | "value" | "interpolation" | "bezier">>,
  ) => void;
  removeClipKeyframe: (clipId: string, property: string, time: number) => void;
  applyClipAudioPreset: (clipId: string, preset: "fadeIn" | "fadeOut" | "normalize") => void;
  addCaptions: (segments: { start: number; end: number; text: string; style?: Record<string, unknown> }[]) => void;
  clearCaptions: () => void;

  addTransition: (transition: Omit<Transition, "id">) => void;
  updateTransition: (id: string, patch: Partial<Omit<Transition, "id">>) => void;
  removeTransition: (id: string) => void;
  addReference: (reference: ReferenceAsset) => void;
  removeReference: (id: string) => void;
  updateReference: (id: string, patch: Partial<ReferenceAsset>) => void;
  setProjectSettings: (patch: { name?: string; width?: number; height?: number; fps?: number }) => void;
  resetProject: () => void;
  setPacingPlan: (plan: PacingPlan | null) => void;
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
  referenceBank: safeClone(state.referenceBank),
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
  referenceBank: [],
  captions: [],
  transitions: [],
  masterVolume: 1,
};

const COALESCE_WINDOW_MS = 600;

let transactionDepth = 0;
let activeTransactionKey: string | null = null;
let transactionNeedsFreshEntry = false;

export function beginHistoryTransaction(key: string): void {
  transactionDepth += 1;
  activeTransactionKey = key;
  transactionNeedsFreshEntry = true;
}

export function endHistoryTransaction(): void {
  transactionDepth = Math.max(0, transactionDepth - 1);
  if (transactionDepth === 0) {
    activeTransactionKey = null;
    transactionNeedsFreshEntry = false;
  }
}

export function currentGestureKey(): string | null {
  return transactionDepth > 0 ? activeTransactionKey : null;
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

export const useProjectStore = create<ProjectStore>((set, get) => ({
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

  setPacingPlan: (plan) => set((state) => ({ ...state, pacingPlan: plan })),

  resetProject: () =>
    set((state) => {
      resetTelemetry();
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

  addReference: (reference) =>
    set((state) => {
      const next = { ...state, referenceBank: [...state.referenceBank, reference] };
      return { ...next, ...pushHistory(state, next, `reference:${reference.id}`) };
    }),

  removeReference: (id) =>
    set((state) => {
      const next = { ...state, referenceBank: state.referenceBank.filter((r) => r.id !== id) };
      return { ...next, ...pushHistory(state, next, `reference:${id}`) };
    }),

  updateReference: (id, patch) =>
    set((state) => {
      const next = {
        ...state,
        referenceBank: state.referenceBank.map((r) => (r.id === id ? { ...r, ...patch } : r)),
      };
      return { ...next, ...pushHistory(state, next, `reference:${id}`) };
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
      let replacementAudioClipId: string | undefined;
      const newTracks = state.timeline.tracks.map((track) => {
        const clipIndex = track.clips.findIndex((c) => c.id === clipId);
        if (clipIndex === -1) return track;

        const clip = track.clips[clipIndex];
        const localSplit = splitTime - clip.startTime;
        if (localSplit <= 0 || localSplit >= clip.duration) return track;

        replacementAudioClipId = clip.voiceReplacement?.audioClipId;
        const originalVolume = clip.voiceReplacement?.originalVolume ?? clip.volume;

        const { head, tail } = sliceClipSpeed(clip, localSplit);

        const left: Clip = {
          ...clip,
          ...head,
          duration: localSplit,
          groupId: undefined,
          volume: originalVolume,
          voiceReplacement: undefined,
        };
        const right: Clip = {
          ...clip,
          ...tail,
          id: Math.random().toString(36).slice(2, 11),
          startTime: clip.startTime + localSplit,
          duration: clip.duration - localSplit,
          offset: clip.offset + clipSourceTimeAt(clip, localSplit),
          groupId: undefined,
          volume: originalVolume,
          voiceReplacement: undefined,
        };

        const clips = [...track.clips];
        clips.splice(clipIndex, 1, left, right);
        return { ...track, clips };
      });

      const cleanedTracks = newTracks
        .map((track) => ({
          ...track,
          clips: replacementAudioClipId
            ? track.clips.filter((clip) => clip.id !== replacementAudioClipId)
            : track.clips,
        }))
        .filter(
          (track) => !(track.id === "voice-replacements" && track.clips.length === 0),
        );

      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks: cleanedTracks,
          duration: computeDuration(cleanedTracks),
        },
      };
      return { ...next, ...pushHistory(state, next) };
    }),

  rippleTrimClip: (clipId, edge, newDuration) =>
    set((state) => {
      const target = Math.max(0.1, newDuration);
      const track = state.timeline.tracks.find((t) =>
        t.clips.some((c) => c.id === clipId),
      );
      const clip = track?.clips.find((c) => c.id === clipId);
      if (!track || !clip) return state;

      const delta = target - clip.duration;
      if (Math.abs(delta) < 1e-6) return state;

      const oldEnd = clip.startTime + clip.duration;
      const newTracks = state.timeline.tracks.map((t) => {
        if (t.id !== track.id) return t;
        const clips = t.clips.map((c) => {
          if (c.id === clipId) {
            if (edge === "start") {
              const { offset, ...speed } = trimClipHead(clip, clip.duration - target);
              return {
                ...c,
                ...speed,
                offset: Math.max(0, offset),
                duration: target,
              };
            }
            return { ...c, duration: target };
          }
          if (c.startTime >= oldEnd - 1e-6) {
            return { ...c, startTime: Math.max(0, c.startTime + delta) };
          }
          return c;
        });
        return { ...t, clips };
      });

      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks: newTracks,
          duration: computeDuration(newTracks),
        },
      };
      return { ...next, ...pushHistory(state, next, `ripple:${clipId}`) };
    }),

  rollTrimClips: (leftClipId, rightClipId, delta) =>
    set((state) => {
      const track = state.timeline.tracks.find(
        (t) =>
          t.clips.some((c) => c.id === leftClipId) &&
          t.clips.some((c) => c.id === rightClipId),
      );
      if (!track) return state;
      const left = track.clips.find((c) => c.id === leftClipId);
      const right = track.clips.find((c) => c.id === rightClipId);
      if (!left || !right) return state;

      const leftTarget = Math.max(0.1, left.duration + delta);
      const rightTarget = Math.max(0.1, right.duration - delta);
      if (Math.abs(leftTarget - left.duration) < 1e-6) return state;

      const boundary = left.startTime + leftTarget;
      const rightOffsetDelta = boundary - right.startTime;

      const newTracks = state.timeline.tracks.map((t) => {
        if (t.id !== track.id) return t;
        const clips = t.clips.map((c) => {
          if (c.id === leftClipId) return { ...c, duration: leftTarget };
          if (c.id === rightClipId) {
            const { offset, ...speed } = trimClipHead(right, rightOffsetDelta);
            return {
              ...c,
              ...speed,
              startTime: boundary,
              offset: Math.max(0, offset),
              duration: rightTarget,
            };
          }
          return c;
        });
        return { ...t, clips };
      });

      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks: newTracks,
          duration: computeDuration(newTracks),
        },
      };
      return { ...next, ...pushHistory(state, next, `roll:${leftClipId}`) };
    }),

  slipClip: (clipId, deltaOffset) =>
    set((state) => {
      const track = state.timeline.tracks.find((t) =>
        t.clips.some((c) => c.id === clipId),
      );
      const clip = track?.clips.find((c) => c.id === clipId);
      if (!track || !clip) return state;

      const asset = state.mediaBin.find((a) => a.id === clip.assetId);
      const maxOffset = Math.max(
        0,
        (asset?.duration ?? clip.offset + clip.duration) - clip.duration,
      );
      const nextOffset = Math.max(0, Math.min(maxOffset, clip.offset + deltaOffset));
      if (Math.abs(nextOffset - clip.offset) < 1e-6) return state;

      const newTracks = state.timeline.tracks.map((t) => {
        if (t.id !== track.id) return t;
        return {
          ...t,
          clips: t.clips.map((c) =>
            c.id === clipId ? { ...c, offset: nextOffset } : c,
          ),
        };
      });

      const next = {
        ...state,
        timeline: { ...state.timeline, tracks: newTracks },
      };
      return { ...next, ...pushHistory(state, next, `slip:${clipId}`) };
    }),

  slideClip: (clipId, newStartTime) =>
    set((state) => {
      const track = state.timeline.tracks.find((t) =>
        t.clips.some((c) => c.id === clipId),
      );
      const clip = track?.clips.find((c) => c.id === clipId);
      if (!track || !clip) return state;

      const target = Math.max(0, newStartTime);
      const delta = target - clip.startTime;
      if (Math.abs(delta) < 1e-6) return state;

      const oldEnd = clip.startTime + clip.duration;
      const sorted = [...track.clips].sort((a, b) => a.startTime - b.startTime);
      const index = sorted.findIndex((c) => c.id === clipId);
      const prev = index > 0 ? sorted[index - 1] : null;
      const nextClip = index < sorted.length - 1 ? sorted[index + 1] : null;

      const newTracks = state.timeline.tracks.map((t) => {
        if (t.id !== track.id) return t;
        const clips = t.clips.map((c) => {
          if (c.id === clipId) return { ...c, startTime: target };
          if (prev && c.id === prev.id) {
            return { ...c, duration: Math.max(0.1, c.duration + delta) };
          }
          if (nextClip && c.id === nextClip.id) {
            const nextOffsetDelta = target + clip.duration - oldEnd;
            const { offset, ...speed } = trimClipHead(nextClip, nextOffsetDelta);
            return {
              ...c,
              ...speed,
              startTime: Math.max(0, c.startTime + delta),
              offset: Math.max(0, offset),
              duration: Math.max(0.1, c.duration - delta),
            };
          }
          return c;
        });
        return { ...t, clips };
      });

      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks: newTracks,
          duration: computeDuration(newTracks),
        },
      };
      return { ...next, ...pushHistory(state, next, `slide:${clipId}`) };
    }),

  removeClip: (clipId) =>
    set((state) => {
      const removed = state.timeline.tracks
        .flatMap((track) => track.clips)
        .find((clip) => clip.id === clipId);
      const replacementId = removed?.voiceReplacement?.audioClipId;
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.filter((c) => c.id !== clipId && c.id !== replacementId),
      }));
      const tracks = newTracks.filter(
        (track) => !(track.id === "voice-replacements" && track.clips.length === 0),
      );
      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks,
          duration: computeDuration(tracks),
        },
      };
      return { ...next, ...pushHistory(state, next) };
    }),

  replaceClipVoice: (clipId, replacement) =>
    set((state) => {
      const sourceTrack = state.timeline.tracks.find((track) =>
        track.clips.some((clip) => clip.id === clipId),
      );
      const sourceClip = sourceTrack?.clips.find((clip) => clip.id === clipId);
      if (!sourceTrack || !sourceClip) return state;

      const previousAudioClipId = sourceClip.voiceReplacement?.audioClipId;
      const originalVolume =
        sourceClip.voiceReplacement?.originalVolume ?? sourceClip.volume;
      const originalGroupId =
        sourceClip.voiceReplacement?.originalGroupId ?? sourceClip.groupId;
      const groupId = Math.random().toString(36).slice(2, 11);
      const audioClipId = `voice-${Math.random().toString(36).slice(2, 11)}`;
      const voiceTrackId = "voice-replacements";
      const audioClip: Clip = {
        id: audioClipId,
        assetId: replacement.assetId,
        startTime: sourceClip.startTime,
        duration: sourceClip.duration,
        offset: 0,
        layer: 0,
        effects: [],
        opacity: 1,
        volume: originalVolume,
        transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
        keyframes: {},
        speed: sourceClip.speed ?? 1,
        groupId,
      };

      let tracks: ProjectState["timeline"]["tracks"] = state.timeline.tracks.map(
        (track) => ({
          ...track,
          clips: track.clips
            .filter((clip) => clip.id !== previousAudioClipId)
            .map((clip) =>
              clip.id === clipId
                ? {
                    ...clip,
                    volume: 0,
                    groupId,
                    voiceReplacement: {
                      assetId: replacement.assetId,
                      voiceId: replacement.voiceId,
                      voiceName: replacement.voiceName,
                      audioClipId,
                      originalVolume,
                      originalGroupId,
                    },
                  }
                : clip,
            ),
        }),
      );

      if (tracks.some((track) => track.id === voiceTrackId)) {
        tracks = tracks.map((track) =>
          track.id === voiceTrackId
            ? { ...track, clips: [...track.clips, audioClip] }
            : track,
        );
      } else {
        tracks = [
          ...tracks,
          {
            id: voiceTrackId,
            type: "audio",
            clips: [audioClip],
            volume: 1,
            visible: true,
            muted: false,
            locked: false,
          },
        ];
      }

      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks,
          duration: computeDuration(tracks),
        },
      };
      return { ...next, ...pushHistory(state, next, `voice:${clipId}`) };
    }),

  restoreClipVoice: (clipId) =>
    set((state) => {
      const sourceTrack = state.timeline.tracks.find((track) =>
        track.clips.some((clip) => clip.id === clipId),
      );
      const sourceClip = sourceTrack?.clips.find((clip) => clip.id === clipId);
      if (!sourceClip?.voiceReplacement) return state;

      const { audioClipId, originalVolume, originalGroupId } =
        sourceClip.voiceReplacement;
      const tracks = state.timeline.tracks
        .map((track) => ({
          ...track,
          clips: track.clips
            .filter((clip) => clip.id !== audioClipId)
            .map((clip) =>
              clip.id === clipId
                ? {
                    ...clip,
                    volume: originalVolume,
                    groupId: originalGroupId,
                    voiceReplacement: undefined,
                  }
                : clip,
            ),
        }))
        .filter(
          (track) => !(track.id === "voice-replacements" && track.clips.length === 0),
        );

      const next = {
        ...state,
        timeline: {
          ...state.timeline,
          tracks,
          duration: computeDuration(tracks),
        },
      };
      return { ...next, ...pushHistory(state, next, `voice:${clipId}`) };
    }),

  setPlayheadPosition: (time) =>
    set((state) => ({
      playheadPosition:
        typeof time === "function" ? time(state.playheadPosition) : time,
    })),

  loadProject: (state) =>
    set((prev) => {
      resetTelemetry();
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
        referenceBank: state.referenceBank || [],
        captions: state.captions || [],
        transitions: state.transitions || [],
        masterVolume: state.masterVolume ?? 1,
        pacingPlan: state.pacingPlan ?? null,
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

  setClipSpeedRamp: (clipId, ramp) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId ? { ...clip, speedRamp: ramp ?? undefined } : clip,
        ),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `speed-ramp:${clipId}`) };
    }),

  setClipSpeedCurve: (clipId, curve) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          if (!curve) return { ...clip, speedCurve: undefined };
          return {
            ...clip,
            speedCurve: {
              points: normalizeSpeedCurve(curve.points, clip.duration),
            },
          };
        }),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `speed-curve:${clipId}`) };
    }),

  upsertClipSpeedPoint: (clipId, point) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          const current = clip.speedCurve?.points ?? [
            { time: 0, speed: clip.speed ?? 1, interpolation: "linear" as const },
            { time: clip.duration, speed: clip.speed ?? 1, interpolation: "linear" as const },
          ];
          return {
            ...clip,
            speedCurve: {
              points: normalizeSpeedCurve(upsertSpeedPoint(current, point), clip.duration),
            },
          };
        }),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `speed-point:${clipId}`) };
    }),

  removeClipSpeedPoint: (clipId, time) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId || !clip.speedCurve) return clip;
          return {
            ...clip,
            speedCurve: {
              points: normalizeSpeedCurve(
                removeSpeedPoint(clip.speedCurve.points, time),
                clip.duration,
              ),
            },
          };
        }),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `speed-point:${clipId}`) };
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

  updateClipKeyframe: (clipId, property, fromTime, patch) =>
    set((state) => {
      const newTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip;
          const list = (clip.keyframes[property] ?? [])
            .map((k) =>
              Math.abs(k.time - fromTime) < 1e-6 ? { ...k, ...patch } : k,
            )
            .sort((a, b) => a.time - b.time);
          return { ...clip, keyframes: { ...clip.keyframes, [property]: list } };
        }),
      }));
      const next = { ...state, timeline: { ...state.timeline, tracks: newTracks } };
      return { ...next, ...pushHistory(state, next, `keyframe:${clipId}:${property}`) };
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
        style: seg.style ?? {},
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

  undo: () => {
    const current = get();
    if (current._historyIndex <= 0) return;
    noteUndo(current.id);
    set((state) => {
      if (state._historyIndex <= 0) return state;
      const entry = state._history[state._historyIndex - 1];
      return {
        ...state,
        name: entry.name,
        timeline: { ...entry.timeline, duration: computeDuration(entry.timeline.tracks) },
        mediaBin: entry.mediaBin,
        referenceBank: entry.referenceBank,
        captions: entry.captions,
        transitions: entry.transitions,
        _historyIndex: state._historyIndex - 1,
        canUndo: state._historyIndex - 1 > 0,
        canRedo: true,
      };
    });
  },

  redo: () => {
    const current = get();
    if (current._historyIndex >= current._history.length - 1) return;
    noteRedo(current.id);
    set((state) => {
      if (state._historyIndex >= state._history.length - 1) return state;
      const entry = state._history[state._historyIndex + 1];
      return {
        ...state,
        name: entry.name,
        timeline: { ...entry.timeline, duration: computeDuration(entry.timeline.tracks) },
        mediaBin: entry.mediaBin,
        referenceBank: entry.referenceBank,
        captions: entry.captions,
        transitions: entry.transitions,
        _historyIndex: state._historyIndex + 1,
        canUndo: true,
        canRedo: state._historyIndex + 1 < state._history.length - 1,
      };
    });
  },
}));
