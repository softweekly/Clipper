/**
 * Emotional pacing: an intensity arc the Director plans against, and the curve
 * the timeline actually has.
 *
 * Intensity is *measured*, not guessed: it comes from cut density, shot length
 * and transition density, so the same cut always scores the same and no model
 * call is needed to draw it.
 */

/** One sample of the intensity curve. `t` is timeline seconds, `v` is 0..1. */
export interface PacingPoint {
  t: number;
  v: number;
}

/** One planned scene in the arc. */
export interface PacingScene {
  index: number;
  intent: string;
  /** 0..1, how intense this scene should feel. */
  targetIntensity: number;
  targetDurationSec: number;
}

/** The plan the Director writes before assembling. */
export interface PacingPlan {
  /** Human-readable arc, e.g. "calm → build → peak → resolve". */
  arc: string;
  curve: PacingPoint[];
  scenes: PacingScene[];
  /** Model that produced it, for provenance. */
  model?: string;
}
