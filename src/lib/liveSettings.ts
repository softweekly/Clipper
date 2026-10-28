/**
 * Persisted settings for live background removal.
 *
 * Kept in localStorage so the controls survive a restart — changing the matte to
 * your liking every session would be tedious.
 */

export type LiveBackdrop = "green" | "blur";

export interface LiveMattePreferences {
  /** 0..100, how much of the previous matte to keep. */
  smoothing: number;
  /** 0..100, low-light boost applied before segmentation. */
  lowLight: number;
  /** Green (keyable) or a baked blurred background. */
  backdrop: LiveBackdrop;
  /** Blur radius in canvas pixels when `backdrop` is `blur`. */
  blurStrength: number;
}

export const DEFAULT_LIVE_PREFERENCES: LiveMattePreferences = {
  smoothing: 35,
  lowLight: 0,
  backdrop: "green",
  blurStrength: 14,
};

const STORAGE_KEY = "clipper-live-matte";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Use the stored number when it is usable, otherwise the default. */
function numberOrDefault(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Normalise anything (including stored JSON from older builds) into valid settings. */
export function normalizePreferences(input: unknown): LiveMattePreferences {
  const source = (input ?? {}) as Partial<LiveMattePreferences>;
  const backdrop: LiveBackdrop = source.backdrop === "blur" ? "blur" : "green";

  return {
    smoothing: clamp(
      numberOrDefault(source.smoothing, DEFAULT_LIVE_PREFERENCES.smoothing),
      0,
      95,
    ),
    lowLight: clamp(numberOrDefault(source.lowLight, DEFAULT_LIVE_PREFERENCES.lowLight), 0, 100),
    backdrop,
    blurStrength: clamp(
      numberOrDefault(source.blurStrength, DEFAULT_LIVE_PREFERENCES.blurStrength),
      0,
      40,
    ),
  };
}

export function loadLivePreferences(): LiveMattePreferences {
  if (typeof localStorage === "undefined") return { ...DEFAULT_LIVE_PREFERENCES };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LIVE_PREFERENCES };
    return normalizePreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_LIVE_PREFERENCES };
  }
}

export function saveLivePreferences(preferences: LiveMattePreferences): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizePreferences(preferences)));
  } catch {
    // Storage may be unavailable; the controls still work for this session.
  }
}

/**
 * Whether the recorded clip needs the Chroma Key effect on import.
 *
 * The green backdrop is composited on purpose so the key can remove it (and so
 * the user can fine-tune edges later). A blurred backdrop is baked in, so the
 * clip is already finished.
 */
export function needsChromaKey(backdrop: LiveBackdrop): boolean {
  return backdrop === "green";
}
