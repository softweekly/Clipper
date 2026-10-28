import type { Clip, Effect, MediaAsset, Track, Transition } from "../types/project";
import type { AudioMixClip, RenderLayer, RenderSegment } from "../services/api";

/**
 * Effect shape used by the filter helpers. `type` is optional so both full
 * `Effect` objects and minimal test literals are accepted.
 */
export type EffectLike = Pick<Effect, "id" | "params"> & {
  enabled?: boolean;
  type?: Effect["type"];
};

/**
 * Collect the audio-only clips (music beds, voiceovers) that must be mixed on
 * top of the rendered video.
 *
 * Audio tracks are not part of the video segmentation, so they travel to the
 * renderer separately. Muted tracks are dropped, and if anything is soloed only
 * soloed tracks survive — matching what the mixer plays.
 */
export const buildAudioMixClips = (
  tracks: Track[],
  assets: MediaAsset[],
): AudioMixClip[] => {
  const anySolo = tracks.some(
    (track) => (track.type === "video" || track.type === "audio") && track.solo === true,
  );

  const clips: AudioMixClip[] = [];
  for (const track of tracks) {
    if (track.type !== "audio") continue;
    if (track.muted === true) continue;
    if (anySolo && track.solo !== true) continue;

    for (const clip of track.clips) {
      const asset = assets.find((candidate) => candidate.id === clip.assetId);
      // Stills and titles have no audio of their own.
      if (!asset?.path || asset.type === "image" || asset.type === "text") continue;

      clips.push({
        path: asset.path,
        start: clip.startTime,
        duration: clip.duration,
        offset: clip.offset,
        volume: Math.max(0, Math.min(1, clip.volume * (track.volume ?? 1))),
        speed: clip.speed ?? 1,
        volumeKeyframes: clip.keyframes?.volume,
      });
    }
  }

  return clips.sort((left, right) => left.start - right.start);
};

export const buildRenderSegments = (
  tracks: Track[],
  assets: MediaAsset[],
  allTransitions: Transition[],
): RenderSegment[] => {
  const videoTracks = tracks.filter((t) => t.type === "video");
  const activeVideoTracks = videoTracks.filter((t) => t.clips.length > 0);

  // Fast single-track path with transitions.
  if (activeVideoTracks.length === 1 && allTransitions.length === 0) {
    return buildSingleTrackSegments(activeVideoTracks[0], assets);
  }

  // Multi-track interval compositing.
  return buildMultiTrackSegments(videoTracks, assets, allTransitions);
};

const buildSingleTrackSegments = (track: Track, assets: MediaAsset[]): RenderSegment[] => {
  const sortedClips = [...track.clips].sort((a, b) => a.startTime - b.startTime);
  return sortedClips
    .map((clip) => {
      const asset = assets.find((a) => a.id === clip.assetId);
      if (!asset?.path) return null;
      const layerDuration = clip.duration * (clip.speed ?? 1);
      const kfs = buildClipKeyframes(clip, 0, clip.duration);
      return {
        duration: clip.duration,
        layers: [
          {
            path: asset.path,
            offset: clip.offset,
            duration: layerDuration,
            opacity: clip.opacity,
            opacityKeyframes: kfs.opacityKeyframes,
            volume: clip.volume,
            volumeKeyframes: clip.keyframes?.volume,
            audioFilter: getAudioFilter(clip.effects),
            speed: clip.speed,
            transform: clip.transform,
            transformXKeyframes: kfs.transformXKeyframes,
            transformYKeyframes: kfs.transformYKeyframes,
            transformScaleXKeyframes: kfs.transformScaleXKeyframes,
            transformScaleYKeyframes: kfs.transformScaleYKeyframes,
            transformRotationKeyframes: kfs.transformRotationKeyframes,
            effectKeyframes: kfs.effectKeyframes,
            blendMode: getBlendMode(clip.effects),
            filter: effectsToFfmpegFilter(clip.effects),
          },
        ],
      };
    })
    .filter((seg): seg is NonNullable<typeof seg> => seg !== null);
};

const getAudioFilter = (
  effects: { id: string; params: Record<string, unknown>; enabled?: boolean }[],
): string | undefined => {
  const filters: string[] = [];
  const normalize = effects.find((e) => e.id === "audio-normalize" && e.enabled !== false);
  if (normalize) {
    filters.push("loudnorm=I=-16:TP=-1.5:LRA=11");
  }
  const noiseReduction = effects.find(
    (e) => e.id === "audio-noise-reduction" && e.enabled !== false,
  );
  if (noiseReduction) {
    filters.push("afftdn=nr=80:nf=-25");
  }
  return filters.length === 0 ? undefined : filters.join(",");
};

const adjustVolumeKeyframes = (
  keyframes:
    | { time: number; value: number; interpolation: "linear" | "hold" }[]
    | undefined,
  clipOffset: number,
  layerOffset: number,
  duration: number,
):
  | { time: number; value: number; interpolation: "linear" | "hold" }[]
  | undefined => {
  return adjustKeyframes(keyframes, clipOffset, layerOffset, duration);
};

export const adjustKeyframes = (
  keyframes:
    | { time: number; value: number; interpolation: "linear" | "hold" }[]
    | undefined,
  clipOffset: number,
  layerOffset: number,
  duration: number,
):
  | { time: number; value: number; interpolation: "linear" | "hold" }[]
  | undefined => {
  if (!keyframes || keyframes.length === 0) return undefined;
  const offset = layerOffset - clipOffset;
  return keyframes
    .map((kf) => ({ ...kf, time: kf.time - offset }))
    .filter((kf) => kf.time >= -0.001 && kf.time <= duration + 0.001)
    .map((kf) => ({ ...kf, time: Math.max(0, kf.time) }));
};

export const buildClipKeyframes = (
  clip: Clip,
  layerOffsetInClipTime: number,
  layerDuration: number,
) => {
  const keyframes = clip.keyframes ?? {};
  return {
    opacityKeyframes: adjustKeyframes(keyframes.opacity, 0, layerOffsetInClipTime, layerDuration),
    transformXKeyframes: adjustKeyframes(keyframes["transform.x"], 0, layerOffsetInClipTime, layerDuration),
    transformYKeyframes: adjustKeyframes(keyframes["transform.y"], 0, layerOffsetInClipTime, layerDuration),
    transformScaleXKeyframes: adjustKeyframes(keyframes["transform.scaleX"], 0, layerOffsetInClipTime, layerDuration),
    transformScaleYKeyframes: adjustKeyframes(keyframes["transform.scaleY"], 0, layerOffsetInClipTime, layerDuration),
    transformRotationKeyframes: adjustKeyframes(keyframes["transform.rotation"], 0, layerOffsetInClipTime, layerDuration),
    effectKeyframes: Object.fromEntries(
      Object.entries(keyframes)
        .filter(([k]) => k.startsWith("effects."))
        .map(([k, v]) => [
          k.replace("effects.", ""),
          adjustKeyframes(v, 0, layerOffsetInClipTime, layerDuration),
        ]),
    ) as Record<string, { time: number; value: number; interpolation: "linear" | "hold" }[]>,
  };
};

const buildMultiTrackSegments = (
  videoTracks: Track[],
  assets: MediaAsset[],
  allTransitions: Transition[],
): RenderSegment[] => {
  const allClips = videoTracks.flatMap((track) =>
    track.clips.map((clip) => ({ ...clip, trackId: track.id })),
  );
  if (allClips.length === 0) return [];

  // Collect all time boundaries including transition cut points.
  const boundaries = new Set<number>();
  for (const clip of allClips) {
    boundaries.add(clip.startTime);
    boundaries.add(clip.startTime + clip.duration);
  }
  for (const t of allTransitions) {
    const fromClip = allClips.find((c) => c.id === t.fromClipId);
    const toClip = allClips.find((c) => c.id === t.toClipId);
    if (!fromClip || !toClip) continue;
    const half = Math.min(t.duration / 2, fromClip.duration, toClip.duration);
    if (half <= 0.05) continue;
    const cut = fromClip.startTime + fromClip.duration;
    boundaries.add(Math.max(0, cut - half));
    boundaries.add(cut + half);
  }
  const sorted = Array.from(boundaries).sort((a, b) => a - b);

  const segments: RenderSegment[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i];
    const end = sorted[i + 1];
    const intervalDuration = end - start;
    if (intervalDuration < 0.001) continue;

    const layers: RenderLayer[] = [];
    for (const track of videoTracks) {
      const clipAtStart = track.clips.find(
        (c) => start >= c.startTime && start < c.startTime + c.duration,
      );

      if (clipAtStart) {
        const asset = assets.find((a) => a.id === clipAtStart.assetId);
        if (!asset?.path) continue;

        const clipEnd = clipAtStart.startTime + clipAtStart.duration;
        const nextOnTrack = track.clips.find(
          (c) => Math.abs(c.startTime - clipEnd) < 0.02,
        );
        const activeTransition = nextOnTrack
          ? allTransitions.find(
              (t) => t.trackId === track.id && t.fromClipId === clipAtStart.id && t.toClipId === nextOnTrack?.id,
            )
          : undefined;

        if (activeTransition && nextOnTrack && start + intervalDuration > clipEnd - activeTransition.duration / 2) {
          const half = Math.min(
            activeTransition.duration / 2,
            clipAtStart.duration,
            nextOnTrack.duration,
          );
          if (half > 0.05) {
            const nextAsset = nextOnTrack && assets.find((a) => a.id === nextOnTrack.assetId);
            if (nextAsset?.path) {
              const layerOffsetInClipTime = clipAtStart.duration - half;
              const layerDuration = intervalDuration * (clipAtStart.speed ?? 1);
              const kfs = buildClipKeyframes(clipAtStart, layerOffsetInClipTime, intervalDuration);
              layers.push({
                path: asset.path,
                offset: clipAtStart.offset + layerOffsetInClipTime * (clipAtStart.speed ?? 1),
                duration: layerDuration,
                opacity: clipAtStart.opacity,
                opacityKeyframes: kfs.opacityKeyframes,
                volume: clipAtStart.volume,
                volumeKeyframes: adjustVolumeKeyframes(
                  clipAtStart.keyframes?.volume,
                  0,
                  start - clipAtStart.startTime,
                  intervalDuration,
                ),
                audioFilter: getAudioFilter(clipAtStart.effects),
                speed: clipAtStart.speed,
                transform: clipAtStart.transform,
                transformXKeyframes: kfs.transformXKeyframes,
                transformYKeyframes: kfs.transformYKeyframes,
                transformScaleXKeyframes: kfs.transformScaleXKeyframes,
                transformScaleYKeyframes: kfs.transformScaleYKeyframes,
                transformRotationKeyframes: kfs.transformRotationKeyframes,
                effectKeyframes: kfs.effectKeyframes,
                blendMode: getBlendMode(clipAtStart.effects),
                filter: effectsToFfmpegFilter(clipAtStart.effects),
                transition: {
                  toPath: nextAsset.path,
                  toOffset: nextOnTrack.offset,
                  type: activeTransition.type,
                  duration: activeTransition.duration,
                },
              });
              continue;
            }
          }
        }

        const layerOffsetInClipTime = start - clipAtStart.startTime;
        const layerDuration = intervalDuration * (clipAtStart.speed ?? 1);
        const kfs = buildClipKeyframes(clipAtStart, layerOffsetInClipTime, intervalDuration);
        layers.push({
          path: asset.path,
          offset: clipAtStart.offset + layerOffsetInClipTime * (clipAtStart.speed ?? 1),
          duration: layerDuration,
          opacity: clipAtStart.opacity,
          opacityKeyframes: kfs.opacityKeyframes,
          volume: clipAtStart.volume,
          volumeKeyframes: adjustVolumeKeyframes(
            clipAtStart.keyframes?.volume,
            0,
            layerOffsetInClipTime,
            intervalDuration,
          ),
          audioFilter: getAudioFilter(clipAtStart.effects),
          speed: clipAtStart.speed,
          transform: clipAtStart.transform,
          transformXKeyframes: kfs.transformXKeyframes,
          transformYKeyframes: kfs.transformYKeyframes,
          transformScaleXKeyframes: kfs.transformScaleXKeyframes,
          transformScaleYKeyframes: kfs.transformScaleYKeyframes,
          transformRotationKeyframes: kfs.transformRotationKeyframes,
          effectKeyframes: kfs.effectKeyframes,
          blendMode: getBlendMode(clipAtStart.effects),
          filter: effectsToFfmpegFilter(clipAtStart.effects),
        });
      }
    }

    if (layers.length > 0) {
      segments.push({ duration: intervalDuration, layers });
    }
  }

  return mergeIdenticalSegments(segments);
};

export const mergeIdenticalSegments = (segments: RenderSegment[]): RenderSegment[] => {
  if (segments.length === 0) return [];
  const merged: RenderSegment[] = [segments[0]];
  for (let i = 1; i < segments.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = segments[i];
    if (layerSetsEqual(prev.layers, curr.layers)) {
      prev.duration += curr.duration;
    } else {
      merged.push(curr);
    }
  }
  return merged;
};

export const layerSetsEqual = (a?: RenderLayer[], b?: RenderLayer[]): boolean => {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].path !== b[i].path) return false;
    if (Math.abs(a[i].offset - b[i].offset) > 0.001) return false;
    if (Math.abs((a[i].opacity ?? 1) - (b[i].opacity ?? 1)) > 0.01) return false;
    if (Math.abs((a[i].volume ?? 1) - (b[i].volume ?? 1)) > 0.01) return false;
    if (JSON.stringify(a[i].volumeKeyframes ?? []) !== JSON.stringify(b[i].volumeKeyframes ?? [])) return false;
    if (JSON.stringify(a[i].opacityKeyframes ?? []) !== JSON.stringify(b[i].opacityKeyframes ?? [])) return false;
    if (JSON.stringify(a[i].transformXKeyframes ?? []) !== JSON.stringify(b[i].transformXKeyframes ?? [])) return false;
    if (JSON.stringify(a[i].transformYKeyframes ?? []) !== JSON.stringify(b[i].transformYKeyframes ?? [])) return false;
    if (JSON.stringify(a[i].transformScaleXKeyframes ?? []) !== JSON.stringify(b[i].transformScaleXKeyframes ?? [])) return false;
    if (JSON.stringify(a[i].transformScaleYKeyframes ?? []) !== JSON.stringify(b[i].transformScaleYKeyframes ?? [])) return false;
    if (JSON.stringify(a[i].transformRotationKeyframes ?? []) !== JSON.stringify(b[i].transformRotationKeyframes ?? [])) return false;
    if (JSON.stringify(a[i].effectKeyframes ?? {}) !== JSON.stringify(b[i].effectKeyframes ?? {})) return false;
    if (Math.abs((a[i].speed ?? 1) - (b[i].speed ?? 1)) > 0.001) return false;
    if ((a[i].blendMode ?? "normal") !== (b[i].blendMode ?? "normal")) return false;
    if (a[i].filter !== b[i].filter) return false;
  }
  return true;
};

export const getBlendMode = (effects: EffectLike[]): string => {
  const blend = effects.find((e) => e.id === "blend-mode" && e.enabled !== false);
  return (blend?.params.value as string) || "normal";
};

export const effectsToFfmpegFilter = (effects: EffectLike[]): string | undefined => {
  const parts: string[] = [];
  for (const effect of effects) {
    if (effect.enabled === false) continue;
    const value = effect.params.value as number | string;
    switch (effect.id) {
      case "blur":
        parts.push(`boxblur=${value}:${value}`);
        break;
      case "brightness":
        parts.push(`eq=brightness=${((value as number) - 100) / 100}`);
        break;
      case "contrast":
        parts.push(`eq=contrast=${(value as number) / 100}`);
        break;
      case "saturate":
        parts.push(`eq=saturation=${(value as number) / 100}`);
        break;
      case "hue-rotate":
        parts.push(`hue=h=${(value as number) * 3.14159 / 180}`);
        break;
      case "grayscale":
        if ((value as number) > 0) parts.push(`colorchannelmixer=.3:.4:.3:0:.3:.4:.3:0:.3:.4:.3`);
        break;
      case "sepia":
        if ((value as number) > 0) parts.push(`colorchannelmixer=.39:.769:.189:0:.349:.686:.168:0:.272:.534:.131`);
        break;
      case "invert":
        if ((value as number) > 0) parts.push(`negate`);
        break;
      case "lut": {
        const path = (value as string).replace(/'/g, "'\\''");
        if (path) parts.push(`lut3d=file='${path}'`);
        break;
      }
      case "chroma-key": {
        const params = effect.params as Record<string, unknown>;
        const color = (params.color as string) || "#00ff00";
        const similarity = Number(params.similarity ?? 0.15);
        const blend = Number(params.blend ?? 0.1);
        const hex = color.replace("#", "0x");
        parts.push(
          `chromakey=color=${hex}:similarity=${similarity.toFixed(2)}:blend=${blend.toFixed(2)}`,
        );
        break;
      }
    }
  }
  return parts.length > 0 ? parts.join(",") : undefined;
};

