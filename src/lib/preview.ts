import type {
  Clip,
  Keyframe,
  ProjectState,
  Track,
  Transition,
} from "../types/project";
import type { AudioMixClip, RenderSegment } from "../services/api";
import { buildAudioMixClips, buildRenderSegments } from "./renderSegments";
import { sliceClipSpeed, trimClipHead } from "./speedCurve";

/** Anything shorter than this is not worth a render segment. */
const MIN_SEGMENT = 0.0005;

/** Slices this close to a clip edge are treated as "no trim". */
const EDGE_EPSILON = 1e-6;

export interface PreviewRange {
  start: number;
  end: number;
}

export interface PreviewOptions {
  /** Timeline second the draft starts at. Defaults to 0. */
  start?: number;
  /** Timeline second the draft ends at. Defaults to the timeline duration. */
  end?: number;
  /** Longest edge of the draft; the aspect ratio is preserved. */
  maxWidth?: number;
  quality?: "draft" | "high";
  includeAudio?: boolean;
}

export interface PreviewPlan {
  segments: RenderSegment[];
  audioClips: AudioMixClip[];
  captions: Array<{ startTime: number; endTime: number; text: string }>;
  width: number;
  height: number;
  fps: number;
  range: PreviewRange;
  /** Rendered length in seconds. */
  duration: number;
  /** Stable hash of the rendered picture; used for caching. */
  signature: string;
  /** Hash of the whole timeline, for staleness checks that ignore the range. */
  timelineSignature: string;
}

/** Thrown by {@link buildPreviewPlan} when the range holds no footage. */
export class EmptyPreviewError extends Error {}

const clampEven = (value: number, min = 16): number => {
  const rounded = Math.round(value);
  return Math.max(min, rounded - (rounded % 2));
};

/** Shift keyframe times by `-head` and drop the ones the cut removed. */
function shiftKeyframes(
  keyframes: Record<string, Keyframe[]>,
  head: number,
  duration: number,
): Record<string, Keyframe[]> {
  const shifted: Record<string, Keyframe[]> = {};
  for (const [property, list] of Object.entries(keyframes)) {
    const moved = list.flatMap((keyframe) => {
      const time = keyframe.time - head;
      // Keep a hair of tolerance so a keyframe exactly on the edge survives.
      if (time < -1e-3 || time > duration + 1e-3) return [];
      return [{ ...keyframe, time: Math.max(0, time) }];
    });
    if (moved.length > 0) shifted[property] = moved;
  }
  return shifted;
}

/**
 * Cut a clip down to `[start, end)` on the timeline.
 *
 * Head and tail trims reuse the editor's own speed-automation helpers, so a
 * draft preview of a ramped or speed-curved clip plays at the same rate as the
 * final export rather than snapping back to 1×.
 */
export function sliceClipToRange(
  clip: Clip,
  start: number,
  end: number,
): Clip | null {
  const clipStart = clip.startTime;
  const clipEnd = clip.startTime + clip.duration;
  const from = Math.max(clipStart, start);
  const to = Math.min(clipEnd, end);
  if (to - from <= MIN_SEGMENT) return null;

  const head = from - clipStart;
  const tail = clipEnd - to;

  let sliced: Clip = clip;
  if (head > EDGE_EPSILON) {
    const { offset, ...speed } = trimClipHead(clip, head);
    sliced = {
      ...clip,
      offset,
      duration: Math.max(MIN_SEGMENT, clip.duration - head),
      ...speed,
    };
  }
  if (tail > EDGE_EPSILON) {
    const cutAt = Math.max(MIN_SEGMENT, sliced.duration - tail);
    const { head: speedHead } = sliceClipSpeed(sliced, cutAt);
    sliced = {
      ...sliced,
      duration: cutAt,
      speed: speedHead.speed,
      speedRamp: speedHead.speedRamp,
      speedCurve: speedHead.speedCurve,
    };
  }

  return {
    ...sliced,
    startTime: from,
    keyframes:
      head > EDGE_EPSILON
        ? shiftKeyframes(sliced.keyframes ?? {}, head, sliced.duration)
        : sliced.keyframes,
  };
}

/** Slice every clip on every track to the range, dropping what falls outside. */
export function sliceTracksToRange(
  tracks: Track[],
  start: number,
  end: number,
): Track[] {
  return tracks.map((track) => ({
    ...track,
    clips: track.clips
      .map((clip) => sliceClipToRange(clip, start, end))
      .filter((clip): clip is Clip => clip !== null),
  }));
}

/**
 * Build everything the exporter needs for a draft preview.
 *
 * The plan is deliberately built from the *same* helpers the real export uses
 * (`buildRenderSegments` / `buildAudioMixClips`), so a preview never disagrees
 * with the export about speed, keyframes, or audio levels.
 */
export function buildPreviewPlan(
  state: ProjectState,
  options: PreviewOptions = {},
): PreviewPlan {
  const timelineEnd = Math.max(
    0,
    state.timeline.duration ||
      state.timeline.tracks.reduce(
        (longest, track) =>
          Math.max(
            longest,
            ...track.clips.map((clip) => clip.startTime + clip.duration),
            0,
          ),
        0,
      ),
  );

  const start = Math.max(0, Math.min(options.start ?? 0, timelineEnd));
  const end = Math.max(start, Math.min(options.end ?? timelineEnd, timelineEnd));
  const range = { start, end };

  const tracks = sliceTracksToRange(state.timeline.tracks, start, end);
  const clipIds = new Set(tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
  const transitions: Transition[] = state.transitions.filter(
    (transition) =>
      clipIds.has(transition.fromClipId) && clipIds.has(transition.toClipId),
  );

  const segments = buildRenderSegments(tracks, state.mediaBin, transitions).filter(
    (segment) => segment.duration > MIN_SEGMENT,
  );
  if (segments.length === 0) {
    throw new EmptyPreviewError(
      "the selected range holds no renderable clips; check the start/end times",
    );
  }

  const includeAudio = options.includeAudio ?? true;
  const audioClips = (
    includeAudio ? buildAudioMixClips(tracks, state.mediaBin) : []
  ).map((clip) => ({
    ...clip,
    start: Math.max(0, clip.start - start),
  }));

  const captions = state.captions.flatMap((caption) => {
    if (caption.endTime <= start || caption.startTime >= end) return [];
    const startTime = Math.max(0, caption.startTime - start);
    const endTime = Math.min(end, caption.endTime) - start;
    if (endTime <= startTime) return [];
    return [{ startTime, endTime, text: caption.text }];
  });

  const quality = options.quality ?? "draft";
  const width = clampEven(
    Math.min(options.maxWidth ?? 640, state.resolution.width),
  );
  const height = clampEven(
    (width * state.resolution.height) / Math.max(1, state.resolution.width),
  );
  const fps = state.resolution.fps || 30;
  const duration = segments.reduce((total, segment) => total + segment.duration, 0);

  const signature = previewSignatureOf({
    segments,
    audioClips,
    captions,
    width,
    height,
    fps,
    quality,
  });

  return {
    segments,
    audioClips,
    captions,
    width,
    height,
    fps,
    range,
    duration,
    signature,
    timelineSignature: timelineSignatureOf(state),
  };
}

/**
 * Stable hash of anything that changes what a render would look like.
 *
 * Unlike {@link PreviewPlan.signature} this ignores the rendered range and
 * size, so a draft rendered from a sub-range can still be compared with the
 * current timeline to decide whether it has gone stale.
 */
export function timelineSignature(state: ProjectState): string {
  return timelineSignatureOf(state);
}

function timelineSignatureOf(state: ProjectState): string {
  return hashPayload({
    resolution: state.resolution,
    clips: state.timeline.tracks.map((track) => ({
      id: track.id,
      type: track.type,
      muted: track.muted ?? false,
      solo: track.solo ?? false,
      volume: track.volume,
      clips: track.clips.map((clip) => ({
        id: clip.id,
        assetId: clip.assetId,
        startTime: clip.startTime,
        duration: clip.duration,
        offset: clip.offset,
        speed: clip.speed ?? 1,
        speedRamp: clip.speedRamp,
        speedCurve: clip.speedCurve,
        effects: clip.effects,
        opacity: clip.opacity,
        volume: clip.volume,
        transform: clip.transform,
        keyframes: clip.keyframes,
      })),
    })),
    transitions: state.transitions,
    captions: state.captions,
  });
}

/**
 * FNV-1a over the JSON payload plus its length.
 *
 * The draft is cached by this key, so it must cover everything that changes a
 * pixel: segment sources, offsets, filters, audio, captions, and the size.
 */
function previewSignatureOf(payload: unknown): string {
  return hashPayload(payload);
}

function hashPayload(payload: unknown): string {
  const json = JSON.stringify(payload);
  let hash = 0x811c9dc5;
  for (let index = 0; index < json.length; index++) {
    hash ^= json.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16).padStart(8, "0")}-${json.length.toString(36)}`;
}

/**
 * Signature of the current timeline at preview settings, for staleness checks.
 *
 * Returns `null` when the timeline has nothing renderable (an empty project has
 * no preview to be stale about).
 */
export function currentPreviewSignature(
  state: ProjectState,
  options: PreviewOptions = {},
): string | null {
  try {
    return buildPreviewPlan(state, options).signature;
  } catch {
    return null;
  }
}
