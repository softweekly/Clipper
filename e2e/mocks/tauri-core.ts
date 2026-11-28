// Mock implementation of @tauri-apps/api/core for Playwright E2E tests.

export function invoke<T = unknown>(cmd: string, _args?: Record<string, string | number | boolean | undefined>): Promise<T> {
  switch (cmd) {
    case "get_media_metadata":
      return Promise.resolve({
        duration: 10,
        width: 1920,
        height: 1080,
        fps: 30,
      } as T);
    case "extract_thumbnails":
    case "ensure_live_segmenter_model":
      // Not a real TFLite file: MediaPipe rejects it, which exercises the
      // recorder's fallback to post-record background removal.
      return Promise.resolve("bm90LWEtbW9kZWw=" as T);
    case "save_capture_blob":
      return Promise.resolve("C:/mock/recordings/live-capture.webm" as T);
    case "hyperframes_status":
      return Promise.resolve({
        available: true,
        pinnedVersion: "0.8.214",
        node: "v24.12.0",
        cliVersion: "0.8.214",
        reason: null,
      } as T);
    case "list_motion_graphics":
      return Promise.resolve([
        {
          id: "grain-overlay",
          label: "Film Grain",
          description: "Animated grain texture (screen blend).",
          category: "overlay",
          defaultDuration: 8,
          defaultBackground: "#000000",
          blendMode: "screen",
          variables: [{ name: "opacity", label: "Opacity", defaultValue: "0.35", kind: "number" }],
        },
        {
          id: "lower-third",
          label: "Lower Third",
          description: "Name and role slide in on an accent bar.",
          defaultDuration: 4,
          variables: [
            { name: "name", label: "Name", defaultValue: "Jordan Smith", kind: "text" },
            { name: "role", label: "Role", defaultValue: "Director", kind: "text" },
          ],
        },
        {
          id: "title-card",
          label: "Title Card",
          description: "Centred title with a subtitle.",
          defaultDuration: 4,
          variables: [{ name: "title", label: "Title", defaultValue: "Episode 01", kind: "text" }],
        },
      ] as T);
    case "list_stock_overlays":
      // Mirrors `stock_effects::catalog()`.
      return Promise.resolve([
        {
          id: "lightning_core",
          label: "Lightning Strike",
          category: "Energy",
          description: "A branching vertical bolt flashes four times.",
          blendMode: "screen",
          duration: 1.2,
        },
        {
          id: "light_leak",
          label: "Light Leak",
          category: "Light",
          description: "A soft warm wash sweeps across the frame.",
          blendMode: "screen",
          duration: 1.5,
        },
        {
          id: "dust_motes",
          label: "Dust Motes",
          category: "Particles",
          description: "Small glowing particles drift upward.",
          blendMode: "screen",
          duration: 1.5,
        },
        {
          id: "lens_flare",
          label: "Lens Flare",
          category: "Optics",
          description: "Hot core, ghost discs and an anamorphic streak.",
          blendMode: "screen",
          duration: 1.2,
        },
        {
          id: "film_burn",
          label: "Film Burn",
          category: "Film",
          description: "A white-hot core blooms out through warm layers.",
          blendMode: "screen",
          duration: 1.2,
        },
      ] as T);
    case "ensure_stock_overlay": {
      const id = (_args as { id?: string })?.id ?? "lightning_core";
      return Promise.resolve(
        `C:/Users/mock/AppData/Local/clipper/stock-overlays/${id}.webm` as T,
      );
    }
    case "render_composition":
      return Promise.resolve({
        path: "C:/mock/hyperframes/composition.mp4",
        templateId: "composition",
        width: 1920,
        height: 1080,
        duration: 10,
        background: "",
        blendMode: "normal",
        assets: ["clip.mp4"],
      } as T);
    case "render_captions":
      return Promise.resolve({
        path: "C:/mock/hyperframes/captions.mp4",
        templateId: "captions",
        width: 1920,
        height: 1080,
        duration: 12,
        background: "#000000",
        blendMode: "screen",
      } as T);
    case "render_motion_graphic": {
      const templateId =
        ((_args as { request?: { templateId?: string } })?.request?.templateId) ?? "lower-third";
      const overlay = templateId === "grain-overlay" || templateId === "vignette";
      return Promise.resolve({
        path: `C:/mock/hyperframes/${templateId}.mp4`,
        templateId,
        width: 1920,
        height: 1080,
        duration: overlay ? 8 : 4,
        background: templateId === "vignette" ? "#ffffff" : overlay ? "#000000" : "#00ff00",
        blendMode: templateId === "vignette" ? "multiply" : overlay ? "screen" : "normal",
      } as T);
    }
    case "match_color_to_reference":
      (window as Window & { __lastColorMatch?: unknown }).__lastColorMatch = _args;
      return Promise.resolve({
        brightnessEffect: 118,
        contrastEffect: 92,
        saturationEffect: 134,
        difference: 0.18,
        diagnosis: "reference is brighter, reference is more saturated",
      } as T);
    case "upscale_media":
      // Mirror the real command: echo which engine ran so the UI can report it.
      (window as Window & { __lastUpscale?: unknown }).__lastUpscale = _args;
      return Promise.resolve(((_args as { engine?: string })?.engine ?? "local") as T);
    case "list_builtin_luts":
      // Mirrors the four looks bundled by `lut_engine.rs`.
      return Promise.resolve([
        { name: "warm-gold", path: "C:/Users/mock/AppData/Clipper/luts/warm-gold.cube" },
        { name: "cool-teal", path: "C:/Users/mock/AppData/Clipper/luts/cool-teal.cube" },
        { name: "mono", path: "C:/Users/mock/AppData/Clipper/luts/mono.cube" },
        { name: "faded", path: "C:/Users/mock/AppData/Clipper/luts/faded.cube" },
      ] as T);
    case "get_app_dirs":
      return Promise.resolve({
        mediaPool: "C:/Users/mock/Videos/Clipper/Media",
        exports: "C:/Users/mock/Videos/Clipper/Exports",
        previews: "C:/Users/mock/Videos/Clipper/Previews",
      } as T);
    case "list_media_pool":
      return Promise.resolve([
        { name: "bed.mp3", path: "C:/Users/mock/Videos/Clipper/Media/bed.mp3", bytes: 4200000, kind: "audio" },
        { name: "broll-city.mp4", path: "C:/Users/mock/Videos/Clipper/Media/broll-city.mp4", bytes: 52428800, kind: "video" },
      ] as T);
    case "export_timeline":
      (window as Window & { __lastExport?: unknown }).__lastExport = _args;
      return Promise.resolve(undefined as T);
    case "capture_frame":
      return Promise.resolve({
        path: "C:/Users/mock/cache/frames/frame.jpg",
        time: (_args as { at?: number })?.at ?? 0,
        width: (_args as { width?: number })?.width ?? 640,
        height: 360,
      } as T);
    case "contact_sheet": {
      const count = (_args as { count?: number })?.count ?? 9;
      const cols = (_args as { cols?: number })?.cols ?? 3;
      return Promise.resolve({
        path: "C:/Users/mock/cache/frames/sheet.jpg",
        width: 1440,
        height: 810,
        cellWidth: 480,
        cellHeight: 270,
        cols,
        rows: Math.ceil(count / cols),
        start: 0,
        end: 9,
        frames: Array.from({ length: count }, (_, index) => ({
          index: index + 1,
          time: (9 * index) / Math.max(1, count - 1),
          col: index % cols,
          row: Math.floor(index / cols),
        })),
      } as T);
    }
    case "model_capabilities":
      return Promise.resolve({
        model: (_args as { model?: string })?.model ?? "",
        vision: false,
      } as T);
    case "list_recording_devices":
      return Promise.resolve({
        video: ["Integrated Camera", "OBS Virtual Camera"],
        audio: [
          "Microphone (Realtek(R) Audio)",
          "Stereo Mix (Realtek(R) Audio)",
          "CABLE Output (VB-Audio Virtual Cable)",
        ],
        loopbackAudio: [
          "Stereo Mix (Realtek(R) Audio)",
          "CABLE Output (VB-Audio Virtual Cable)",
        ],
        platform: "windows",
      } as T);
    case "list_ollama_models":
      // A locally pulled model the built-in suggestions would never know about.
      return Promise.resolve(["llama3.2:latest", "deepseek-v4.1-flash:1017-cloud"] as T);
    case "get_elevenlabs_voice_settings":
      return Promise.resolve({
        stability: 0.35,
        similarityBoost: 0.8,
        style: 0.15,
        useSpeakerBoost: false,
      } as T);
    case "list_displays":
      return Promise.resolve([
        { name: "DISPLAY1", x: 0, y: 0, width: 1920, height: 1080, primary: true },
        { name: "DISPLAY2", x: -1440, y: 0, width: 1440, height: 900, primary: false },
      ] as T);
    case "start_recording":
      return Promise.resolve(undefined as T);
    case "stop_recording":
      return Promise.resolve("C:/mock/recordings/clipper-recording.mp4" as T);
    case "remove_background":
      return Promise.resolve("onnx" as T);
    case "generate_captions":
      return Promise.resolve([
        { start: 0, end: 1.5, text: "hello world" },
        { start: 1.5, end: 3, text: "welcome back" },
      ] as T);
    case "get_cached_thumbnails":
      return Promise.resolve([] as T);
    case "ensure_audio_proxy":
      return Promise.resolve("C:/mock/audio/sample.m4a" as T);
    case "detect_scene_cuts":
      return Promise.resolve([
        { time: 2, score: 30 },
        { time: 5, score: 40 },
      ] as T);
    case "analyze_media_color":
      return Promise.resolve({
        luma: 90,
        contrast: 40,
        saturation: 0.3,
        brightnessEffect: 105,
        contrastEffect: 102,
        saturationEffect: 100,
        diagnosis: "exposure looks good",
      } as T);
    case "get_elevenlabs_api_key_command":
      return Promise.resolve(null as T);
    case "store_elevenlabs_api_key":
    case "delete_elevenlabs_api_key_command":
      return Promise.resolve(undefined as T);
    case "list_elevenlabs_voices":
      return Promise.resolve([
        { voiceId: "v-kevin", name: "Kevin - Warm, Friendly", category: "premade" },
        { voiceId: "v-rachel", name: "Rachel", category: "premade" },
      ] as T);
    case "generate_voiceover":
      return Promise.resolve({
        path: "C:/mock/voice/voiceover.mp3",
        voiceId: "v-kevin",
        voiceName: "Kevin - Warm, Friendly",
        modelId: "eleven_multilingual_v2",
      } as T);
    case "transcribe_voice_note":
      return Promise.resolve({ text: "make this clip shorter", source: "whisper" } as T);
    case "get_environment_status":
      return Promise.resolve({
        ffmpeg: { available: true, version: "ffmpeg 7" },
        whisper: { available: false, binary: null },
        ollama: { reachable: true, url: "http://localhost:11434" },
        fal: { configured: false },
        encoders: ["libx264"],
      } as T);
    case "generate_proxy":
      return Promise.resolve(undefined as T);
    case "sync_mcp_state":
      return Promise.resolve(undefined as T);
    case "extract_waveform":
      // The command returns number[]; an object here used to crash the timeline.
      return Promise.resolve(
        Array.from({ length: 200 }, (_, index) => 0.15 + Math.abs(Math.sin(index / 7)) * 0.7) as T,
      );
    case "detect_hw_encoders":
      return Promise.resolve(["libx264"] as T);
    case "check_whisper_status":
      return Promise.resolve({ available: false, missing: ["whisper-cli"] } as T);
    case "chat_with_ai": {
      // The real command returns the model's reply as a JSON string.
      // "preview the cut" exercises the draft-render artifact path;
      // "look at the cut" exercises captured frames.
      const prompt = String((_args as { prompt?: string })?.prompt ?? "").toLowerCase();
      if (prompt.includes("preview the cut")) {
        return Promise.resolve(
          JSON.stringify({
            thought: "preview",
            response: "Here is the draft.",
            tool_calls: [{ tool: "render_preview", args: { max_width: 320 } }],
          }) as T,
        );
      }
      if (prompt.includes("look at the cut")) {
        return Promise.resolve(
          JSON.stringify({
            thought: "frames",
            response: "Looking at the frames.",
            tool_calls: [
              { tool: "capture_frame", args: { path: "C:/media/mock.mp4", at: 2 } },
              { tool: "contact_sheet", args: { path: "C:/media/mock.mp4", count: 4, cols: 2 } },
            ],
          }) as T,
        );
      }
      if (prompt.includes("map the timeline")) {
        return Promise.resolve(
          JSON.stringify({
            thought: "map",
            response: "Here is the map.",
            tool_calls: [{ tool: "get_timeline_map", args: {} }],
          }) as T,
        );
      }
      return Promise.resolve(
        JSON.stringify({ thought: "test", response: "Hello", tool_calls: [] }) as T,
      );
    }
    case "save_project":
      return Promise.resolve(undefined as T);
    case "mcp_invoke_tool":
      return Promise.resolve({ success: true } as T);
    case "set_ai_provider_config":
      return Promise.resolve(undefined as T);
    case "list_stickers":
      return Promise.resolve([
        { id: "builtin-star", name: "Star", path: "C:/mock/stickers/star.png", kind: "builtin", shape: "star", color: "#ffd23f" },
        { id: "builtin-heart", name: "Heart", path: "C:/mock/stickers/heart.png", kind: "builtin", shape: "heart", color: "#ff6b6b" },
        { id: "builtin-check", name: "Check", path: "C:/mock/stickers/check.png", kind: "builtin", shape: "check", color: "#4dd4ac" },
      ] as T);
    case "generate_sticker":
      return Promise.resolve("C:/mock/stickers/generated.png" as T);
    case "import_sticker_file":
      return Promise.resolve("C:/mock/stickers/custom-import.png" as T);
    case "delete_sticker_file":
      return Promise.resolve(undefined as T);
    case "store_ai_provider_api_key":
      return Promise.resolve(undefined as T);
    case "get_ai_provider_api_key_command":
      return Promise.resolve(null as T);
    default:
      return Promise.resolve(undefined as T);
  }
}

export function convertFileSrc(path: string): string {
  // Return a stable fake object URL so the preview can load something.
  return `mock://local/${encodeURIComponent(path)}`;
}

export function isTauri(): boolean {
  return window.__nativeDropMock === true;
}

declare global {
  interface Window {
    __nativeDropMock?: boolean;
    __dispatchNativeDrop?: (
      paths: string[],
      position: { x: number; y: number },
    ) => void;
  }
}
