import type { Clip, Keyframe, MediaAsset, Track } from "../types/project";
import { pickOverlayTrackId } from "../lib/timelinePlacement";
import type { TemplateLayer, TemplateSpec } from "../lib/templatesCatalog";

export interface LibraryActionsContext {
  timelineTracks: Track[];
  playheadPosition: number;
  addAsset: (asset: MediaAsset) => void;
  addClipToTrack: (trackId: string, clip: Omit<Clip, "id">) => void;
}

export interface ApplyTemplateResult {
  added: number;
  trackId: string;
  startTime: number;
}

/** Entrance animation expressed as keyframes (seconds relative to the clip). */
export function buildEntranceKeyframes(layer: TemplateLayer): Record<string, Keyframe[]> {
  const keyframes: Record<string, Keyframe[]> = {};
  // Entrance ramps must finish before a very short clip ends.
  const ramp = Math.min(0.4, layer.duration);
  const fadeIn = (): Keyframe[] => [
    { time: 0, value: 0, interpolation: "linear" },
    { time: ramp, value: 1, interpolation: "linear" },
  ];

  switch (layer.animation) {
    case "fade":
      keyframes.opacity = fadeIn();
      break;
    case "slide-up":
      keyframes.opacity = fadeIn();
      keyframes["transform.y"] = [
        { time: 0, value: 40, interpolation: "linear" },
        { time: ramp, value: 0, interpolation: "linear" },
      ];
      break;
    case "zoom":
      keyframes.opacity = fadeIn();
      keyframes["transform.scaleX"] = [
        { time: 0, value: 0.8, interpolation: "linear" },
        { time: ramp, value: 1, interpolation: "linear" },
      ];
      keyframes["transform.scaleY"] = keyframes["transform.scaleX"];
      break;
    case "none":
    default:
      break;
  }
  return keyframes;
}

/**
 * Materialise a template as text clips on the overlay track.
 *
 * `texts` maps layer ids to the text the user entered; missing entries fall back
 * to the template default.
 */
export function applyTemplate(
  context: LibraryActionsContext,
  template: TemplateSpec,
  texts: Record<string, string> = {},
  startTime?: number,
): ApplyTemplateResult | { error: string } {
  const trackId = pickOverlayTrackId(context.timelineTracks);
  if (!trackId) {
    return { error: "Add a video track before applying a template." };
  }

  const baseStart = startTime ?? context.playheadPosition;
  let added = 0;

  for (const layer of template.layers) {
    const text = (texts[layer.id] ?? layer.defaultText).trim();
    if (!text) continue;
    added += 1;

    const assetId = `template-${template.id}-${layer.id}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 7)}`;

    context.addAsset({
      id: assetId,
      path: "",
      name: text,
      duration: layer.duration,
      type: "text",
      resolution: { width: 1920, height: 1080 },
    });

    context.addClipToTrack(trackId, {
      assetId,
      startTime: baseStart + layer.start,
      duration: layer.duration,
      offset: 0,
      layer: 1,
      effects: [
        {
          id: "text-overlay",
          type: "transform",
          params: { text, style: layer.style },
          enabled: true,
        },
      ],
      opacity: 1,
      volume: 0,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: buildEntranceKeyframes(layer),
      speed: 1,
    });
  }

  return {
    added,
    trackId,
    startTime: baseStart,
  };
}
