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
  captions: Caption[];
  transitions: Transition[];
  masterVolume: number; // 0.0 - 1.0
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
}

export interface Keyframe {
  time: number; // Relative to clip start (seconds)
  value: number;
  interpolation: "linear" | "hold";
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
