import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";
import type { ImageSegmenterResult } from "@mediapipe/tasks-vision";
import {
  DEFAULT_EDGE_BLUR,
  DEFAULT_SMOOTHING,
  alphaFromConfidence,
  alphaToImageData,
  blendAlpha,
  blurAlpha,
  lowLightFilter,
  pickPersonConfidence,
  VIRTUAL_GREEN,
} from "../lib/liveMatte";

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
  /**
   * When greater than zero, a blurred copy of the camera feed is used behind
   * the person instead of `backdrop` (a "studio look" that needs no keying).
   */
  blurBackdrop?: number;
  fps?: number;
  /** Called about once a second with the measured frame rate. */
  onStats?: (stats: { fps: number; width: number; height: number }) => void;
  /** Segmentation threshold (0..1). */
  threshold?: number;
  /** Width of the soft edge around the threshold. */
  softness?: number;
  /** Spatial mask blur radius, in mask pixels. */
  edgeBlur?: number;
  /** How much of the previous matte to keep, 0..1 (temporal smoothing). */
  smoothing?: number;
  /** Low-light boost, 0..1, applied before segmentation. */
  lowLight?: number;
}

/** Settings that can be changed while the matte is running. */
export interface LiveMatteSettings {
  threshold: number;
  softness: number;
  edgeBlur: number;
  smoothing: number;
  lowLight: number;
  /** 0 disables the blurred backdrop. */
  blurBackdrop: number;
}

export interface LiveMatteSession {
  /** Stream of the composited canvas — feed this to MediaRecorder. */
  stream: MediaStream;
  stop: () => void;
  /** Measured frame rate of the last second. */
  fps: () => number;
  /** Adjust smoothing / low-light while running, without restarting. */
  update: (patch: Partial<LiveMatteSettings>) => void;
  /** Current settings. */
  settings: () => LiveMatteSettings;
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
    console.error("GPU segmentation delegate unavailable, falling back to CPU", gpuError);
    return await ImageSegmenter.createFromOptions(vision, {
      ...options,
      baseOptions: { modelAssetBuffer: model, delegate: "CPU" },
    });
  }
}

/** Create a MediaPipe image segmenter from TFLite model bytes. */
export async function createImageSegmenter(
  model: Uint8Array,
): Promise<ImageSegmenter> {
  return createSegmenter(model);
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

  // Mutable so the UI can tune smoothing/low-light without a restart.
  const settings: LiveMatteSettings = {
    threshold: options.threshold ?? 0.5,
    softness: options.softness ?? 0.18,
    edgeBlur: options.edgeBlur ?? DEFAULT_EDGE_BLUR,
    smoothing: options.smoothing ?? DEFAULT_SMOOTHING,
    lowLight: options.lowLight ?? 0,
    blurBackdrop: options.blurBackdrop ?? 0,
  };
  let previousAlpha: Uint8ClampedArray | null = null;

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

  // The cut-out person is built here so it can be layered over either a flat
  // colour or a blurred copy of the same frame.
  const personCanvas = document.createElement("canvas");
  const personCtx = personCanvas.getContext("2d");
  if (!personCtx) {
    segmenter.close();
    throw new Error("the person canvas 2D context is unavailable");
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

    // Confidence -> alpha, then spatial blur (speckle) and temporal blending
    // (flicker). Both run on the small model mask, so they are cheap.
    let alpha = alphaFromConfidence(confidence, settings.threshold, settings.softness);
    if (settings.edgeBlur > 0) {
      alpha = blurAlpha(alpha, maskWidth, maskHeight, settings.edgeBlur);
    }
    alpha = blendAlpha(previousAlpha, alpha, settings.smoothing);
    previousAlpha = alpha;

    // `createImageData` avoids the typed-array generic mismatch of `new ImageData`.
    const imageData = maskCtx.createImageData(maskWidth, maskHeight);
    imageData.data.set(alphaToImageData(alpha, maskWidth, maskHeight));
    maskCtx.putImageData(imageData, 0, 0);

    const width = canvas.width;
    const height = canvas.height;
    const lowLight = lowLightFilter(settings.lowLight);

    // 1. Build the cut-out person on its own layer.
    if (personCanvas.width !== width || personCanvas.height !== height) {
      personCanvas.width = width;
      personCanvas.height = height;
    }
    personCtx.save();
    personCtx.clearRect(0, 0, width, height);
    personCtx.globalCompositeOperation = "source-over";
    personCtx.filter = lowLight;
    personCtx.drawImage(video, 0, 0, width, height);
    personCtx.filter = "none";
    personCtx.globalCompositeOperation = "destination-in";
    personCtx.imageSmoothingEnabled = true;
    personCtx.drawImage(maskCanvas, 0, 0, width, height);
    personCtx.restore();

    // 2. Compose: blurred camera or flat colour first, person on top.
    ctx.save();
    ctx.clearRect(0, 0, width, height);

    if (settings.blurBackdrop > 0) {
      // Overscan so the blur does not sample transparent pixels at the edges.
      const overscan = Math.max(16, settings.blurBackdrop * 2);
      ctx.filter = `${lowLight === "none" ? "" : `${lowLight} `}blur(${settings.blurBackdrop}px)`;
      ctx.drawImage(
        video,
        -overscan / 2,
        -overscan / 2,
        width + overscan,
        height + overscan,
      );
      ctx.filter = "none";
      ctx.globalCompositeOperation = "source-over";
      ctx.drawImage(personCanvas, 0, 0, width, height);
    } else {
      if (backdrop) {
        ctx.fillStyle = backdrop;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.drawImage(personCanvas, 0, 0, width, height);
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
    settings: () => ({ ...settings }),
    update: (patch) => {
      if (patch.threshold !== undefined) settings.threshold = Math.min(1, Math.max(0, patch.threshold));
      if (patch.softness !== undefined) settings.softness = Math.min(1, Math.max(0, patch.softness));
      if (patch.edgeBlur !== undefined) settings.edgeBlur = Math.max(0, Math.round(patch.edgeBlur));
      if (patch.smoothing !== undefined) settings.smoothing = Math.min(0.95, Math.max(0, patch.smoothing));
      if (patch.lowLight !== undefined) settings.lowLight = Math.min(1, Math.max(0, patch.lowLight));
      if (patch.blurBackdrop !== undefined) {
        settings.blurBackdrop = Math.min(40, Math.max(0, Math.round(patch.blurBackdrop)));
      }
    },
    stop: () => {
      running = false;
      if (rafId !== null) cancelAnimationFrame(rafId);
      for (const track of stream.getTracks()) track.stop();
      try {
        segmenter.close();
      } catch (error) {
        console.error("Failed to close the segmenter", error);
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
