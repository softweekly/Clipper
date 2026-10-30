import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface Keyframe {
  time: number;
  value: number;
  interpolation: "linear" | "hold";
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
  /** `motion` for title-like graphics, `overlay` for full-frame textures. */
  category: "motion" | "overlay";
  defaultDuration: number;
  /** Backdrop the template renders on. */
  defaultBackground: string;
  /** Suggested compositing when imported: normal, screen or multiply. */
  blendMode: string;
  variables: MotionGraphicVariable[];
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

export const api = {
  // AI Director API
  async chatWithAi(model: string, prompt: string, projectContext?: string): Promise<string> {
    return invoke("chat_with_ai", { model, prompt, projectContext });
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

  /**
   * Transcribe a recorded voice note (base64 audio).
   * Uses local Whisper when available, otherwise ElevenLabs Scribe.
   */
  async transcribeVoiceNote(dataBase64: string, extension = "webm"): Promise<VoiceNoteTranscript> {
    return invoke("transcribe_voice_note", { dataBase64, extension });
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

  /** Exposure/contrast/saturation analysis plus correction suggestions. */
  async analyzeMediaColor(path: string, at = 0): Promise<ColorStats> {
    return invoke("analyze_media_color", { path, at });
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
};
