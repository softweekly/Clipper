import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";
import type { ImageSegmenterResult } from "@mediapipe/tasks-vision";
import { maskImageData, pickPersonConfidence, VIRTUAL_GREEN } from "../lib/liveMatte";

/**
 * Live background removal.
 *
 * Runs MediaPipe's selfie segmenter on camera frames inside the webview and
 * composites the person over a green backdrop on a canvas. The canvas is both
 * the on-screen preview and the recording source (`captureStream`), so what you
 * see really is what gets recorded — the same "virtual green screen" trick the
 * OBS background-removal plugin uses.
 *
 * The vendored runtime lives in `public/mediapipe/` (see
 * `scripts/vendor-mediapipe.mjs`); the model is downloaded once by the Rust side.
 */

/** Where the vendored MediaPipe runtime is served from. */
export const MEDIAPIPE_ASSET_PATH = "/mediapipe";

export interface LiveMatteOptions {
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  /** TFLite model bytes (downloaded by the backend). */
  model: Uint8Array;
  /** Backdrop colour behind the person; `null` keeps transparency. */
  backdrop?: string | null;
  fps?: number;
  /** Called about once a second with the measured frame rate. */
  onStats?: (stats: { fps: number; width: number; height: number }) => void;
  /** Edge softening applied to the mask, in pixels. */
  edgeBlur?: number;
}

export interface LiveMatteSession {
  /** Stream of the composited canvas — feed this to MediaRecorder. */
  stream: MediaStream;
  stop: () => void;
  /** Measured frame rate of the last second. */
  fps: () => number;
}

let wasmFilesetPromise: Promise<Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>> | null =
  null;

function loadWasmFileset() {
  if (!wasmFilesetPromise) {
    wasmFilesetPromise = FilesetResolver.forVisionTasks(MEDIAPIPE_ASSET_PATH).catch((error) => {
      // Allow a later retry (e.g. after the vendored runtime is rebuilt).
      wasmFilesetPromise = null;
      throw error;
    });
  }
  return wasmFilesetPromise;
}

async function createSegmenter(model: Uint8Array): Promise<ImageSegmenter> {
  const vision = await loadWasmFileset();
  const options = {
    runningMode: "VIDEO" as const,
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  };

  // GPU first (real-time on WebView2/Chromium), then plain WASM.
  try {
    return await ImageSegmenter.createFromOptions(vision, {
      ...options,
      baseOptions: { modelAssetBuffer: model, delegate: "GPU" },
    });
  } catch (gpuError) {
    console.warn("GPU segmentation delegate unavailable, falling back to CPU", gpuError);
    return await ImageSegmenter.createFromOptions(vision, {
      ...options,
      baseOptions: { modelAssetBuffer: model, delegate: "CPU" },
    });
  }
}

/**
 * Start the matte loop.
 *
 * Rejects when the runtime or model cannot start (missing SIMD, corrupt model,
 * no camera); callers should fall back to the post-record segmentation path.
 */
export async function startLiveMatte(options: LiveMatteOptions): Promise<LiveMatteSession> {
  const { video, canvas } = options;
  const backdrop = options.backdrop === undefined ? VIRTUAL_GREEN : options.backdrop;
  const targetFps = options.fps ?? 30;
  const edgeBlur = options.edgeBlur ?? 2;

  const segmenter = await createSegmenter(options.model);

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    segmenter.close();
    throw new Error("the canvas 2D context is unavailable");
  }

  const maskCanvas = document.createElement("canvas");
  const maskCtx = maskCanvas.getContext("2d");
  if (!maskCtx) {
    segmenter.close();
    throw new Error("the mask canvas 2D context is unavailable");
  }

  let running = true;
  let inFlight = false;
  let lastTimestamp = 0;
  let framesThisSecond = 0;
  let measuredFps = 0;
  let lastFpsAt = performance.now();
  let rafId: number | null = null;

  const composite = (result: ImageSegmenterResult) => {
    const masks = result.confidenceMasks ?? [];
    const confidence = pickPersonConfidence(masks.map((mask) => mask.getAsFloat32Array()));
    if (!confidence) return;

    const maskWidth = masks[0].width;
    const maskHeight = masks[0].height;
    maskCanvas.width = maskWidth;
    maskCanvas.height = maskHeight;

    const pixels = maskImageData({ confidence, width: maskWidth, height: maskHeight });
    // `createImageData` avoids the typed-array generic mismatch of `new ImageData`.
    const imageData = maskCtx.createImageData(maskWidth, maskHeight);
    imageData.data.set(pixels);
    maskCtx.putImageData(imageData, 0, 0);

    const width = canvas.width;
    const height = canvas.height;

    ctx.save();
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(video, 0, 0, width, height);

    // Cut everything that is not the person out of the frame.
    ctx.globalCompositeOperation = "destination-in";
    ctx.imageSmoothingEnabled = true;
    if (edgeBlur > 0) ctx.filter = `blur(${edgeBlur}px)`;
    ctx.drawImage(maskCanvas, 0, 0, width, height);
    ctx.filter = "none";

    if (backdrop) {
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = backdrop;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();
  };

  const tick = () => {
    if (!running) return;
    rafId = requestAnimationFrame(tick);

    if (inFlight || video.readyState < 2 || video.videoWidth === 0) return;

    // Keep the canvas matched to the camera.
    if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }

    const timestamp = Math.max(performance.now(), lastTimestamp + 1);
    lastTimestamp = timestamp;
    inFlight = true;

    try {
      segmenter.segmentForVideo(video, timestamp, (result) => {
        try {
          composite(result);
        } finally {
          for (const mask of result.confidenceMasks ?? []) mask.close();
          inFlight = false;
        }

        framesThisSecond += 1;
        const now = performance.now();
        if (now - lastFpsAt >= 1000) {
          measuredFps = (framesThisSecond * 1000) / (now - lastFpsAt);
          framesThisSecond = 0;
          lastFpsAt = now;
          options.onStats?.({ fps: measuredFps, width: canvas.width, height: canvas.height });
        }
      });
    } catch (error) {
      inFlight = false;
      console.error("Live segmentation frame failed", error);
    }
  };

  const stream = canvas.captureStream(targetFps);
  tick();

  return {
    stream,
    fps: () => measuredFps,
    stop: () => {
      running = false;
      if (rafId !== null) cancelAnimationFrame(rafId);
      for (const track of stream.getTracks()) track.stop();
      try {
        segmenter.close();
      } catch (error) {
        console.warn("Failed to close the segmenter", error);
      }
    },
  };
}

/** Decode the base64 model returned by the backend into bytes. */
export function decodeModel(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
