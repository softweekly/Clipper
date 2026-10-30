import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  type DisplayInfo,
  type RecordingDeviceList,
  type RecordingMode,
} from "../services/api";
import { appendStartForTrack } from "../lib/timelinePlacement";
import {
  cropForDisplay,
  displayLabel,
  loopbackDevices,
  preferredAudioDevice,
  systemAudioProblem,
} from "../lib/recordingSources";
import { importMediaPath } from "../services/mediaImport";
import {
  decodeModel,
  startLiveMatte,
  type LiveMatteSession,
} from "../services/liveSegmentation";
import { VIRTUAL_GREEN } from "../lib/liveMatte";
import {
  loadLivePreferences,
  needsChromaKey,
  saveLivePreferences,
  type LiveMattePreferences,
} from "../lib/liveSettings";
import { useProjectStore } from "../store/projectStore";
import { save } from "@tauri-apps/plugin-dialog";
import {
  Circle,
  Loader2,
  Mic,
  Monitor,
  RefreshCw,
  Square,
  Video,
} from "lucide-react";

type AudioSource = "none" | "mic" | "system";
type BackgroundMode = "none" | "green_screen" | "live" | "ai";

const GREEN_SCREEN_EFFECT = {
  id: "chroma-key",
  type: "color" as const,
  params: { color: "#00ff00", similarity: 0.3, blend: 0.1 },
  enabled: true,
};

function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${rest.toString().padStart(2, "0")}`;
}

/**
 * Screen / webcam / microphone recorder.
 *
 * Webcam recordings can have their background removed either live (green screen
 * keyed by the existing chroma-key effect, so it also survives export) or after
 * the fact with the neural segmentation engine.
 */
export const RecordingPanel: React.FC = () => {
  const { timeline, addAsset, addClipToTrack } = useProjectStore();

  const [mode, setMode] = useState<RecordingMode>("screen");
  const [devices, setDevices] = useState<RecordingDeviceList | null>(null);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [videoDevice, setVideoDevice] = useState("");
  const [audioDevice, setAudioDevice] = useState("");
  const [audioSource, setAudioSource] = useState<AudioSource>("mic");
  const [recordMic, setRecordMic] = useState(true);
  const [background, setBackground] = useState<BackgroundMode>("none");
  const [resolution, setResolution] = useState<"720p" | "1080p" | "native">("720p");
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  // "" means the whole desktop; otherwise a monitor name from `displays`.
  const [displayName, setDisplayName] = useState("");
  const [outputPath, setOutputPath] = useState("clipper-recording.mp4");
  const [pathIsCustom, setPathIsCustom] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState<"starting" | "stopping" | "segmenting" | null>(null);
  const [status, setStatus] = useState("Ready");
  const [error, setError] = useState<string | null>(null);

  const previewRef = useRef<HTMLVideoElement | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);
  const [previewActive, setPreviewActive] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Live background removal (MediaPipe in the webview).
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const matteRef = useRef<LiveMatteSession | null>(null);
  const [matteState, setMatteState] = useState<"off" | "starting" | "running" | "failed">("off");
  const [matteFps, setMatteFps] = useState(0);
  // Live matte settings persist between sessions.
  const [livePrefs, setLivePrefs] = useState<LiveMattePreferences>(() => loadLivePreferences());
  const updatePrefs = (patch: Partial<LiveMattePreferences>) => {
    setLivePrefs((current) => {
      const next = { ...current, ...patch };
      saveLivePreferences(next);
      return next;
    });
  };

  // MediaRecorder pipeline (used by the live matte; screen/webcam otherwise use FFmpeg).
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const micStreamRef = useRef<MediaStream | null>(null);
  const pipelineRef = useRef<"ffmpeg" | "media" | null>(null);

  // ---------------------------------------------------------------- devices
  const selectedDisplayIndex = displays.findIndex((entry) => entry.name === displayName);
  const selectedDisplayLabel =
    selectedDisplayIndex >= 0
      ? displayLabel(displays[selectedDisplayIndex], selectedDisplayIndex)
      : "All screens";

  // System audio only makes sense with a loopback capture device.
  const systemAudioWarning = systemAudioProblem(devices, audioSource);
  const loopbacks = loopbackDevices(devices);
  const audioChoices =
    mode === "screen" && audioSource === "system" && loopbacks.length > 0
      ? loopbacks
      : (devices?.audio ?? []);

  const loadDevices = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const list = await api.listRecordingDevices();
      setDevices(list);
      setVideoDevice((current) => current || list.video[0] || "");
      setAudioDevice((current) => current || list.audio[0] || "");
      try {
        setDisplays(await api.listDisplays());
      } catch {
        // Monitor enumeration can be unavailable; "All screens" still works.
        setDisplays([]);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoadingDevices(false);
    }
  }, []);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  // Choosing system audio implies a loopback capture device; pick the first one
  // instead of silently leaving a microphone selected.
  useEffect(() => {
    setAudioDevice((current) => preferredAudioDevice(devices, audioSource, current));
  }, [audioSource, devices]);

  // Output extension follows the mode.
  useEffect(() => {
    if (pathIsCustom) return;
    setOutputPath(mode === "audio" ? "clipper-voiceover.m4a" : "clipper-recording.mp4");
  }, [mode, pathIsCustom]);

  // Elapsed timer while recording.
  useEffect(() => {
    if (!isRecording) return;
    const startedAt = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  // ---------------------------------------------------------------- preview
  const stopPreview = useCallback(() => {
    previewStreamRef.current?.getTracks().forEach((track) => track.stop());
    previewStreamRef.current = null;
    if (previewRef.current) previewRef.current.srcObject = null;
    setPreviewActive(false);
  }, []);

  const startPreview = useCallback(async () => {
    // The live matte records from the canvas, so the camera must stay open while
    // recording; the FFmpeg path needs it released.
    if (mode !== "webcam" || (isRecording && background !== "live")) return;
    stopPreview();
    if (!navigator.mediaDevices?.getUserMedia) {
      setPreviewError("Preview is not available in this environment.");
      return;
    }

    try {
      // Prefer the camera whose label matches the selected capture device.
      let constraints: MediaStreamConstraints = { video: true, audio: false };
      try {
        const found = await navigator.mediaDevices.enumerateDevices();
        const match = found.find(
          (device) =>
            device.kind === "videoinput" &&
            videoDevice &&
            device.label.toLowerCase().includes(videoDevice.toLowerCase()),
        );
        if (match) {
          constraints = { video: { deviceId: { exact: match.deviceId } }, audio: false };
        }
      } catch {
        // Label matching needs permission; fall back to the default camera.
      }

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      previewStreamRef.current = stream;
      if (previewRef.current) {
        previewRef.current.srcObject = stream;
        await previewRef.current.play().catch(() => {});
      }
      setPreviewActive(true);
      setPreviewError(null);
    } catch (cause) {
      setPreviewActive(false);
      setPreviewError(
        `Camera preview unavailable (${cause instanceof Error ? cause.message : String(cause)}). Recording still works.`,
      );
    }
  }, [mode, isRecording, background, stopPreview, videoDevice]);

  useEffect(() => {
    const wantsCamera = mode === "webcam" && (background === "live" || !isRecording);
    if (wantsCamera) {
      void startPreview();
    } else {
      stopPreview();
      setPreviewError(null);
    }
    return () => stopPreview();
  }, [mode, isRecording, background, videoDevice, startPreview, stopPreview]);

  // Push slider changes into the running matte without restarting the model.
  useEffect(() => {
    matteRef.current?.update({
      smoothing: livePrefs.smoothing / 100,
      lowLight: livePrefs.lowLight / 100,
      blurBackdrop: livePrefs.backdrop === "blur" ? livePrefs.blurStrength : 0,
    });
  }, [livePrefs.smoothing, livePrefs.lowLight, livePrefs.backdrop, livePrefs.blurStrength]);

  // Start/stop the MediaPipe matte whenever the camera is live and "live" is selected.
  useEffect(() => {
    if (mode !== "webcam" || background !== "live" || !previewActive) {
      matteRef.current?.stop();
      matteRef.current = null;
      setMatteState("off");
      setMatteFps(0);
      return;
    }

    let cancelled = false;
    setMatteState("starting");

    void (async () => {
      try {
        const modelBase64 = await api.ensureLiveSegmenterModel();
        const model = decodeModel(modelBase64);
        const canvas = liveCanvasRef.current;
        const video = previewRef.current;
        if (!canvas || !video) throw new Error("the preview surface is not ready");

        const session = await startLiveMatte({
          video,
          canvas,
          model,
          backdrop: VIRTUAL_GREEN,
          smoothing: livePrefs.smoothing / 100,
          lowLight: livePrefs.lowLight / 100,
          blurBackdrop: livePrefs.backdrop === "blur" ? livePrefs.blurStrength : 0,
          onStats: (stats) => setMatteFps(Math.round(stats.fps)),
        });

        if (cancelled) {
          session.stop();
          return;
        }
        matteRef.current = session;
        setMatteState("running");
      } catch (cause) {
        if (cancelled) return;
        matteRef.current = null;
        setMatteState("failed");
        setBackground("ai");
        setError(
          `Live background removal is unavailable (${cause instanceof Error ? cause.message : String(cause)}). ` +
            "Switched to removing the background after recording.",
        );
      }
    })();

    return () => {
      cancelled = true;
      matteRef.current?.stop();
      matteRef.current = null;
    };
  }, [mode, background, previewActive]);

  // ---------------------------------------------------------------- recording
  const pickOutput = async () => {
    const extension = mode === "audio" ? "m4a" : "mp4";
    const path = await save({
      filters: [{ name: mode === "audio" ? "Audio" : "Video", extensions: [extension] }],
      defaultPath: outputPath,
    });
    if (path) {
      setOutputPath(path);
      setPathIsCustom(true);
    }
  };

  const resolutionSize = () => {
    if (resolution === "720p") return { width: 1280, height: 720 };
    if (resolution === "1080p") return { width: 1920, height: 1080 };
    return { width: null, height: null };
  };

  const fileToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result ?? "");
        resolve(result.includes(",") ? result.slice(result.indexOf(",") + 1) : result);
      };
      reader.onerror = () => reject(reader.error ?? new Error("could not read the recording"));
      reader.readAsDataURL(blob);
    });

  const pickRecordingMime = (): string => {
    const candidates = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
    ];
    return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
  };

  /**
   * Record the composited canvas (person over green) instead of the raw camera.
   * The green is keyed out by the Chroma Key effect on the imported clip.
   */
  const startLiveCapture = async () => {
    const session = matteRef.current;
    if (!session) throw new Error("Live background removal is still starting — try again in a moment.");

    const tracks: MediaStreamTrack[] = [...session.stream.getVideoTracks()];
    if (recordMic) {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = mic;
      tracks.push(...mic.getAudioTracks());
    }

    const mimeType = pickRecordingMime();
    const recorder = new MediaRecorder(
      new MediaStream(tracks),
      mimeType ? { mimeType } : undefined,
    );
    recorderChunksRef.current = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) recorderChunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      void finishLiveCapture();
    };
    recorder.start(1000);
    recorderRef.current = recorder;
    pipelineRef.current = "media";
  };

  const finishLiveCapture = async () => {
    setBusy("stopping");
    try {
      const chunks = recorderChunksRef.current;
      recorderChunksRef.current = [];
      micStreamRef.current?.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
      recorderRef.current = null;
      pipelineRef.current = null;

      const blob = new Blob(chunks, { type: "video/webm" });
      if (blob.size === 0) throw new Error("the recording was empty");

      const base64 = await fileToBase64(blob);
      const path = await api.saveCaptureBlob(base64, "webm");
      // A green backdrop is keyed on import; a blurred backdrop is already baked.
      const keyTheGreen = needsChromaKey(livePrefs.backdrop);
      const asset = await importRecording(path, keyTheGreen);
      setStatus(
        `Added “${asset.name}” to the video track (live background removal, ${
          keyTheGreen ? "green keyed out" : "blurred background baked in"
        }).`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setIsRecording(false);
      setBusy(null);
    }
  };

  const handleStart = async () => {
    setBusy("starting");
    setError(null);

    // Live background removal records the composited canvas, not the camera.
    if (mode === "webcam" && background === "live") {
      try {
        setStatus("Starting live background removal…");
        await startLiveCapture();
        setIsRecording(true);
        setStatus("Webcam recording with live background removal…");
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        setStatus("Ready");
      } finally {
        setBusy(null);
      }
      return;
    }

    setStatus("Starting…");

    // The capture device cannot be shared with the browser preview.
    stopPreview();

    try {
      const size = resolutionSize();
      const needsAudio =
        mode === "audio" || (mode === "screen" ? audioSource !== "none" : recordMic);
      if (needsAudio && !audioDevice) {
        const problem = systemAudioProblem(devices, audioSource);
        throw new Error(problem ?? "Choose an audio device first.");
      }

      await api.startRecording({
        outputPath,
        mode,
        crop: mode === "screen" ? cropForDisplay(displays, displayName) : null,
        videoDevice: mode === "webcam" ? videoDevice : null,
        audioDevice: needsAudio ? audioDevice : null,
        systemAudio: mode === "screen" && audioSource === "system",
        recordMic: mode === "audio" ? true : mode === "screen" ? audioSource === "mic" : recordMic,
        fps: 30,
        width: mode === "webcam" ? size.width : null,
        height: mode === "webcam" ? size.height : null,
      });

      setIsRecording(true);
      setStatus(`${mode === "webcam" ? "Webcam" : mode === "audio" ? "Microphone" : "Screen"} recording…`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus("Ready");
      if (mode === "webcam") void startPreview();
    } finally {
      setBusy(null);
    }
  };

  const importRecording = async (path: string, applyGreenScreen: boolean) => {
    const asset = await importMediaPath(path);
    addAsset(asset);

    const isAudio = asset.type === "audio";
    const trackId = isAudio
      ? (timeline.tracks.find((track) => track.type === "audio")?.id ?? "a1")
      : (timeline.tracks.find((track) => track.type === "video")?.id ?? "v1");

    // Append after the existing takes instead of covering the previous one.
    const targetTrack = timeline.tracks.find((track) => track.id === trackId);
    const startTime = appendStartForTrack(targetTrack?.clips ?? []);

    addClipToTrack(trackId, {
      assetId: asset.id,
      startTime,
      duration: asset.duration > 0 ? asset.duration : 5,
      offset: 0,
      layer: 0,
      effects: applyGreenScreen && !isAudio ? [GREEN_SCREEN_EFFECT] : [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });

    return asset;
  };

  const handleStop = async () => {
    // The live pipeline finishes asynchronously in the recorder's onstop.
    if (pipelineRef.current === "media") {
      setBusy("stopping");
      setStatus("Finishing the recording…");
      recorderRef.current?.stop();
      return;
    }

    setBusy("stopping");
    setError(null);
    try {
      const path = await api.stopRecording();
      setIsRecording(false);
      setStatus("Recording saved — importing…");

      let importPath = path;
      let greenScreen = false;
      let backgroundNote = "";

      if (background === "green_screen" && mode !== "audio") {
        // Key the green out with the normal effect so preview and export agree.
        greenScreen = true;
        backgroundNote = " (green-screen key enabled)";
      }

      if (background === "ai" && mode !== "audio") {
        setBusy("segmenting");
        setStatus("Removing the background (this can take a while)…");
        const target = `${path.replace(/\.[^./\\]+$/, "")}_nobg.webm`;
        const method = await api.removeBackground(path, target);
        importPath = target;
        backgroundNote =
          method === "onnx"
            ? " (background removed with neural segmentation)"
            : " (neural model unavailable — used the green-screen key instead)";
      }

      const asset = await importRecording(importPath, greenScreen);
      setStatus(
        `Added “${asset.name}” to the ${asset.type === "audio" ? "audio" : "video"} track${backgroundNote}.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
      if (mode === "webcam") void startPreview();
    }
  };

  // Stop the camera preview when the panel closes.
  useEffect(() => () => stopPreview(), [stopPreview]);

  const modeButton = (value: RecordingMode, label: string, icon: React.ReactNode) => (
    <button
      type="button"
      data-testid={`record-mode-${value}`}
      onClick={() => setMode(value)}
      disabled={isRecording}
      className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded border text-[11px] transition disabled:opacity-50 ${
        mode === value
          ? "bg-[#1a3a5a]/40 border-[#3a7a9a] text-white"
          : "bg-[#1a1a1a] border-[#2a2a2a] text-[#999] hover:text-white"
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div
      data-testid="recording-panel"
      className="flex flex-col h-full bg-[#121212] text-white overflow-hidden"
    >
      <div className="p-3 border-b border-[#222] flex items-center justify-between">
        <h2 className="text-sm font-bold text-[#ddd] flex items-center gap-2">
          <Monitor size={14} />
          Record
        </h2>
        <button
          type="button"
          data-testid="record-refresh-devices"
          onClick={() => void loadDevices()}
          disabled={loadingDevices}
          title="Refresh devices"
          aria-label="Refresh devices"
          className="p-1 rounded text-[#777] hover:text-white hover:bg-[#222] disabled:opacity-40 transition"
        >
          <RefreshCw size={12} className={loadingDevices ? "animate-spin" : ""} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="flex gap-2">
          {modeButton("screen", "Screen", <Monitor size={12} />)}
          {modeButton("webcam", "Webcam", <Video size={12} />)}
          {modeButton("audio", "Mic", <Mic size={12} />)}
        </div>

        {/* Webcam preview */}
        {mode === "webcam" && (
          <div className="relative aspect-video bg-black rounded border border-[#2a2a2a] overflow-hidden">
            <video
              ref={previewRef}
              data-testid="webcam-preview"
              muted
              playsInline
              className={`w-full h-full object-cover ${background === "live" ? "hidden" : ""}`}
            />
            <canvas
              ref={liveCanvasRef}
              data-testid="webcam-matte-canvas"
              className={`w-full h-full object-cover ${background === "live" ? "" : "hidden"}`}
            />
            {!previewActive && background !== "live" && (
              <div className="absolute inset-0 flex items-center justify-center text-[10px] text-[#666] p-3 text-center">
                {previewError ?? "Starting camera preview…"}
              </div>
            )}
          </div>
        )}

        {/* Devices */}
        {mode !== "audio" && (
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wide text-[#777]">
              {mode === "webcam" ? "Camera" : "Screen"}
            </label>
            {mode === "webcam" ? (
              <select
                data-testid="record-video-device"
                value={videoDevice}
                onChange={(event) => setVideoDevice(event.target.value)}
                disabled={isRecording}
                className="w-full bg-black border border-[#2a2a2a] rounded px-2 py-1.5 text-[11px] text-white focus:outline-none focus:border-[#3a7a9a]"
              >
                {(devices?.video.length ?? 0) === 0 && <option value="">No camera detected</option>}
                {devices?.video.map((device) => (
                  <option key={device} value={device}>
                    {device}
                  </option>
                ))}
              </select>
            ) : (
              <div className="text-[10px] text-[#888] px-1">
                {selectedDisplayLabel}
              </div>
            )}
          </div>
        )}

        {devices && devices.video.length === 0 && mode === "webcam" && (
          <p className="text-[10px] text-amber-400">
            No camera found. Plug one in, then press refresh.
          </p>
        )}

        {mode === "screen" && (
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wide text-[#777]">
              Screen to record
            </label>
            <select
              data-testid="record-display"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              disabled={isRecording}
              className="w-full bg-black border border-[#2a2a2a] rounded px-2 py-1.5 text-[11px] text-white focus:outline-none focus:border-[#3a7a9a]"
            >
              <option value="">All screens (whole desktop)</option>
              {displays.map((display, index) => (
                <option key={display.name} value={display.name}>
                  {displayLabel(display, index)}
                </option>
              ))}
            </select>
            {displays.length === 0 && (
              <p className="text-[9px] text-[#666]">
                The monitor list is unavailable on this system — “All screens” captures
                everything.
              </p>
            )}
          </div>
        )}

        {mode === "webcam" && (
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wide text-[#777]">Camera resolution</label>
            <select
              data-testid="record-resolution"
              value={resolution}
              onChange={(event) => setResolution(event.target.value as typeof resolution)}
              disabled={isRecording}
              className="w-full bg-black border border-[#2a2a2a] rounded px-2 py-1.5 text-[11px] text-white focus:outline-none focus:border-[#3a7a9a]"
            >
              <option value="720p">1280 × 720</option>
              <option value="1080p">1920 × 1080</option>
              <option value="native">Device default</option>
            </select>
          </div>
        )}

        {/* Audio */}
        {mode === "screen" && (
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wide text-[#777]">Audio</label>
            <select
              data-testid="record-audio-source"
              value={audioSource}
              onChange={(event) => setAudioSource(event.target.value as AudioSource)}
              disabled={isRecording}
              className="w-full bg-black border border-[#2a2a2a] rounded px-2 py-1.5 text-[11px] text-white focus:outline-none focus:border-[#3a7a9a]"
            >
              <option value="none">No audio</option>
              <option value="mic">Microphone</option>
              <option value="system">System audio (loopback device)</option>
            </select>
          </div>
        )}

        {(mode === "audio" ||
          (mode === "screen" && audioSource !== "none") ||
          (mode === "webcam" && recordMic)) && (
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wide text-[#777]">Audio device</label>
            <select
              data-testid="record-audio-device"
              value={audioDevice}
              onChange={(event) => setAudioDevice(event.target.value)}
              disabled={isRecording}
              className="w-full bg-black border border-[#2a2a2a] rounded px-2 py-1.5 text-[11px] text-white focus:outline-none focus:border-[#3a7a9a]"
            >
              {(audioChoices.length === 0) && (
                <option value="">{audioSource === "system" ? "No loopback device found" : "No audio device detected"}</option>
              )}
              {audioChoices.map((device) => (
                <option key={device} value={device}>
                  {device}
                </option>
              ))}
            </select>
            {mode === "screen" && audioSource === "system" && (
              <p className={`text-[9px] ${systemAudioWarning ? "text-amber-400" : "text-[#666]"}`}>
                {systemAudioWarning ??
                  "Capturing the system output through a loopback device — everything you hear is recorded."}
              </p>
            )}
          </div>
        )}

        {mode === "webcam" && (
          <label className="flex items-center justify-between p-2 bg-[#1a1a1a] rounded border border-[#2a2a2a] cursor-pointer">
            <span className="flex items-center gap-2 text-[11px]">
              <Mic size={12} className={recordMic ? "text-green-400" : "text-[#666]"} />
              Record microphone
            </span>
            <input
              type="checkbox"
              data-testid="record-mic-toggle"
              checked={recordMic}
              onChange={(event) => setRecordMic(event.target.checked)}
              disabled={isRecording}
              className="accent-blue-600"
            />
          </label>
        )}

        {/* Background removal */}
        {mode === "webcam" && (
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wide text-[#777]">Background</label>
            <select
              data-testid="record-background"
              value={background}
              onChange={(event) => setBackground(event.target.value as BackgroundMode)}
              disabled={isRecording}
              className="w-full bg-black border border-[#2a2a2a] rounded px-2 py-1.5 text-[11px] text-white focus:outline-none focus:border-[#3a7a9a]"
            >
              <option value="none">Off — record the camera as-is</option>
              <option value="live">Live AI (virtual green screen)</option>
              <option value="green_screen">Green screen (physical, key it out)</option>
              <option value="ai">AI segmentation (after recording)</option>
            </select>
            <p className="text-[9px] text-[#666]">
              {background === "live"
                ? matteState === "running"
                  ? `Segmentation running at ${matteFps} fps — the preview is what gets recorded.`
                  : matteState === "starting"
                    ? "Loading the segmentation model…"
                    : "Live segmentation is not running."
                : background === "green_screen"
                  ? "Record in front of a green screen; the Chroma Key effect is added to the clip."
                  : background === "ai"
                    ? "Runs the segmentation model after you stop; can take a while for long takes."
                    : "No background processing."}
            </p>
            {background === "live" && matteState === "running" && matteFps > 0 && matteFps < 8 && (
              <p data-testid="record-fps-warning" className="text-[9px] text-amber-400">
                Only {matteFps} fps — lower the camera resolution or disable low-light boost for
                smoother motion.
              </p>
            )}
            {background === "live" && (
              <div className="space-y-2 pt-1">
                <div>
                  <label
                    htmlFor="live-backdrop"
                    className="block text-[9px] uppercase tracking-wide text-[#777] mb-0.5"
                  >
                    Background style
                  </label>
                  <select
                    id="live-backdrop"
                    data-testid="record-live-backdrop"
                    value={livePrefs.backdrop}
                    onChange={(event) =>
                      updatePrefs({
                        backdrop: event.target.value as LiveMattePreferences["backdrop"],
                      })
                    }
                    className="w-full bg-black border border-[#2a2a2a] rounded px-2 py-1 text-[10px] text-white focus:outline-none focus:border-[#3a7a9a]"
                  >
                    <option value="green">Chroma green (keyable)</option>
                    <option value="blur">Blurred background (baked)</option>
                  </select>
                  <p className="text-[8px] text-[#555]">
                    {livePrefs.backdrop === "green"
                      ? "Composited over green, then keyed out on import — you can tune the key later."
                      : "The background is blurred and baked into the clip; no keying needed."}
                  </p>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-0.5">
                    <label htmlFor="live-smoothing" className="text-[9px] uppercase tracking-wide text-[#777]">
                      Edge smoothing
                    </label>
                    <span className="text-[9px] font-mono text-[#666]">{livePrefs.smoothing}%</span>
                  </div>
                  <input
                    id="live-smoothing"
                    data-testid="record-smoothing"
                    type="range"
                    min={0}
                    max={95}
                    step={5}
                    value={livePrefs.smoothing}
                    onChange={(event) => updatePrefs({ smoothing: Number(event.target.value) })}
                    className="w-full h-1 bg-[#2a2a2a] rounded appearance-none cursor-pointer accent-[#1a7a4a]"
                  />
                  <p className="text-[8px] text-[#555]">Higher keeps the previous frame longer (less flicker).</p>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-0.5">
                    <label htmlFor="live-lowlight" className="text-[9px] uppercase tracking-wide text-[#777]">
                      Low-light boost
                    </label>
                    <span className="text-[9px] font-mono text-[#666]">{livePrefs.lowLight}%</span>
                  </div>
                  <input
                    id="live-lowlight"
                    data-testid="record-lowlight"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={livePrefs.lowLight}
                    onChange={(event) => updatePrefs({ lowLight: Number(event.target.value) })}
                    className="w-full h-1 bg-[#2a2a2a] rounded appearance-none cursor-pointer accent-[#1a7a4a]"
                  />
                  <p className="text-[8px] text-[#555]">Brightens dim footage before it is cut out.</p>
                </div>
                {livePrefs.backdrop === "blur" && (
                  <div>
                    <div className="flex items-center justify-between mb-0.5">
                      <label htmlFor="live-blur" className="text-[9px] uppercase tracking-wide text-[#777]">
                        Blur strength
                      </label>
                      <span className="text-[9px] font-mono text-[#666]">{livePrefs.blurStrength}px</span>
                    </div>
                    <input
                      id="live-blur"
                      data-testid="record-blur-strength"
                      type="range"
                      min={0}
                      max={40}
                      step={2}
                      value={livePrefs.blurStrength}
                      onChange={(event) => updatePrefs({ blurStrength: Number(event.target.value) })}
                      className="w-full h-1 bg-[#2a2a2a] rounded appearance-none cursor-pointer accent-[#1a7a4a]"
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Output */}
        <div className="space-y-1">
          <label className="text-[10px] uppercase tracking-wide text-[#777]">Output file</label>
          <div className="flex gap-2">
            <input
              data-testid="record-output-path"
              type="text"
              value={outputPath}
              onChange={(event) => {
                setOutputPath(event.target.value);
                setPathIsCustom(true);
              }}
              disabled={isRecording || (mode === "webcam" && background === "live")}
              className="flex-1 min-w-0 bg-black border border-[#2a2a2a] rounded px-2 py-1.5 text-[11px] text-white focus:outline-none focus:border-[#3a7a9a]"
            />
            <button
              type="button"
              onClick={() => void pickOutput()}
              disabled={isRecording || (mode === "webcam" && background === "live")}
              className="px-2.5 py-1.5 bg-[#1f1f1f] hover:bg-[#2a2a2a] rounded text-[10px] text-[#aaa] disabled:opacity-40 transition"
            >
              Browse
            </button>
          </div>
          {mode === "webcam" && background === "live" && (
            <p className="text-[9px] text-[#666]">
              Live takes are saved automatically and imported into Project Media — no file name
              needed.
            </p>
          )}
        </div>

        <button
          type="button"
          data-testid="record-start-stop"
          onClick={isRecording ? () => void handleStop() : () => void handleStart()}
          disabled={busy !== null}
          className={`w-full py-3 rounded-lg font-bold transition shadow-lg flex items-center justify-center gap-2 disabled:opacity-70 ${
            isRecording
              ? "bg-[#333] hover:bg-[#444] text-white"
              : "bg-[#cc3333] hover:bg-[#dd4444] text-white"
          }`}
        >
          {busy ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              {busy === "starting" ? "STARTING…" : busy === "stopping" ? "STOPPING…" : "REMOVING BACKGROUND…"}
            </>
          ) : isRecording ? (
            <>
              <Square size={14} />
              STOP RECORDING · {formatElapsed(elapsed)}
            </>
          ) : (
            <>
              <Circle size={14} className="fill-white" />
              {mode === "webcam" && background === "none"
                ? "START WEBCAM RECORDING"
                : mode === "webcam" && background === "live"
                  ? "START WITH BACKGROUND REMOVAL"
                  : "START RECORDING"}
            </>
          )}
        </button>

        <div className="text-[10px] text-center space-y-1">
          <p data-testid="record-status" className="text-[#888]">
            {status}
          </p>
          {error && (
            <p role="alert" data-testid="record-error" className="text-red-400">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
