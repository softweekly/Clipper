import { convertFileSrc } from "@tauri-apps/api/core";
import type { Dimensions } from "../lib/reframe";
import { centroidToPan, maskCentroid, reframeGeometry } from "../lib/reframe";
import { pickPersonConfidence } from "../lib/liveMatte";
import { sourceTimeAt } from "../lib/renderSegments";
import { api } from "./api";
import { createImageSegmenter } from "./liveSegmentation";
import {
  beginHistoryTransaction,
  endHistoryTransaction,
  useProjectStore,
} from "../store/projectStore";

export interface ReframeResult {
  /** Clips whose transform was updated. */
  applied: number;
  resolution: Dimensions;
}

/**
 * Change the project resolution and scale every video clip so it fills the new
 * frame (center crop).
 *
 * Subject-tracked panning is a separate step that adds `transform.x/y`
 * keyframes — this call guarantees the frame is filled even without tracking.
 */
export function applyReframe(target: Dimensions): ReframeResult {
  const store = useProjectStore.getState();
  beginHistoryTransaction("reframe");
  try {
    store.setProjectSettings({ width: target.width, height: target.height });

    let applied = 0;
    for (const track of store.timeline.tracks) {
      if (track.type !== "video") continue;
      for (const clip of track.clips) {
        const asset = store.mediaBin.find(
          (candidate) => candidate.id === clip.assetId,
        );
        const source = asset?.resolution;
        if (!source?.width || !source.height) continue;
        const geometry = reframeGeometry(source, target);
        if (!geometry) continue;
        store.updateClipTransform(clip.id, {
          scaleX: geometry.scale,
          scaleY: geometry.scale,
          x: 0,
          y: 0,
        });
        applied += 1;
      }
    }

    return { applied, resolution: target };
  } finally {
    endHistoryTransaction();
  }
}

function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Could not seek the source video."));
    };
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("error", onError);
    video.currentTime = Math.max(0, Math.min(video.duration - 0.01, time));
  });
}

/**
 * Track the foreground subject through a clip and write `transform.x/y`
 * keyframes that keep it centered inside the current reframe.
 *
 * Samples the source with MediaPipe's selfie segmenter; if the model or GPU is
 * unavailable the caller still has the center reframe from `applyReframe`.
 * Returns the number of keyframes written.
 */
export async function trackSubject(
  clipId: string,
  sampleCount = 24,
): Promise<number> {
  const store = useProjectStore.getState();
  const clip = store.timeline.tracks
    .flatMap((track) => track.clips)
    .find((candidate) => candidate.id === clipId);
  if (!clip) throw new Error("clip not found");

  const asset = store.mediaBin.find(
    (candidate) => candidate.id === clip.assetId,
  );
  if (!asset?.path || !asset.resolution?.width) {
    throw new Error("the clip's source has no resolution");
  }

  const target = {
    width: store.resolution.width,
    height: store.resolution.height,
  };
  const geometry = reframeGeometry(asset.resolution, target);
  if (!geometry) throw new Error("cannot compute reframe geometry");

  const modelBase64 = await api.ensureLiveSegmenterModel();
  const modelBytes = Uint8Array.from(atob(modelBase64), (char) =>
    char.charCodeAt(0),
  );
  const segmenter = await createImageSegmenter(modelBytes);

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.src = convertFileSrc(asset.path);
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("could not load the source video"));
  });

  const samples = Math.max(2, sampleCount);
  let written = 0;
  beginHistoryTransaction(`reframe-track:${clipId}`);
  try {
    for (let index = 0; index < samples; index++) {
      const localTime = (index / (samples - 1)) * clip.duration;
      const sourceTime = clip.offset + sourceTimeAt(clip, localTime);
      await seekVideo(video, sourceTime);

      const result = segmenter.segmentForVideo(video, performance.now());
      const masks = result.confidenceMasks;
      if (!masks || masks.length === 0) continue;

      const confidence = pickPersonConfidence(
        masks.map((mask) => mask.getAsFloat32Array()),
      );
      if (!confidence) {
        for (const mask of masks) mask.close();
        continue;
      }

      const centroid = maskCentroid(
        confidence,
        masks[0].width,
        masks[0].height,
      );
      if (centroid) {
        const panX = centroidToPan(
          centroid.x,
          geometry.contentWidth,
          geometry.maxPanX,
        );
        const panY = centroidToPan(
          centroid.y,
          geometry.contentHeight,
          geometry.maxPanY,
        );
        store.setClipKeyframe(clipId, "transform.x", {
          time: localTime,
          value: panX,
          interpolation: "linear",
        });
        if (geometry.maxPanY > 0) {
          store.setClipKeyframe(clipId, "transform.y", {
            time: localTime,
            value: panY,
            interpolation: "linear",
          });
        }
        written += 1;
      }

      for (const mask of masks) mask.close();
    }
  } finally {
    endHistoryTransaction();
    segmenter.close();
    video.src = "";
  }

  return written;
}
