import { invoke } from "@tauri-apps/api/core";
import type { PacingPlan } from "../types/pacing";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
// The domain type is defined once in `types/project`; re-export it here so both
// the Rust command signatures and the store agree on a single shape.
import type { ReferenceAsset, SceneRange } from "../types/project";
export type { ReferenceAsset };

export interface Keyframe {
  time: number;
  value: number;
  interpolation: "linear" | "hold" | "ease" | "ease-in" | "ease-out" | "bezier";
  bezier?: [number, number, number, number];
}

export interface RenderLayer {
  path: string;
  offset: number;
  duration: number;
  opacity?: number;
  opacityKeyframes?: Keyframe[];
  volume?: number;
  volumeKeyframes?: Keyframe[];
  audioFilter?: string;
  speed?: number;
  transform?: {
    x: number;
    y: number;
    scaleX: number;
    scaleY: number;
    rotation: number;
  };
  transformXKeyframes?: Keyframe[];
  transformYKeyframes?: Keyframe[];
  transformScaleXKeyframes?: Keyframe[];
  transformScaleYKeyframes?: Keyframe[];
  transformRotationKeyframes?: Keyframe[];
  effectKeyframes?: Record<string, Keyframe[]>;
  blendMode?: string;
  filter?: string;
  transition?: {
    toPath: string;
    toOffset: number;
    type: string;
    duration: number;
  };
}

/** An audio-only clip (music, voiceover) mixed into the export. */
export interface AudioMixClip {
  path: string;
  /** Timeline position, in seconds. */
  start: number;
  duration: number;
  offset: number;
  volume: number;
  speed: number;
  volumeKeyframes?: Keyframe[];
}

export interface RenderSegment {
  path?: string;
  offset?: number;
  duration: number;
  filter?: string;
  layers?: RenderLayer[];
  transition?: {
    from_path: string;
    from_offset: number;
    to_path: string;
    to_offset: number;
    type: string;
  };
}

export interface TranscriptionSegment {
  start: number;
  end: number;
  text: string;
}

/** A preference the edit log suggests, awaiting the user's decision. */
export interface MemoryCandidate {
  /** Stable id, so a dismissal survives new evidence. */
  id: string;
  category: string;
  key: string;
  value: string;
  context: string;
  /** How many reversals supported it. */
  count: number;
  /** 0..1. */
  confidence: number;
  eventIds: string[];
  tools: string[];
}

export interface MemoryEntry {
  id: string;
  category: string;
  key: string;
  value: string;
  context?: string | null;
  source?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DirectorMemory {
  version: number;
  entries: MemoryEntry[];
}

export interface StickerSpecInput {
  /** One of the shapes in the built-in catalog (e.g. "star", "heart"). */
  shape: string;
  color?: string;
  accent?: string | null;
  size?: number;
}

export interface ElevenLabsVoice {
  voiceId: string;
  name: string;
  category?: string;
  description?: string | null;
  previewUrl?: string | null;
  labels?: Record<string, unknown>;
}

/** A voice's own settings, as stored on elevenlabs.io. */
export interface ElevenLabsVoiceSettings {
  stability: number;
  similarityBoost: number;
  style: number;
  useSpeakerBoost: boolean;
}

export interface VoiceoverResult {
  path: string;
  voiceId: string;
  voiceName: string;
  modelId: string;
}

/** Audio converted from a clip's original voice to a cloned voice. */
export interface VoiceReplacementResult {
  path: string;
  voiceId: string;
  voiceName: string;
  modelId: string;
  duration: number;
}

export interface VoiceNoteTranscript {
  text: string;
  /** Which engine produced the transcript. */
  source: "whisper" | "elevenlabs";
}

export interface MotionGraphicVariable {
  name: string;
  label: string;
  defaultValue: string;
  kind: "text" | "color" | "number";
}

export interface MotionGraphicTemplate {
  id: string;
  label: string;
  description: string;
  /**
   * Built-in graphics use `motion` (title-like) or `overlay` (full-frame
   * texture). Templates imported from the DaVinci Resolve pack carry their
   * source category folder instead (e.g. `04. Lower Thirds`), which the
   * library uses as a group heading.
   */
  category: string;
  defaultDuration: number;
  /** Preview thumbnail URL, when the template ships one. */
  preview?: string | null;
  /** Backdrop the template renders on. */
  defaultBackground: string;
  /** Suggested compositing when imported: normal, screen or multiply. */
  blendMode: string;
  variables: MotionGraphicVariable[];
}

/** A Blender-rendered overlay shipped with the app (VP9 WebM with alpha). */
export interface StockOverlay {
  id: string;
  label: string;
  /** Picker grouping: `Energy`, `Light`, `Particles`. */
  category: string;
  description: string;
  /** Suggested compositing for the imported clip. */
  blendMode: string;
  duration: number;
}

export interface CaptionCue {
  start: number;
  end: number;
  text: string;
}

export interface RenderedGraphic {
  path: string;
  templateId: string;
  width: number;
  height: number;
  duration: number;
  /** Backdrop it was rendered on (green means "key it out"). */
  background: string;
  blendMode: string;
  /** Media copied next to the composition (`assets/<name>`). */
  assets: string[];
}

export interface HyperframesStatus {
  available: boolean;
  pinnedVersion: string;
  node: string | null;
  cliVersion: string | null;
  reason: string | null;
}

export interface AppDirs {
  /** Folder the AI Director may read media from. */
  mediaPool: string;
  /** Default destination for exports. */
  exports: string;
  /** Draft previews rendered for review (regenerable, safe to delete). */
  previews: string;
}

export interface FrameCapture {
  path: string;
  /** Source second the still was taken at. */
  time: number;
  width: number;
  height: number;
}

export interface ContactSheetFrame {
  /** 1-based cell number, matching the number drawn on the image. */
  index: number;
  time: number;
  col: number;
  row: number;
}

export interface ContactSheet {
  path: string;
  width: number;
  height: number;
  cellWidth: number;
  cellHeight: number;
  cols: number;
  rows: number;
  start: number;
  end: number;
  frames: ContactSheetFrame[];
}

export interface ModelCapabilities {
  model: string;
  /** Whether the model is known to accept images. */
  vision: boolean;
}

/** One executable fix a review suggests. */
export interface CritiqueSuggestion {
  tool: string;
  args: Record<string, unknown>;
  notes?: string | null;
}

/** One defect found by a self-review. */
export interface CritiqueFinding {
  id: string;
  /** `story` | `picture` | `audio` | `captions` | `consistency`. */
  area: string;
  /** `high` | `medium` | `low`. */
  severity: string;
  at?: { start: number; end: number } | null;
  clipIds: string[];
  evidence: string;
  suggestedToolCalls: CritiqueSuggestion[];
}

export interface CritiqueReport {
  /** Readiness score, 0-100. */
  score: number;
  summary: string;
  findings: CritiqueFinding[];
}

export interface RecoverySnapshot {
  path: string;
  /** Seconds since the UNIX epoch. */
  modifiedAt: number;
  size: number;
}

export interface PoolEntry {
  name: string;
  path: string;
  bytes: number;
  kind: "video" | "audio" | "image";
}

export interface RecordingDeviceList {
  video: string[];
  audio: string[];
  /** Devices that carry the system's own output (Stereo Mix, VB-Cable, …). */
  loopbackAudio: string[];
  platform: string;
}

/** A monitor, in virtual-desktop pixels. */
export interface DisplayInfo {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  primary: boolean;
}

export type RecordingMode = "screen" | "webcam" | "audio";

export interface RecordingRequest {
  outputPath: string;
  mode: RecordingMode;
  crop?: { x: number; y: number; width: number; height: number } | null;
  videoDevice?: string | null;
  audioDevice?: string | null;
  systemAudio?: boolean;
  recordMic?: boolean;
  fps?: number;
  width?: number | null;
  height?: number | null;
}

/** How a background was removed. */
export type SegmentationMethod = "onnx" | "chroma_key";

/**
 * Which backend upscaled a clip.
 *
 * `local` is FFmpeg Lanczos + unsharp (offline, free). `neural` is fal.ai
 * (Topaz by default), which can recover real detail but costs credits.
 */
export type UpscaleEngine = "local" | "neural";

export interface SceneCut {
  time: number;
  score: number;
}

export interface ColorStats {
  luma: number;
  contrast: number;
  saturation: number;
  brightnessEffect: number;
  contrastEffect: number;
  saturationEffect: number;
  diagnosis: string;
}

/** Corrections that move one clip's look toward a reference's (100 = unchanged). */
export interface ColorMatch {
  brightnessEffect: number;
  contrastEffect: number;
  saturationEffect: number;
  /** How far apart the two looks were, 0..1 (0 = already matching). */
  difference: number;
  diagnosis: string;
}

export interface EnvironmentStatus {
  ffmpeg: { available: boolean; version?: string | null };
  whisper: { available: boolean; binary?: string | null };
  ollama: { reachable: boolean; url: string };
  fal: { configured: boolean };
  encoders: string[];
  mcp?: { tools: string[] };
}

export interface StickerEntry {
  id: string;
  name: string;
  path: string;
  kind: "builtin" | "custom";
  shape?: string | null;
  color?: string | null;
}

export interface AiProviderConfig {
  /** Provider id: `ollama`, `openai`, `openrouter`, `anthropic`, `custom`, … */
  provider: string;
  baseUrl: string;
  apiKey?: string | null;
  model: string;
}

export interface DirectorAgentToolCall {
  tool: string;
  args: Record<string, unknown>;
}

export interface DirectorAgentResult {
  role: "planner" | "producer" | "editor" | "post_production" | "quality_assurance";
  summary: string;
  tool_calls?: DirectorAgentToolCall[];
  concerns?: string[];
}

export interface DirectorWorkflowResult {
  summary: string;
  tasks: DirectorAgentResult[];
}

export const api = {
  // AI Director API
  async chatWithAi(
    model: string,
    prompt: string,
    projectContext?: string,
    imagePaths?: string[],
  ): Promise<string> {
    return invoke("chat_with_ai", { model, prompt, projectContext, imagePaths });
  },

  /** Run a user request through the multi-agent orchestrator. */
  async runDirectorWorkflow(
    model: string,
    prompt: string,
    projectContext: string,
  ): Promise<DirectorWorkflowResult> {
    return invoke("run_director_workflow", { model, prompt, projectContext });
  },

  /** Translate transcript segments while preserving their timings. */
  async translateSegments(
    segments: Array<{ start: number; end: number; text: string }>,
    targetLanguage: string,
  ): Promise<Array<{ start: number; end: number; text: string }>> {
    return invoke("translate_segments", { segments, targetLanguage });
  },

  async getAiProviderConfig(): Promise<AiProviderConfig> {
    return invoke("get_ai_provider_config");
  },

  async setAiProviderConfig(config: AiProviderConfig): Promise<void> {
    return invoke("set_ai_provider_config", { config });
  },

  async storeAiProviderApiKey(key: string): Promise<void> {
    return invoke("store_ai_provider_api_key", { key });
  },

  async getAiProviderApiKey(): Promise<string | null> {
    return invoke("get_ai_provider_api_key_command");
  },

  async deleteAiProviderApiKey(): Promise<void> {
    return invoke("delete_ai_provider_api_key_command");
  },

  // Media Operations
  async getMetadata(path: string): Promise<unknown> {
    return invoke("get_media_metadata", { path });
  },

  async fetchMediaMetadata(path: string): Promise<unknown> {
    return api.getMetadata(path);
  },

  async trimMedia(inputPath: string, outputPath: string, start: number, duration: number): Promise<void> {
    return invoke("trim_media", { inputPath, outputPath, start, duration });
  },

  async renderSequence(inputPaths: string[], outputPath: string): Promise<void> {
    return invoke("render_sequence", { inputPaths, outputPath });
  },

  async exportTimeline(
    segments: RenderSegment[],
    options: {
      outputPath: string;
      resolution: { width: number; height: number; fps: number };
      codec?: string;
      bitrate?: string;
      captions?: Array<{ startTime: number; endTime: number; text: string }>;
      /** Audio-track clips (music, voiceover) mixed into the render. */
      audioClips?: AudioMixClip[];
      /** Target integrated loudness in LUFS (e.g. -14 for YouTube). */
      loudnessTarget?: number;
      onProgress?: (progress: { current: number; total: number }) => void;
    },
  ): Promise<void> {
    const mappedCaptions = (options.captions ?? []).map((c) => ({
      start: c.startTime,
      end: c.endTime,
      text: c.text,
    }));
    return invoke("export_timeline", {
      segments,
      settings: {
        outputPath: options.outputPath,
        width: options.resolution.width,
        height: options.resolution.height,
        fps: options.resolution.fps,
        codec: options.codec ?? null,
        bitrate: options.bitrate ?? null,
        audioTracks: options.audioClips ?? [],
        loudnessTarget: options.loudnessTarget ?? null,
      },
      captions: mappedCaptions,
    });
  },

  async cancelExport(): Promise<void> {
    return invoke("cancel_export");
  },

  async listenExportProgress(
    callback: (progress: { current: number; total: number }) => void,
  ): Promise<UnlistenFn> {
    return listen<{ type: string; current: number; total: number }>("export-progress", (event) => {
      if (event.payload.type === "progress") {
        callback({ current: event.payload.current, total: event.payload.total });
      }
    });
  },

  async extractThumbnails(
    inputPath: string,
    outputDir: string,
    duration: number,
    count: number,
  ): Promise<string[]> {
    return invoke("extract_thumbnails", { inputPath, outputDir, duration, count });
  },

  async generateCaptions(path: string): Promise<TranscriptionSegment[]> {
    return invoke("generate_captions", { path });
  },

  /** Waveform envelope (cached on disk by the backend). */
  async extractWaveform(inputPath: string, sampleCount: number): Promise<number[]> {
    return invoke("extract_waveform", { inputPath, sampleCount });
  },

  /** Filmstrip thumbnails, cached on disk and reused across sessions. */
  async getCachedThumbnails(
    inputPath: string,
    duration: number,
    count: number,
  ): Promise<string[]> {
    return invoke("get_cached_thumbnails", { inputPath, duration, count });
  },

  /** Lightweight audio-only proxy used by the mixer and waveform views. */
  async ensureAudioProxy(inputPath: string): Promise<string> {
    return invoke("ensure_audio_proxy", { inputPath });
  },

  async generateProxy(inputPath: string, outputPath: string, targetHeight: number = 540): Promise<void> {
    return invoke("generate_proxy", { inputPath, outputPath, targetHeight });
  },

  /**
   * Upscale a clip.
   *
   * `engine: "local"` runs FFmpeg Lanczos + unsharp offline; `"neural"` sends
   * the clip to fal.ai (Topaz by default). Resolves with the engine that
   * actually ran, so the caller can report it.
   */
  async upscaleMedia(
    inputPath: string,
    outputPath: string,
    scaleFactor = 2,
    options: { engine?: UpscaleEngine; model?: string } = {},
  ): Promise<UpscaleEngine> {
    return invoke("upscale_media", {
      inputPath,
      outputPath,
      scaleFactor,
      engine: options.engine ?? "local",
      model: options.model ?? null,
    });
  },

  async detectHwEncoders(): Promise<string[]> {
    return invoke("detect_hw_encoders");
  },

  /** Remove the background of a video (neural segmentation, with a key fallback). */
  async removeBackground(inputPath: string, outputPath: string): Promise<SegmentationMethod> {
    return invoke("remove_background", { inputPath, outputPath });
  },

  async downloadModel(name: string): Promise<string> {
    return invoke("download_model", { name });
  },

  async checkWhisperStatus(): Promise<boolean> {
    return invoke("check_whisper_status");
  },

  // Motion graphics (HyperFrames) ------------------------------------------
  async hyperframesStatus(): Promise<HyperframesStatus> {
    return invoke("hyperframes_status");
  },

  async listMotionGraphics(): Promise<MotionGraphicTemplate[]> {
    return invoke("list_motion_graphics");
  },

  /** Bundled Blender-rendered overlay effects. */
  async listStockOverlays(): Promise<StockOverlay[]> {
    return invoke("list_stock_overlays");
  },

  /** Write a bundled overlay into the cache and return its absolute path. */
  async ensureStockOverlay(id: string): Promise<string> {
    return invoke("ensure_stock_overlay", { id });
  },

  async renderMotionGraphic(options: {
    templateId: string;
    variables?: Record<string, string>;
    duration?: number;
    width?: number;
    height?: number;
    /** Omit to let the template choose (green/black/white). */
    background?: string;
    quality?: "draft" | "high";
  }): Promise<RenderedGraphic> {
    return invoke("render_motion_graphic", {
      request: {
        templateId: options.templateId,
        variables: options.variables ?? {},
        duration: options.duration ?? null,
        width: options.width ?? null,
        height: options.height ?? null,
        background: options.background ?? null,
        quality: options.quality ?? null,
      },
    });
  },

  /** Render styled captions (HyperFrames) into a video overlay. */
  async renderCaptions(options: {
    cues: CaptionCue[];
    duration?: number;
    width?: number;
    height?: number;
    background?: string;
    position?: "bottom" | "center" | "top";
    fontSize?: number;
    quality?: "draft" | "high";
  }): Promise<RenderedGraphic> {
    return invoke("render_captions", {
      request: {
        cues: options.cues,
        duration: options.duration ?? null,
        width: options.width ?? null,
        height: options.height ?? null,
        background: options.background ?? null,
        position: options.position ?? "bottom",
        fontSize: options.fontSize ?? 54,
        quality: options.quality ?? "draft",
      },
    });
  },

  /** Render a whole authored HyperFrames composition (intro/outro/promo). */
  async renderComposition(options: {
    html: string;
    assets?: string[];
    duration?: number;
    width?: number;
    height?: number;
    quality?: "draft" | "high";
  }): Promise<RenderedGraphic> {
    return invoke("render_composition", {
      request: {
        html: options.html,
        assets: options.assets ?? [],
        duration: options.duration ?? null,
        width: options.width ?? null,
        height: options.height ?? null,
        quality: options.quality ?? "draft",
      },
    });
  },

  /** Media-pool and exports folders (created on first use). */
  async getAppDirs(): Promise<AppDirs> {
    return invoke("get_app_dirs");
  },

  // Frames the Director can look at ---------------------------------------
  /** Capture one still at `at` seconds, scaled to `width` (aspect kept). */
  async captureFrame(path: string, at: number, width?: number): Promise<FrameCapture> {
    return invoke("capture_frame", { path, at, width });
  },

  /** Numbered grid of stills sampled across a source range. */
  async contactSheet(
    path: string,
    options: { start?: number; end?: number; count?: number; cols?: number; width?: number } = {},
  ): Promise<ContactSheet> {
    return invoke("contact_sheet", {
      path,
      start: options.start,
      end: options.end,
      count: options.count,
      cols: options.cols,
      width: options.width,
    });
  },

  /** What the selected model accepts (currently: images). */
  async modelCapabilities(model: string): Promise<ModelCapabilities> {
    return invoke("model_capabilities", { model });
  },

  /** Plan the emotional arc; intensity is measured locally afterwards. */
  async generatePacingPlan(options: {
    brief: string;
    projectContext: string;
    model?: string;
    duration?: number;
  }): Promise<PacingPlan> {
    return invoke("generate_pacing_plan", {
      brief: options.brief,
      projectContext: options.projectContext,
      model: options.model,
      duration: options.duration,
    });
  },

  /** Review the cut against the brief; findings carry executable fix steps. */
  async critiqueCut(options: {
    brief: string;
    projectContext: string;
    model?: string;
    includeFrames?: boolean;
    imagePaths?: string[];
  }): Promise<CritiqueReport> {
    return invoke("critique_cut", {
      brief: options.brief,
      projectContext: options.projectContext,
      model: options.model,
      includeFrames: options.includeFrames,
      imagePaths: options.imagePaths,
    });
  },

  // Text files (subtitles, EDLs, …) ----------------------------------------
  async readTextFile(path: string): Promise<string> {
    return invoke("read_text_file", { path });
  },

  async writeTextFile(path: string, contents: string): Promise<void> {
    return invoke("write_text_file", { path, contents });
  },

  // Recovery snapshots ------------------------------------------------------
  /** Persist a crash-recovery autosave and return its path. */
  async saveRecoverySnapshot(projectId: string, data: string): Promise<string> {
    return invoke("save_recovery_snapshot", { projectId, data });
  },

  async listRecoverySnapshots(): Promise<RecoverySnapshot[]> {
    return invoke("list_recovery_snapshots");
  },

  async deleteRecoverySnapshots(): Promise<void> {
    return invoke("delete_recovery_snapshots");
  },

  /** Files available in the media pool. */
  async listMediaPool(): Promise<PoolEntry[]> {
    return invoke("list_media_pool");
  },

  // Live background removal ------------------------------------------------
  /** TFLite selfie-segmenter bytes (base64), downloaded once by the backend. */
  async ensureLiveSegmenterModel(): Promise<string> {
    return invoke("ensure_live_segmenter_model");
  },

  /** Persist a MediaRecorder blob and return the saved file path. */
  async saveCaptureBlob(dataBase64: string, extension = "webm"): Promise<string> {
    return invoke("save_capture_blob", { dataBase64, extension });
  },

  // ElevenLabs voiceovers ---------------------------------------------------
  async storeElevenLabsApiKey(key: string): Promise<void> {
    return invoke("store_elevenlabs_api_key", { key });
  },

  async getElevenLabsApiKey(): Promise<string | null> {
    return invoke("get_elevenlabs_api_key_command");
  },

  async deleteElevenLabsApiKey(): Promise<void> {
    return invoke("delete_elevenlabs_api_key_command");
  },

  /** Voices on the account. `refresh` bypasses the 5-minute cache. */
  async listElevenLabsVoices(refresh = false): Promise<ElevenLabsVoice[]> {
    return invoke("list_elevenlabs_voices", { forceRefresh: refresh });
  },

  /** Generate speech for `text`, addressing the voice by common name or id. */
  async generateVoiceover(options: {
    text: string;
    voice?: string;
    modelId?: string;
    stability?: number;
    similarityBoost?: number;
    style?: number;
    speakerBoost?: boolean;
    /** Defaults to true: use the settings saved on elevenlabs.io. */
    useVoiceSettings?: boolean;
  }): Promise<VoiceoverResult> {
    return invoke("generate_voiceover", {
      request: {
        text: options.text,
        voice: options.voice ?? null,
        modelId: options.modelId ?? null,
        stability: options.stability ?? null,
        similarityBoost: options.similarityBoost ?? null,
        style: options.style ?? null,
        speakerBoost: options.speakerBoost ?? null,
        useVoiceSettings: options.useVoiceSettings ?? true,
      },
    });
  },

  /** Clone a voice from one or more sample audio files. */
  async cloneElevenLabsVoice(options: {
    name: string;
    description?: string;
    samplePaths: string[];
  }): Promise<ElevenLabsVoice> {
    return invoke("clone_elevenlabs_voice", {
      request: {
        name: options.name,
        description: options.description ?? null,
        samplePaths: options.samplePaths,
      },
    });
  },

  /** Delete a cloned voice from the account. */
  async deleteElevenLabsVoice(voiceId: string): Promise<void> {
    return invoke("delete_elevenlabs_voice", { voiceId });
  },

  /** Convert a clip's audio to a cloned voice while preserving timing. */
  async replaceClipVoice(options: {
    sourcePath: string;
    offset: number;
    duration: number;
    voice?: string;
    modelId?: string;
    stability?: number;
    similarityBoost?: number;
    style?: number;
    speakerBoost?: boolean;
    useVoiceSettings?: boolean;
    removeBackgroundNoise?: boolean;
  }): Promise<VoiceReplacementResult> {
    return invoke("replace_clip_voice", {
      request: {
        sourcePath: options.sourcePath,
        offset: options.offset,
        duration: options.duration,
        voice: options.voice ?? null,
        modelId: options.modelId ?? null,
        stability: options.stability ?? null,
        similarityBoost: options.similarityBoost ?? null,
        style: options.style ?? null,
        speakerBoost: options.speakerBoost ?? null,
        useVoiceSettings: options.useVoiceSettings ?? true,
        removeBackgroundNoise: options.removeBackgroundNoise ?? true,
      },
    });
  },

  /**
   * Transcribe a recorded voice note (base64 audio).
   * Uses local Whisper when available, otherwise ElevenLabs Scribe.
   */
  async transcribeVoiceNote(dataBase64: string, extension = "webm"): Promise<VoiceNoteTranscript> {
    return invoke("transcribe_voice_note", { dataBase64, extension });
  },

  async reflectOnMistake(prompt: string, actionTaken: string, outcome: string): Promise<string> {
    return invoke("reflect_on_mistake", { prompt, actionTaken, outcome });
  },

  // Director Memory --------------------------------------------------------
  async loadDirectorMemory(): Promise<DirectorMemory> {
    return invoke("load_director_memory") as Promise<DirectorMemory>;
  },

  /** Propose memory entries from user-reverted Director edits. */
  async analyzeReversalLessons(
    projectId: string,
    minCount = 3,
  ): Promise<MemoryCandidate[]> {
    return invoke("analyze_reversal_lessons", { projectId, minCount });
  },

  async saveDirectorMemoryEntry(options: {
    category: string;
    key: string;
    value: string;
    context?: string | null;
    source?: string | null;
  }): Promise<MemoryEntry> {
    return invoke("save_director_memory_entry", {
      category: options.category,
      key: options.key,
      value: options.value,
      context: options.context ?? null,
      source: options.source ?? null,
    }) as Promise<MemoryEntry>;
  },

  async deleteDirectorMemoryEntry(id: string): Promise<boolean> {
    return invoke("delete_director_memory_entry", { id }) as Promise<boolean>;
  },

  async findRelevantMemory(prompt: string, limit = 5): Promise<MemoryEntry[]> {
    return invoke("find_relevant_memory", { prompt, limit }) as Promise<MemoryEntry[]>;
  },

  async importLessonsToMemory(): Promise<number> {
    return invoke("import_lessons_to_memory") as Promise<number>;
  },

  async generateBlueprint(model: string, prompt: string, projectContext: string): Promise<unknown> {
    return invoke("generate_blueprint", { model, prompt, projectContext });
  },

  /** Generate a complete edit blueprint from the source material in the bin. */
  async generateEditFromSource(
    model: string,
    prompt: string,
    projectContext: string,
  ): Promise<unknown> {
    return invoke("generate_edit_from_source", { model, prompt, projectContext });
  },

  /** Suggest an automated finishing pass (music, color, captions, levels, export). */
  async suggestFinishingPass(
    model: string,
    originalBrief: string,
    projectContext: string,
    audioLibraryPath?: string | null,
  ): Promise<{
    summary: string;
    actions: Array<{
      kind: string;
      assetId?: string;
      clipId?: string;
      startTime?: number;
      duration?: number;
      volume?: number;
      edge?: string;
      outputPath?: string;
    }>;
  }> {
    return invoke("suggest_finishing_pass", {
      model,
      originalBrief,
      projectContext,
      audioLibraryPath: audioLibraryPath ?? null,
    });
  },

  /** Generate a refinement plan from user feedback on a draft edit. */
  async generateRefinementPlan(
    model: string,
    originalBrief: string,
    previousBlueprint: string,
    projectContext: string,
    feedback: string,
  ): Promise<{
    summary: string;
    questions: string[];
    toolCalls: { tool: string; args: Record<string, unknown>; notes?: string | null }[];
    memorySuggestions: { category: string; key: string; value: string; context?: string | null }[];
  }> {
    return invoke("generate_refinement_plan", {
      model,
      originalBrief,
      previousBlueprint,
      projectContext,
      feedback,
    });
  },

  async validateBlueprint(blueprint: unknown): Promise<void> {
    return invoke("validate_blueprint", { blueprint });
  },

  // Reference Bank ---------------------------------------------------------
  async addReferenceAsset(options: {
    name?: string;
    description: string;
    kind: "style" | "image" | "video";
    sourcePath?: string;
  }): Promise<ReferenceAsset> {
    return invoke("add_reference_asset", {
      name: options.name ?? null,
      description: options.description,
      kind: options.kind,
      sourcePath: options.sourcePath ?? null,
    });
  },

  async removeReferenceAsset(id: string): Promise<void> {
    return invoke("remove_reference_asset", { id });
  },

  async listReferenceAssets(): Promise<ReferenceAsset[]> {
    return invoke("list_reference_assets");
  },

  // Analysis ---------------------------------------------------------------
  /** Detect scene changes in a source and return suggested cut times. */
  async detectSceneCuts(
    path: string,
    threshold = 0.35,
    minSceneLength = 1,
  ): Promise<SceneCut[]> {
    return invoke("detect_scene_cuts", { path, threshold, minSceneLength });
  },

  /** Analyze a video source into contiguous scene ranges. */
  async analyzeScenes(
    path: string,
    threshold = 0.35,
    minSceneLength = 0.5,
  ): Promise<{ scenes: SceneRange[]; cutCount: number }> {
    return invoke("analyze_scenes", { path, threshold, minSceneLength });
  },

  /** Detect beat times and estimated BPM in an audio source. */
  async detectBeats(
    path: string,
    sensitivity = 0.5,
    minInterval = 0.3,
  ): Promise<{ beats: { time: number; strength: number }[]; bpm: number | null }> {
    return invoke("detect_beats", { path, sensitivity, minInterval });
  },

  /** Scan a folder for audio files and return entries with duration/category. */
  async scanAudioLibrary(path: string): Promise<
    Array<{
      name: string;
      path: string;
      duration: number | null;
      category: "music" | "sfx" | "unknown";
    }>
  > {
    return invoke("scan_audio_library", { path });
  },

  /** Exposure/contrast/saturation analysis plus correction suggestions. */
  async analyzeMediaColor(path: string, at = 0): Promise<ColorStats> {
    return invoke("analyze_media_color", { path, at });
  },

  /**
   * Grade a clip toward the look of a reference frame.
   *
   * Unlike {@link analyzeMediaColor}, which grades toward fixed ideals, this
   * returns the corrections that make `targetPath` look like `referencePath`.
   */
  async matchColorToReference(
    targetPath: string,
    targetAt: number,
    referencePath: string,
    referenceAt: number,
  ): Promise<ColorMatch> {
    return invoke("match_color_to_reference", {
      targetPath,
      targetAt,
      referencePath,
      referenceAt,
    });
  },

  /** FFmpeg/Whisper/Ollama/fal availability and detected encoders. */
  async getEnvironmentStatus(): Promise<EnvironmentStatus> {
    return invoke("get_environment_status");
  },

  // Stickers ---------------------------------------------------------------
  /** List the sticker library (generates the built-in catalog on first use). */
  async listStickers(): Promise<StickerEntry[]> {
    return invoke("list_stickers");
  },

  /** Bundled .cube looks (warm, cool, mono, faded). */
  async listBuiltinLuts(): Promise<Array<{ name: string; path: string }>> {
    return invoke("list_builtin_luts");
  },

  /** Rasterise (or reuse) a built-in sticker and return the PNG path. */
  async generateSticker(spec: StickerSpecInput): Promise<string> {
    return invoke("generate_sticker", { spec });
  },

  /** Copy an image into the sticker library and return its new path. */
  async importStickerFile(sourcePath: string): Promise<string> {
    return invoke("import_sticker_file", { sourcePath });
  },

  async deleteStickerFile(path: string): Promise<void> {
    return invoke("delete_sticker_file", { path });
  },

  async mcpInvokeTool(tool: string, args: Record<string, unknown>): Promise<unknown> {
    return invoke("mcp_invoke_tool", { tool, args });
  },

  // Fal.ai generation API
  async storeFalApiKey(key: string): Promise<void> {
    return invoke("store_fal_api_key", { key });
  },

  async getFalApiKey(): Promise<string | null> {
    return invoke("get_fal_api_key_command");
  },

  async deleteFalApiKey(): Promise<void> {
    return invoke("delete_fal_api_key_command");
  },

  async listFalModels(): Promise<Array<{ id: string; name: string }>> {
    const models = (await invoke("list_fal_models")) as Array<[string, string]>;
    return models.map(([id, name]) => ({ id, name }));
  },

  async generateFalVideo(options: {
    prompt: string;
    mode: "text_to_video" | "image_to_video";
    duration?: number;
    aspectRatio?: string;
    imagePath?: string;
    seed?: number;
    enhancePrompt?: boolean;
    model: string;
  }): Promise<string> {
    return invoke("generate_fal_video", {
      prompt: options.prompt,
      mode: options.mode,
      duration: options.duration ?? null,
      aspectRatio: options.aspectRatio ?? null,
      imagePath: options.imagePath ?? null,
      seed: options.seed ?? null,
      enhancePrompt: options.enhancePrompt ?? false,
      model: options.model,
    });
  },

  async generateFalImage(options: {
    prompt: string;
    aspectRatio?: string;
    seed?: number;
    enhancePrompt?: boolean;
    model: string;
  }): Promise<string> {
    return invoke("generate_fal_image", {
      prompt: options.prompt,
      aspectRatio: options.aspectRatio ?? null,
      seed: options.seed ?? null,
      enhancePrompt: options.enhancePrompt ?? false,
      model: options.model,
    });
  },

  async onFalGenerationStatus(handler: (payload: { status: string; phase: string; kind?: string; path?: string }) => void): Promise<() => void> {
    const { listen } = await import("@tauri-apps/api/event");
    return listen("fal-generation-status", (event) => {
      handler(event.payload as { status: string; phase: string; kind?: string; path?: string });
    });
  },
  /** Cameras and microphones available for recording. */
  async listRecordingDevices(): Promise<RecordingDeviceList> {
    return invoke("list_recording_devices");
  },

  /** The settings saved for one voice on elevenlabs.io. */
  async getElevenLabsVoiceSettings(voiceId: string): Promise<ElevenLabsVoiceSettings> {
    return invoke("get_elevenlabs_voice_settings", { voiceId });
  },

  /** Models the Ollama server actually has installed. */
  async listOllamaModels(baseUrl?: string): Promise<string[]> {
    return invoke("list_ollama_models", { baseUrl: baseUrl ?? null });
  },

  /** Monitors available for screen capture (empty when the platform cannot report them). */
  async listDisplays(): Promise<DisplayInfo[]> {
    return invoke("list_displays");
  },

  /** Start capturing the screen, a webcam, or the microphone. */
  async startRecording(request: RecordingRequest): Promise<void> {
    return invoke("start_recording", { request });
  },

  /** Stop the active recording and return the file that was written. */
  async stopRecording(): Promise<string> {
    return invoke("stop_recording");
  },

  // Cloud sync ------------------------------------------------------------
  /** Configure the cloud-sync provider. */
  async configureCloudSync(
    provider: { provider: "local_disk"; folder: string },
  ): Promise<{
    provider: { provider: "local_disk"; folder: string } | null;
    projectIds: Record<string, string>;
    lastSyncAt: Record<string, number>;
  }> {
    return invoke("configure_cloud_sync", { config: { provider } });
  },

  /** Get the current cloud-sync configuration. */
  async getCloudSyncConfig(): Promise<{
    provider: { provider: "local_disk"; folder: string } | null;
    projectIds: Record<string, string>;
    lastSyncAt: Record<string, number>;
  }> {
    return invoke("get_cloud_sync_config");
  },

  /** Disconnect cloud sync (keeps local data). */
  async disconnectCloudSync(): Promise<void> {
    return invoke("disconnect_cloud_sync");
  },

  /** List projects stored in the configured cloud provider. */
  async listCloudProjects(): Promise<
    Array<{
      id: string;
      name: string;
      updatedAt: number;
      sizeBytes: number;
    }>
  > {
    return invoke("list_cloud_projects");
  },

  /** Upload a project to the configured cloud provider. */
  async syncProjectToCloud(
    localPath: string,
    name: string,
    data: string,
  ): Promise<{
    id: string;
    name: string;
    updatedAt: number;
    sizeBytes: number;
  }> {
    return invoke("sync_project_to_cloud", { localPath, name, data });
  },

  /** Download a project from the configured cloud provider by its cloud id. */
  async syncProjectFromCloud(cloudId: string): Promise<string> {
    return invoke("sync_project_from_cloud", { cloudId });
  },
};
