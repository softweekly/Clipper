import type { PacingPoint } from "./pacing";

/**
 * Rich results a tool can attach for the chat to render.
 *
 * Artifacts live alongside the plain JSON result (`{ ok, result }`) so external
 * MCP clients ignore them while the in-app Director can show a playable preview,
 * a captured frame, or a plan diagram instead of a wall of text.
 */
export type ChatArtifact =
  | ImageArtifact
  | VideoArtifact
  | TableArtifact
  | SvgArtifact
  | TimelineMapArtifact
  | ReviewArtifact;

export interface ImageArtifact {
  kind: "image";
  /** Absolute path to a local image (served through the Tauri media protocol). */
  path: string;
  caption?: string;
  width?: number;
  height?: number;
}

export interface VideoArtifact {
  kind: "video";
  path: string;
  caption?: string;
  durationSec?: number;
  /**
   * Timeline second the clip starts at, so chat playback can map back to the
   * timeline when the draft covers a range rather than the whole project.
   */
  startSec?: number;
  /** Preview signature at render time, for the "stale" badge. */
  signature?: string;
}

export interface TableArtifact {
  kind: "table";
  caption?: string;
  columns: string[];
  rows: string[][];
}

export interface SvgArtifact {
  kind: "svg";
  /** Inline SVG markup authored by the app (never model-generated). */
  markup: string;
  caption?: string;
}

export interface TimelineMapBlock {
  id: string;
  /** Track id the block belongs to. */
  track: string;
  /** `video` | `audio` | `overlay` | `caption`. */
  kind: string;
  label: string;
  start: number;
  duration: number;
}

export interface TimelineMapArtifact {
  kind: "timeline-map";
  blocks: TimelineMapBlock[];
  durationSec: number;
  caption?: string;
  /** Measured intensity of the cut, 0..1 over time. */
  intensity?: PacingPoint[];
  /** Intensity the Director planned, when a pacing plan exists. */
  plannedIntensity?: PacingPoint[];
}

/** One executable fix a review suggests. */
export interface ReviewSuggestion {
  tool: string;
  args: Record<string, unknown>;
  notes?: string;
}

/** One defect a review found. */
export interface ReviewFinding {
  id: string;
  /** `story` | `picture` | `audio` | `captions` | `consistency`. */
  area: string;
  /** `high` | `medium` | `low`. */
  severity: string;
  evidence: string;
  /** Timeline range the finding points at, when it points at one. */
  at?: { start: number; end: number };
  clipIds: string[];
  suggestedToolCalls: ReviewSuggestion[];
}

/** A self-review of the cut, with one-click fixes. */
export interface ReviewArtifact {
  kind: "review";
  /** Readiness score, 0-100. */
  score?: number;
  summary?: string;
  findings: ReviewFinding[];
}
