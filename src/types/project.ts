import type { PacingPlan } from "./pacing";

export interface ProjectState {
  id: string;
  name: string;
  resolution: {
    width: number;
    height: number;
    fps: number;
  };
  timeline: Timeline;
  mediaBin: MediaAsset[];
  referenceBank: ReferenceAsset[];
  captions: Caption[];
  transitions: Transition[];
  masterVolume: number; // 0.0 - 1.0
  /**
   * Emotional arc the Director planned for this cut, when one was requested.
   * Optional: projects saved before pacing existed simply do not have it.
   */
  pacingPlan?: PacingPlan | null;
}

export interface ReferenceAsset {
  id: string;
  name?: string | null;
  path?: string | null;
  kind: "style" | "image" | "video";
  description: string;
  /**
   * Duration in seconds for file-backed references, so consumers can sample a
   * representative frame instead of always frame zero. Absent for style notes
   * and for indexes written before this field existed.
   */
  duration?: number | null;
}

export interface Timeline {
  tracks: Track[];
  duration: number; // Total duration in seconds
}

export interface Track {
  id: string;
  type: "video" | "audio" | "caption";
  clips: Clip[];
  locked?: boolean;
  visible?: boolean;
  muted?: boolean;
  solo?: boolean;
  volume: number; // 0.0 - 1.0
}

export type SpeedCurve = "linear" | "ease" | "ease-in" | "ease-out";

export interface SpeedRamp {
  /** Playback rate at the clip's start. */
  start: number;
  /** Playback rate at the clip's end. */
  end: number;
  /** Shape of the ramp between start and end. Defaults to linear. */
  curve?: SpeedCurve;
}

/**
 * One control point on a freeform speed curve.
 *
 * `time` is clip-relative *output* time (the same axis the timeline shows), so
 * a point at `2.0` means "two seconds into the clip as the viewer sees it".
 */
export interface SpeedPoint {
  time: number;
  /** Playback rate at this point (0.125×–8×). */
  speed: number;
  /** Shape of the segment to the right of this point. */
  interpolation: KeyframeInterpolation;
  /** Control points `[x1, y1, x2, y2]` when `interpolation` is `bezier`. */
  bezier?: [number, number, number, number];
}

/**
 * Freeform playback-rate automation. Overrides `speedRamp` and `speed`.
 *
 * The curve must own a point at `0`, and is clamped to the clip's duration.
 */
export interface FreeformSpeedCurve {
  points: SpeedPoint[];
}

export interface Clip {
  id: string;
  assetId: string;
  startTime: number; // Position on timeline (seconds)
  duration: number; // Duration on timeline (seconds)
  offset: number; // Start point within the source asset (seconds)
  layer: number;
  effects: Effect[];
  opacity: number; // 0.0 - 1.0
  volume: number; // 0.0 - 1.0
  transform: Transform;
  keyframes: Record<string, Keyframe[]>; // e.g. volume automation
  groupId?: string; // Optional group for moving clips together
  speed?: number; // Playback rate, 1.0 = normal, >0
  /** Linear playback-rate ramp; overrides `speed` when present. */
  speedRamp?: SpeedRamp;
  /** Freeform playback-rate curve; overrides both `speed` and `speedRamp`. */
  speedCurve?: FreeformSpeedCurve;
  /**
   * When set, the clip's original audio is muted and a cloned-voice audio clip
   * (on the `voice-replacements` track) plays in its place. Both clips share a
   * group id so they move together.
   */
  voiceReplacement?: {
    assetId: string;
    voiceId: string;
    voiceName: string;
    audioClipId: string;
    originalVolume: number;
    originalGroupId?: string;
  };
}

export type KeyframeInterpolation =
  | "linear"
  | "hold"
  | "ease"
  | "ease-in"
  | "ease-out"
  | "bezier";

export interface Keyframe {
  time: number; // Relative to clip start (seconds)
  value: number;
  interpolation: KeyframeInterpolation;
  /** Control points `[x1, y1, x2, y2]` for `bezier` interpolation. */
  bezier?: [number, number, number, number];
}

export interface Transform {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number; // degrees
}

export interface Transition {
  id: string;
  trackId: string;
  fromClipId: string;
  toClipId: string;
  type:
    | "dissolve"
    | "fade_to_black"
    | "fade_from_black"
    | "wipe_right"
    | "wipe_left"
    | "wipe_up"
    | "wipe_down"
    | "slide_left"
    | "slide_right"
    | "slide_up"
    | "slide_down"
    | "zoom_in"
    | "zoom_out"
    | "blur"
    | "pixelate"
    | "circle_open"
    | "circle_close"
    | "diag_tl"
    | "diag_tr"
    | "diag_bl"
    | "diag_br";
  duration: number;
}

export interface Effect {
  id: string;
  type: "color" | "transform" | "ai_segmentation" | "audio_filter" | "lut";
  params: Record<string, unknown>;
  enabled: boolean;
}

export interface MediaAsset {
  id: string;
  path: string;
  name: string;
  duration: number;
  type: "video" | "audio" | "image" | "text";
  resolution?: { width: number; height: number };
  transcript?: TranscriptionSegment[];
  /** Low-resolution edit proxy for high-resolution sources. */
  proxyPath?: string;
  /** Audio-only proxy (AAC) so mixing does not re-decode the full video. */
  audioProxyPath?: string;
  /** True when the source is variable frame rate (phone footage). */
  isVfr?: boolean;
  /** Detected scene ranges inside the source, useful for one-shot edits. */
  scenes?: SceneRange[];
}

/** A detected scene or shot inside a source asset. */
export interface SceneRange {
  /** Start time in the source, in seconds. */
  start: number;
  /** End time in the source, in seconds. */
  end: number;
  /** Optional human-readable label. */
  label?: string;
  /** Editorial role the Director assigned (A-roll, B-roll, etc.). */
  type?: "a_roll" | "b_roll" | "cutaway" | "title" | "music" | "unknown";
}

export interface Caption {
  id: string;
  startTime: number;
  endTime: number;
  text: string;
  style: Record<string, unknown>;
}

export interface TranscriptionSegment {
  start: number;
  end: number;
  text: string;
}
