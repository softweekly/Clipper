import { invoke } from "@tauri-apps/api/core";
import { executeTool, missingHandlers, TOOL_HANDLERS } from "../src/services/toolRegistry";
import { toolNames } from "../src/lib/toolSchema";
import { useProjectStore } from "../src/store/projectStore";
import { extractArtifacts } from "../src/lib/chatArtifacts";
import {
  lastEditEvent,
  resetTelemetry,
} from "../src/services/editTelemetry";
import { buildSourceWindows, findTranscriptMatches } from "../src/lib/transcriptSearch";
import type { Clip, MediaAsset } from "../src/types/project";

jest.mock("@tauri-apps/api/core", () => ({
  invoke: jest.fn(async (command: string, _args?: unknown) => {
    switch (command) {
      case "get_media_metadata":
        return { format: { duration: 12 }, streams: [{ width: 3840, height: 2160 }] };
      case "detect_scene_cuts":
        return [
          { time: 2, score: 30 },
          { time: 5, score: 40 },
        ];
      case "analyze_media_color":
        return {
          luma: 80,
          contrast: 30,
          saturation: 0.15,
          brightnessEffect: 115,
          contrastEffect: 114,
          saturationEffect: 108,
          diagnosis: "underexposed, flat contrast, desaturated",
        };
      case "upscale_media":
        return (_args as { engine?: string })?.engine ?? "local";
      case "match_color_to_reference":
        return {
          brightnessEffect: 118,
          contrastEffect: 92,
          saturationEffect: 134,
          difference: 0.18,
          diagnosis: "reference is brighter, reference is more saturated",
        };
      case "get_environment_status":
        return {
          ffmpeg: { available: true, version: "ffmpeg 7" },
          whisper: { available: false, binary: null },
          ollama: { reachable: true, url: "http://localhost:11434" },
          fal: { configured: false },
          encoders: ["h264_nvenc", "libx264"],
        };
      case "generate_captions":
        return [
          { start: 0, end: 1.5, text: "hello world" },
          { start: 1.5, end: 3, text: "welcome back" },
        ];
      case "list_stickers":
        return [
          { id: "a", name: "Star", path: "C:/stickers/star.png", kind: "builtin", shape: "star" },
        ];
      case "list_motion_graphics":
        return [
          {
            id: "lower-third",
            label: "Lower Third",
            description: "Name and role",
            category: "motion",
            defaultDuration: 4,
            defaultBackground: "#00ff00",
            blendMode: "normal",
            variables: [{ name: "name", label: "Name", defaultValue: "Ada", kind: "text" }],
          },
          {
            id: "grain-overlay",
            label: "Film Grain",
            description: "Grain",
            category: "overlay",
            defaultDuration: 8,
            defaultBackground: "#000000",
            blendMode: "screen",
            variables: [],
          },
        ];
      case "render_composition":
        return {
          path: "C:/mock/hyperframes/composition.mp4",
          templateId: "composition",
          width: 1920,
          height: 1080,
          duration: 10,
          background: "",
          blendMode: "normal",
          assets: ["clip.mp4"],
        };
      case "render_captions":
        return {
          path: "C:/mock/hyperframes/captions.mp4",
          templateId: "captions",
          width: 1920,
          height: 1080,
          duration: 12,
          background: "#000000",
          blendMode: "screen",
        };
      case "render_motion_graphic": {
        const request = (_args as { request?: { templateId?: string } })?.request;
        const overlay = request?.templateId === "grain-overlay";
        return {
          path: "C:/mock/hyperframes/graphic.mp4",
          templateId: request?.templateId ?? "lower-third",
          width: 1920,
          height: 1080,
          duration: overlay ? 8 : 4,
          background: overlay ? "#000000" : "#00ff00",
          blendMode: overlay ? "screen" : "normal",
        };
      }
      case "list_elevenlabs_voices":
        return [
          { voiceId: "v-kevin", name: "Kevin - Warm, Friendly", category: "premade" },
          { voiceId: "v-rachel", name: "Rachel", category: "premade" },
        ];
      case "generate_voiceover":
        return {
          path: "C:/voice/voiceover.mp3",
          voiceId: "v-kevin",
          voiceName: "Kevin - Warm, Friendly",
          modelId: "eleven_multilingual_v2",
        };
      case "generate_sticker":
        return "C:/stickers/star.png";
      case "clone_elevenlabs_voice":
        return {
          voiceId: "v-clone",
          name: "My Clone",
          category: "cloned",
          description: null,
          previewUrl: null,
          labels: {},
        };
      case "delete_elevenlabs_voice":
        return undefined;
      case "replace_clip_voice":
        return {
          path: "C:/voice/replaced.mp3",
          voiceId: "v-clone",
          voiceName: "My Clone",
          modelId: "eleven_multilingual_sts_v2",
          duration: 4,
        };
      case "remove_background":
        return "mediapipe";
      case "add_reference_asset":
        return {
          id: "ref-new",
          name: "Hero",
          kind: "style",
          description: "A consistent hero look",
        };
      case "remove_reference_asset":
        return undefined;
      case "list_fal_models":
        return [
          ["fal-ai/seedance", "Seedance"],
          ["fal-ai/flux", "Flux"],
        ];
      case "import_sticker_file":
        return "C:/stickers/imported.png";
      case "delete_sticker_file":
        return undefined;
      case "cancel_export":
        return undefined;
      case "detect_beats":
        return {
          bpm: 120,
          beats: [2, 4, 6, 8, 10].map((time) => ({ time, strength: 1 })),
        };
      case "generate_pacing_plan":
        return {
          arc: "calm → build → peak",
          curve: [
            { t: 0, v: 0.2 },
            { t: 6, v: 0.9 },
          ],
          scenes: [
            { index: 0, intent: "hook", targetIntensity: 0.6, targetDurationSec: 3 },
            { index: 1, intent: "payoff", targetIntensity: 0.9, targetDurationSec: 5 },
          ],
        };
      case "critique_cut":
        return {
          score: 40,
          summary: "There is a gap at 4s and the music track is muted.",
          findings: [
            {
              id: "F1",
              area: "picture",
              severity: "high",
              at: { start: 4, end: 6 },
              clipIds: ["clip-1"],
              evidence: "clip-1 ends at 4s but clip-2 starts at 6s",
              suggestedToolCalls: [
                { tool: "move_clip", args: { clip_id: "clip-2", start_time: 4 } },
              ],
            },
          ],
        };
      case "capture_frame":
        return {
          path: "C:/cache/frames/frame.jpg",
          time: (_args as { at?: number })?.at ?? 0,
          width: 640,
          height: 360,
        };
      case "contact_sheet": {
        const count = (_args as { count?: number })?.count ?? 9;
        const cols = (_args as { cols?: number })?.cols ?? 3;
        return {
          path: "C:/cache/frames/sheet.jpg",
          width: 480 * cols,
          height: 270 * Math.ceil(count / cols),
          cellWidth: 480,
          cellHeight: 270,
          cols,
          rows: Math.ceil(count / cols),
          start: (_args as { start?: number })?.start ?? 0,
          end: (_args as { end?: number })?.end ?? 9,
          frames: Array.from({ length: count }, (_, index) => ({
            index: index + 1,
            time: index,
            col: index % cols,
            row: Math.floor(index / cols),
          })),
        };
      }
      default:
        return undefined;
    }
  }),
  convertFileSrc: (path: string) => path,
  isTauri: () => true,
}));

function asset(overrides: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: "asset-1",
    path: "C:/media/clip.mp4",
    name: "clip.mp4",
    duration: 12,
    type: "video",
    resolution: { width: 3840, height: 2160 },
    ...overrides,
  };
}

function clipData(assetId = "asset-1", startTime = 0): Omit<Clip, "id"> {
  return {
    assetId,
    startTime,
    duration: 4,
    offset: 0,
    layer: 0,
    effects: [],
    opacity: 1,
    volume: 1,
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    keyframes: {},
    speed: 1,
  };
}

function seed() {
  const store = useProjectStore.getState();
  store.resetProject();
  store.addAsset(asset());
  store.addAsset(asset({ id: "broll-1", path: "C:/media/sunset_drone.mp4", name: "sunset drone.mp4" }));
  store.addAsset(asset({ id: "broll-2", path: "C:/media/city_timelapse.mp4", name: "city timelapse.mp4" }));
  return useProjectStore.getState();
}

function allClips() {
  return useProjectStore.getState().timeline.tracks.flatMap((track) => track.clips);
}

describe("tool registry", () => {
  beforeEach(() => {
    seed();
  });

  it("has a handler for every tool in the shared manifest", () => {
    expect(missingHandlers()).toEqual([]);
    expect(Object.keys(TOOL_HANDLERS).sort()).toEqual([...toolNames()].sort());
  });

  it("rejects unknown tools and invalid arguments", async () => {
    const unknown = await executeTool("make_magic", {});
    expect(unknown.ok).toBe(false);

    const invalid = await executeTool("add_clip", {});
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error).toContain("asset_id");
  });

  it("reports the project state", async () => {
    const state = useProjectStore.getState();
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 4,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });

    const outcome = await executeTool("get_project_state", {});
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    const clips = result.clips as Record<string, unknown>[];
    expect(clips).toHaveLength(1);
    expect(clips[0].name).toBe("clip.mp4");
    expect((result.assets as unknown[]).length).toBe(3);
  });

  it("adds a clip at the playhead with the asset duration", async () => {
    useProjectStore.getState().setPlayheadPosition(3);
    const outcome = await executeTool("add_clip", { asset_id: "asset-1" });
    expect(outcome.ok).toBe(true);
    const clip = allClips()[0];
    expect(clip.startTime).toBe(3);
    expect(clip.duration).toBe(12);
  });

  it("adds a text clip on the overlay track", async () => {
    const outcome = await executeTool("add_text_clip", { text: "Hello", duration: 2 });
    expect(outcome.ok).toBe(true);
    const clip = allClips()[0];
    expect(clip.effects[0].id).toBe("text-overlay");
    expect(useProjectStore.getState().mediaBin.some((entry) => entry.type === "text")).toBe(true);
  });

  it("splits the clip under the playhead", async () => {
    const state = useProjectStore.getState();
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 6,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    useProjectStore.getState().setPlayheadPosition(2);

    const outcome = await executeTool("split_clip", {});
    expect(outcome.ok).toBe(true);
    expect(allClips()).toHaveLength(2);
    const sorted = allClips().sort((a, b) => a.startTime - b.startTime);
    expect(sorted[0].duration).toBe(2);
    expect(sorted[1].startTime).toBe(2);
  });

  it("trims and extends a clip without exceeding the source", async () => {
    const state = useProjectStore.getState();
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 6,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    const clipId = allClips()[0].id;

    const shortened = await executeTool("trim_clip", { clip_id: clipId, seconds: 2, edge: "end" });
    expect(shortened.ok).toBe(true);
    expect(allClips()[0].duration).toBe(4);

    const extended = await executeTool("trim_clip", { clip_id: clipId, seconds: -100, edge: "end" });
    expect(extended.ok).toBe(true);
    // The asset is 12s long, so the clip cannot grow past that.
    expect(allClips()[0].duration).toBe(12);
  });

  it("moves a clip to another track", async () => {
    const state = useProjectStore.getState();
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 3,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    const clipId = allClips()[0].id;

    const outcome = await executeTool("move_clip", {
      clip_id: clipId,
      start_time: 2,
      track_id: "v2",
    });
    expect(outcome.ok).toBe(true);
    const v1 = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v1");
    const v2 = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v2");
    expect(v1?.clips).toHaveLength(0);
    expect(v2?.clips[0].startTime).toBe(2);
  });

  it("applies clip properties including blend mode", async () => {
    const state = useProjectStore.getState();
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 3,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    const clipId = allClips()[0].id;

    const outcome = await executeTool("set_clip_properties", {
      clip_id: clipId,
      volume: 0.4,
      opacity: 0.8,
      speed: 2,
      blend_mode: "screen",
    });
    expect(outcome.ok).toBe(true);
    const clip = allClips()[0];
    expect(clip.volume).toBeCloseTo(0.4);
    expect(clip.opacity).toBeCloseTo(0.8);
    expect(clip.speed).toBe(2);
    expect(clip.effects.find((effect) => effect.id === "blend-mode")?.params.value).toBe("screen");
  });

  it("adds a transition between adjacent clips", async () => {
    const state = useProjectStore.getState();
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 2,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    state.addClipToTrack("v1", {
      assetId: "broll-1",
      startTime: 2,
      duration: 2,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    const sorted = allClips().sort((a, b) => a.startTime - b.startTime);

    const outcome = await executeTool("add_transition", {
      from_clip_id: sorted[0].id,
      to_clip_id: sorted[1].id,
      type: "dissolve",
      duration: 0.75,
    });
    expect(outcome.ok).toBe(true);
    const transitions = useProjectStore.getState().transitions;
    expect(transitions).toHaveLength(1);
    expect(transitions[0].type).toBe("dissolve");
    expect(transitions[0].duration).toBe(0.75);
  });

  it("adjust_selected_clip uses the provided selection", async () => {
    const state = useProjectStore.getState();
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 4,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    const clipId = allClips()[0].id;

    const withoutSelection = await executeTool("adjust_selected_clip", { action: "set_volume", value: 0.5 });
    expect(withoutSelection.ok).toBe(false);

    const outcome = await executeTool(
      "adjust_selected_clip",
      { action: "set_volume", value: 0.5 },
      { selectedClipId: clipId },
    );
    expect(outcome.ok).toBe(true);
    expect(allClips()[0].volume).toBeCloseTo(0.5);
  });

  it("adds keyframes via context selection", async () => {
    const state = useProjectStore.getState();
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 2,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    const clipId = allClips()[0].id;

    const outcome = await executeTool(
      "add_keyframe",
      { property: "opacity", time: 1, value: 0.2 },
      { selectedClipId: clipId },
    );
    expect(outcome.ok).toBe(true);
    expect(allClips()[0].keyframes.opacity).toHaveLength(1);
  });

  it("searches captions and transcripts", async () => {
    const state = useProjectStore.getState();
    state.addCaptions([
      { start: 0, end: 1, text: "welcome to the show" },
      { start: 1, end: 2, text: "today we edit" },
    ]);
    state.updateAsset("asset-1", {
      transcript: [{ start: 5, end: 6, text: "the show must go on" }],
    });

    const outcome = await executeTool("search_transcripts", { query: "show" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.match_count).toBe(2);
    const sources = (result.matches as Record<string, unknown>[]).map((match) => match.source);
    expect(sources).toContain("caption");
    expect(sources).toContain("asset_transcript");
  });

  it("generates captions and stores the transcript on the asset", async () => {
    const outcome = await executeTool("generate_captions", { asset_id: "asset-1" });
    expect(outcome.ok).toBe(true);
    const updated = useProjectStore.getState().mediaBin.find((entry) => entry.id === "asset-1");
    expect(updated?.transcript).toHaveLength(2);
    expect(useProjectStore.getState().captions).toHaveLength(2);
  });

  it("suggests cuts and optionally splits the clip", async () => {
    const state = useProjectStore.getState();
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 12,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });

    const analysis = await executeTool("suggest_cuts", { asset_id: "asset-1" });
    expect(analysis.ok).toBe(true);
    if (analysis.ok) {
      expect((analysis.result as Record<string, unknown>).cut_count).toBe(2);
    }

    const applied = await executeTool("suggest_cuts", { asset_id: "asset-1", apply: true });
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect((applied.result as Record<string, unknown>).applied_splits).toBe(2);
    }
    expect(allClips()).toHaveLength(3);
  });

  it("auto_color applies only the corrections that differ from neutral", async () => {
    const state = useProjectStore.getState();
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 3,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    const clipId = allClips()[0].id;

    const outcome = await executeTool("auto_color", { clip_id: clipId });
    expect(outcome.ok).toBe(true);
    const effects = allClips()[0].effects.map((effect) => effect.id);
    expect(effects).toEqual(expect.arrayContaining(["brightness", "contrast", "saturate"]));
  });

  it("upscale_asset upscales an asset and imports the result", async () => {
    const before = useProjectStore.getState().mediaBin.length;

    const outcome = await executeTool("upscale_asset", {
      asset_id: "asset-1",
      factor: 2,
    });
    expect(outcome.ok).toBe(true);

    const result = outcome.ok ? (outcome.result as Record<string, unknown>) : {};
    expect(result.engine).toBe("local");
    expect(String(result.path)).toContain("_upscaled");

    // The upscaled file becomes a new, separately addressable asset.
    const bin = useProjectStore.getState().mediaBin;
    expect(bin.length).toBe(before + 1);
    expect(bin.some((entry) => entry.id === result.new_asset_id)).toBe(true);
  });

  it("upscale_asset enforces the per-engine factor ceiling", async () => {
    // 6× is fine for the neural engine but past the local encoder's 4× limit.
    const tooBig = await executeTool("upscale_asset", {
      asset_id: "asset-1",
      engine: "local",
      factor: 6,
    });
    expect(tooBig.ok).toBe(false);
    expect(tooBig.ok || tooBig.error).toMatch(/4/);

    const badEngine = await executeTool("upscale_asset", {
      asset_id: "asset-1",
      engine: "magic",
    });
    expect(badEngine.ok).toBe(false);
  });

  it("match_color grades a clip toward a Reference Bank look", async () => {
    const state = useProjectStore.getState();
    state.addReference({
      id: "ref-1",
      name: "Teal Look",
      path: "C:/refs/teal.png",
      kind: "image",
      description: "cool grade",
    });
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 3,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    const clipId = allClips()[0].id;

    const outcome = await executeTool("match_color", {
      clip_id: clipId,
      reference_id: "ref-1",
    });
    expect(outcome.ok).toBe(true);

    // The three corrections are applied, and the reference is reported back.
    const applied = outcome.ok
      ? ((outcome.result as Record<string, unknown>).applied as { id: string; value: number }[])
      : [];
    expect(applied.map((entry) => entry.id)).toEqual(
      expect.arrayContaining(["brightness", "contrast", "saturate"]),
    );
    expect(outcome.ok && (outcome.result as Record<string, unknown>).reference).toBe("Teal Look");

    const effects = allClips()[0].effects;
    expect(effects.find((effect) => effect.id === "saturate")?.params.value).toBe(134);
  });

  it("match_color rejects a missing reference", async () => {
    const state = useProjectStore.getState();
    state.addClipToTrack("v1", {
      assetId: "asset-1",
      startTime: 0,
      duration: 3,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });

    const outcome = await executeTool("match_color", { clip_id: allClips()[0].id });
    expect(outcome.ok).toBe(false);
    expect(outcome.ok || outcome.error).toMatch(/reference/i);
  });

  it("smart_broll ranks by name match and can insert on an overlay track", async () => {
    const ranked = await executeTool("smart_broll", { topic: "sunset drone" });
    expect(ranked.ok).toBe(true);
    if (ranked.ok) {
      const candidates = (ranked.result as Record<string, unknown>).candidates as Record<
        string,
        unknown
      >[];
      expect(candidates[0].name).toBe("sunset drone.mp4");
    }

    const inserted = await executeTool("smart_broll", {
      topic: "sunset drone",
      insert: true,
      duration: 2,
    });
    expect(inserted.ok).toBe(true);
    const v2 = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v2");
    expect(v2?.clips).toHaveLength(1);
    expect(v2?.clips[0].duration).toBe(2);
  });

  it("adds stickers through the sticker engine", async () => {
    const outcome = await executeTool("add_sticker", { shape: "star", color: "#ff6b6b" });
    expect(outcome.ok).toBe(true);
    const clip = allClips()[0];
    expect(clip.assetId).toContain("overlay-");
    expect(clip.transform.scaleX).toBeCloseTo(0.35);
  });

  it("applies templates as overlay text clips", async () => {
    const outcome = await executeTool("apply_template", {
      template_id: "name-strap",
      texts: { name: "Ada Lovelace" },
    });
    expect(outcome.ok).toBe(true);
    const v2 = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v2");
    expect(v2?.clips).toHaveLength(2);
  });

  it("sets track state and project settings", async () => {
    const trackOutcome = await executeTool("set_track_state", { track_id: "a1", muted: true });
    expect(trackOutcome.ok).toBe(true);
    expect(useProjectStore.getState().timeline.tracks.find((t) => t.id === "a1")?.muted).toBe(true);

    const projectOutcome = await executeTool("set_project_settings", {
      name: "Reel",
      width: 1080,
      height: 1920,
      fps: 60,
    });
    expect(projectOutcome.ok).toBe(true);
    expect(useProjectStore.getState().name).toBe("Reel");
    expect(useProjectStore.getState().resolution).toEqual({ width: 1080, height: 1920, fps: 60 });
  });

  it("undoes and redoes edits", async () => {
    await executeTool("add_clip", { asset_id: "asset-1" });
    expect(allClips()).toHaveLength(1);

    const undone = await executeTool("undo", {});
    expect(undone.ok).toBe(true);
    expect(allClips()).toHaveLength(0);

    const redone = await executeTool("redo", {});
    expect(redone.ok).toBe(true);
    expect(allClips()).toHaveLength(1);
  });

  it("reports environment status through the backend", async () => {
    const outcome = await executeTool("get_environment_status", {});
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect((outcome.result as Record<string, unknown>).encoders).toEqual([
      "h264_nvenc",
      "libx264",
    ]);
  });

  it("refuses paid generation when fal is disabled", async () => {
    const outcome = await executeTool("generate_video_with_fal", { prompt: "a sunset" });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("fal.ai generation is disabled");
  });

  it("honours the confirmation hook before paid generation", async () => {
    const outcome = await executeTool(
      "generate_video_with_fal",
      { prompt: "a sunset" },
      {
        fal: {
          enabled: true,
          videoModel: "fal-ai/luma-dream-machine",
          imageModel: "fal-ai/flux/dev",
          imageToVideoModel: "fal-ai/luma-dream-machine",
          defaultDuration: 5,
          enhancePrompt: false,
        },
        confirm: () => false,
      },
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("cancelled");
  });
describe("voiceover tools", () => {
  beforeEach(() => {
    seed();
  });

  it("lists voices with the name a user would call them by", async () => {
    const outcome = await executeTool("list_voices", {});
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.count).toBe(2);
    const voices = result.voices as Record<string, unknown>[];
    expect(voices[0].call_name).toBe("Kevin");
    expect(voices[1].name).toBe("Rachel");
  });

  it("generates a voiceover by name and places it on the audio track", async () => {
    const outcome = await executeTool("generate_voiceover", {
      text: "Welcome back to the channel.",
      voice: "Kevin",
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.voice_name).toContain("Kevin - Warm");
    expect(result.model_id).toBe("eleven_multilingual_v2");
    expect((result.clip as Record<string, unknown>).track_id).toBe("a1");

    const audio = useProjectStore
      .getState()
      .mediaBin.find((asset) => asset.id === result.asset_id);
    expect(audio?.type).toBe("audio");

    const audioTrack = useProjectStore.getState().timeline.tracks.find((track) => track.id === "a1");
    expect(audioTrack?.clips).toHaveLength(1);
  });

  it("can generate a voiceover without touching the timeline", async () => {
    const outcome = await executeTool("generate_voiceover", {
      text: "Just the file, please.",
      add_to_timeline: false,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect((outcome.result as Record<string, unknown>).clip).toBeNull();
    const audioTrack = useProjectStore.getState().timeline.tracks.find((track) => track.id === "a1");
    expect(audioTrack?.clips).toHaveLength(0);
  });

  it("requires text", async () => {
    const outcome = await executeTool("generate_voiceover", {});
    expect(outcome.ok).toBe(false);
  });
});

});

describe("transcript-driven editing", () => {
  const transcript = [
    { start: 0, end: 3, text: "So this is the new camera." },
    { start: 3, end: 6, text: "Honestly, It's bad." },
    { start: 6, end: 9, text: "The autofocus hunts." },
    { start: 9, end: 12, text: "I think it is bad for the price." },
  ];

  function seedTranscript(trackId = "v1", startTime = 0, duration = 12) {
    seed();
    useProjectStore.getState().updateAsset("asset-1", { transcript });
    useProjectStore.getState().addClipToTrack(trackId, {
      assetId: "asset-1",
      startTime,
      duration,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
  }

  it("returns a timecoded transcript", async () => {
    seed();
    useProjectStore.getState().updateAsset("asset-1", { transcript });

    const outcome = await executeTool("get_transcript", { asset_id: "asset-1" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.segment_count).toBe(4);
    const segments = result.segments as Record<string, unknown>[];
    expect(segments[1].text).toContain("bad");
  });

  it("explains when no transcript exists", async () => {
    seed();
    const outcome = await executeTool("get_transcript", { asset_id: "asset-1" });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("generate_captions");
  });

  it("builds a cut from every mention with handles", async () => {
    seedTranscript();

    const outcome = await executeTool("build_cut_from_transcript", {
      query: "it's bad",
      before: 1,
      after: 1,
      replace_track: true,
      start_time: 0,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.match_count).toBeGreaterThanOrEqual(2);

    const v1 = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v1");
    const clips = [...(v1?.clips ?? [])].sort((a, b) => a.startTime - b.startTime);
    expect(clips.length).toBe(result.clips_added);

    // Expected source windows come from the same (separately tested) matcher.
    const windows = buildSourceWindows(findTranscriptMatches(transcript, "it's bad"), 1, 1, 12);
    expect(clips.length).toBe(windows.length);

    // Clips are laid out back to back and each one shows its window.
    for (let index = 1; index < clips.length; index += 1) {
      expect(clips[index].startTime).toBeCloseTo(
        clips[index - 1].startTime + clips[index - 1].duration,
        5,
      );
    }
    clips.forEach((clip, index) => {
      expect(clip.offset).toBeCloseTo(windows[index].start, 5);
      expect(clip.duration).toBeCloseTo(windows[index].end - windows[index].start, 5);
      expect(clip.duration).toBeGreaterThan(0);
    });
  });

  it("merges overlapping handles so footage is not duplicated", async () => {
    seedTranscript();
    const outcome = await executeTool("build_cut_from_transcript", {
      query: "it's bad",
      before: 6,
      after: 6,
      replace_track: true,
      start_time: 0,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect((result.windows as number)).toBeLessThan((result.match_count as number));
  });

  it("appends after existing clips and can target another track", async () => {
    seedTranscript("v1", 0, 4);
    const outcome = await executeTool("build_cut_from_transcript", {
      query: "honestly",
      before: 0,
      after: 0,
      track_id: "v2",
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.track_id).toBe("v2");
    expect(result.start_time).toBe(0);

    const v1 = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v1");
    expect(v1?.clips).toHaveLength(1);
  });

  it("fails clearly when the phrase is not in the transcript", async () => {
    seedTranscript();
    const outcome = await executeTool("build_cut_from_transcript", {
      query: "banana",
      replace_track: true,
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("does not appear");
  });

  it("removes every mention and ripples the gap closed", async () => {
    seedTranscript();
    // Two mentions, each 1s long: 3-4s and 9-10s within the 12s clip.
    const outcome = await executeTool("remove_transcript_segments", {
      query: "it's bad",
      asset_id: "asset-1",
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.ranges_removed).toBeGreaterThanOrEqual(2);

    const v1 = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v1");
    const clips = [...(v1?.clips ?? [])].sort((a, b) => a.startTime - b.startTime);
    // No gaps remain after rippling.
    for (let index = 1; index < clips.length; index += 1) {
      expect(clips[index].startTime).toBeCloseTo(
        clips[index - 1].startTime + clips[index - 1].duration,
        3,
      );
    }
    // None of the spoken ranges survive in the remaining clips.
    const windows = buildSourceWindows(findTranscriptMatches(transcript, "it's bad"), 0, 0, 12);
    expect(windows.length).toBeGreaterThanOrEqual(2);
    for (const clip of clips) {
      const sourceStart = clip.offset;
      const sourceEnd = clip.offset + clip.duration * (clip.speed ?? 1);
      for (const window of windows) {
        const overlaps = sourceStart < window.end - 0.01 && sourceEnd > window.start + 0.01;
        expect(overlaps).toBe(false);
      }
    }
  });

  it("is a single undo step", async () => {
    seedTranscript();

    const outcome = await executeTool("remove_transcript_segments", {
      query: "it's bad",
      asset_id: "asset-1",
    });
    expect(outcome.ok).toBe(true);
    expect(useProjectStore.getState().canUndo).toBe(true);

    // One undo must restore the untouched 12s clip (history length is capped at
    // 50, so counting entries is not a reliable signal here).
    useProjectStore.getState().undo();
    const v1 = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v1");
    expect(v1?.clips).toHaveLength(1);
    expect(v1?.clips[0].duration).toBeCloseTo(12, 3);
  });

  it("can leave gaps when ripple is disabled", async () => {
    seedTranscript();
    await executeTool("remove_transcript_segments", {
      query: "it's bad",
      asset_id: "asset-1",
      ripple: false,
    });
    const v1 = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v1");
    const clips = [...(v1?.clips ?? [])].sort((a, b) => a.startTime - b.startTime);
    expect(clips.length).toBeGreaterThan(1);
    // At least one gap remains.
    const hasGap = clips.some(
      (clip, index) =>
        index > 0 &&
        clip.startTime - (clips[index - 1].startTime + clips[index - 1].duration) > 0.01,
    );
    expect(hasGap).toBe(true);
  });

  it("search matches contractions and reports a score", async () => {
    seed();
    useProjectStore.getState().updateAsset("asset-1", { transcript });

    const outcome = await executeTool("search_transcripts", { query: "it is bad" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    const matches = result.matches as Record<string, unknown>[];
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0].score).toBeGreaterThan(0.75);
  });

  it("deletes an exact transcript range and ripples the gap", async () => {
    seedTranscript();

    const outcome = await executeTool("delete_transcript_range", {
      asset_id: "asset-1",
      start: 3,
      end: 6,
      ripple: true,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.ranges_removed).toBe(1);

    const v1 = useProjectStore
      .getState()
      .timeline.tracks.find((track) => track.id === "v1");
    const clips = [...(v1?.clips ?? [])].sort(
      (a, b) => a.startTime - b.startTime,
    );
    expect(clips).toHaveLength(2);
    expect(clips[0].duration).toBeCloseTo(3, 1);
    expect(clips[1].startTime).toBeCloseTo(3, 1);
    expect(clips[1].offset).toBeCloseTo(6, 1);
    expect(clips[1].duration).toBeCloseTo(6, 1);
  });
});

describe("motion graphics", () => {
  beforeEach(() => {
    seed();
  });

  it("lists the catalog", async () => {
    const outcome = await executeTool("list_motion_graphics", {});
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.count).toBe(2);
    const templates = result.templates as Record<string, unknown>[];
    expect(templates.map((tpl) => tpl.id)).toEqual(["lower-third", "grain-overlay"]);
  });

  it("keys a green-backed title graphic", async () => {
    const outcome = await executeTool("render_motion_graphic", {
      template_id: "lower-third",
      variables: { name: "Ada" },
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const clip = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v2")
      ?.clips[0];
    expect(clip?.effects.find((effect) => effect.id === "chroma-key")).toBeDefined();
    expect((outcome.result as Record<string, unknown>).keyed).toBe(true);
  });

  it("composites an overlay with its blend mode instead of keying", async () => {
    const outcome = await executeTool("render_motion_graphic", {
      template_id: "grain-overlay",
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const clip = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v2")
      ?.clips[0];
    expect(clip?.effects.find((effect) => effect.id === "chroma-key")).toBeUndefined();
    const blend = clip?.effects.find((effect) => effect.id === "blend-mode");
    expect(blend?.params.value).toBe("screen");
    expect((outcome.result as Record<string, unknown>).background).toBe("#000000");
  });
});

describe("styled captions", () => {
  beforeEach(() => {
    seed();
  });

  it("renders project captions to an overlay and clears the burn-in", async () => {
    useProjectStore.getState().addCaptions([
      { start: 0, end: 2, text: "hello" },
      { start: 2, end: 4, text: "world" },
    ]);

    const outcome = await executeTool("render_captions", {});
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.cue_count).toBe(2);
    expect(result.cleared_burn_in).toBe(true);
    expect(useProjectStore.getState().captions).toHaveLength(0);

    const clip = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v2")
      ?.clips[0];
    expect(clip?.effects.find((effect) => effect.id === "blend-mode")?.params.value).toBe("screen");
    expect(clip?.effects.find((effect) => effect.id === "chroma-key")).toBeUndefined();
  });

  it("accepts explicit cues and leaves project captions alone", async () => {
    useProjectStore.getState().addCaptions([{ start: 0, end: 2, text: "kept" }]);

    const outcome = await executeTool("render_captions", {
      cues: [{ start: 0, end: 1, text: "from args" }],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect((outcome.result as Record<string, unknown>).cue_count).toBe(1);
    expect(useProjectStore.getState().captions).toHaveLength(1);
  });

  it("fails when there is nothing to caption", async () => {
    const outcome = await executeTool("render_captions", {});
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("no captions");
  });
});

describe("compositions", () => {
  beforeEach(() => {
    seed();
  });

  it("renders an authored composition and imports it without touching the timeline", async () => {
    const outcome = await executeTool("render_composition", {
      html: '<div data-composition-id="promo"></div><script>window.__timelines={}</script>',
      assets: ["C:/footage/hero clip.mp4"],
      duration: 12,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.added_to_timeline).toBe(false);
    expect(result.clip).toBeNull();
    expect(result.assets).toEqual(["clip.mp4"]);

    const state = useProjectStore.getState();
    expect(
      state.mediaBin.some((entry) => entry.path === "C:/mock/hyperframes/composition.mp4"),
    ).toBe(true);
    // Nothing lands on the timeline unless asked for.
    expect(state.timeline.tracks.find((track) => track.id === "v2")?.clips).toHaveLength(0);
  });

  it("places the composition when requested, with no keying or blend", async () => {
    const outcome = await executeTool("render_composition", {
      html: '<div data-composition-id="promo"></div><script>window.__timelines={}</script>',
      add_to_timeline: true,
      start_time: 2,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const clip = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v2")
      ?.clips[0];
    expect(clip?.startTime).toBe(2);
    expect(clip?.effects).toHaveLength(0);
  });

  it("requires html", async () => {
    const outcome = await executeTool("render_composition", {});
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("html");
  });

  it("clones a voice from sample paths", async () => {
    const outcome = await executeTool("clone_voice", {
      name: "My Clone",
      sample_paths: ["C:/samples/one.wav"],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.voice_id).toBe("v-clone");
    expect(result.category).toBe("cloned");
  });

  it("replaces a clip voice and adds a grouped replacement", async () => {
    useProjectStore.getState().addClipToTrack("v1", clipData());
    const clipId = allClips()[0].id;

    const outcome = await executeTool("replace_clip_voice", {
      clip_id: clipId,
      voice: "My Clone",
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const source = allClips().find((clip) => clip.id === clipId)!;
    expect(source.volume).toBe(0);
    expect(source.voiceReplacement?.voiceName).toBe("My Clone");

    const voiceTrack = useProjectStore
      .getState()
      .timeline.tracks.find((track) => track.id === "voice-replacements");
    expect(voiceTrack?.clips).toHaveLength(1);
    const replacementAssetId = voiceTrack?.clips[0].assetId;
    expect(replacementAssetId).toBeTruthy();
    expect(
      useProjectStore.getState().mediaBin.some((entry) => entry.id === replacementAssetId),
    ).toBe(true);
  });

  it("sets captions", async () => {
    const outcome = await executeTool("set_captions", {
      captions: [
        { start_time: 0, end_time: 2, text: "hello" },
        { start_time: 2, end_time: 4, text: "world" },
      ],
    });
    expect(outcome.ok).toBe(true);
    expect(useProjectStore.getState().captions).toHaveLength(2);
    expect(useProjectStore.getState().captions[1].text).toBe("world");
  });

  it("sets the master volume", async () => {
    const outcome = await executeTool("set_master_volume", { volume: 0.4 });
    expect(outcome.ok).toBe(true);
    expect(useProjectStore.getState().masterVolume).toBe(0.4);
  });

  it("adds and removes a track", async () => {
    const added = await executeTool("add_track", { type: "audio" });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const trackId = (added.result as Record<string, unknown>).track_id as string;
    expect(trackId).toBeTruthy();

    const removed = await executeTool("remove_track", { track_id: trackId });
    expect(removed.ok).toBe(true);
    expect(
      useProjectStore.getState().timeline.tracks.some((track) => track.id === trackId),
    ).toBe(false);
  });

  it("groups and ungroups clips", async () => {
    useProjectStore.getState().addClipToTrack("v1", clipData());
    useProjectStore.getState().addClipToTrack("a1", clipData());
    const ids = allClips()
      .map((clip) => clip.id)
      .slice(0, 2);

    const grouped = await executeTool("group_clips", { clip_ids: ids });
    expect(grouped.ok).toBe(true);
    if (!grouped.ok) return;
    const groupId = (grouped.result as Record<string, unknown>).group_id as string;
    expect(groupId).toBeTruthy();
    expect(allClips().filter((clip) => clip.groupId === groupId)).toHaveLength(2);

    const ungrouped = await executeTool("ungroup_clips", { group_id: groupId });
    expect(ungrouped.ok).toBe(true);
    expect(allClips().filter((clip) => clip.groupId === groupId)).toHaveLength(0);
  });

  it("applies an audio preset", async () => {
    useProjectStore.getState().addClipToTrack("a1", clipData());
    const clipId = allClips()[0].id;
    const outcome = await executeTool("apply_audio_preset", {
      clip_id: clipId,
      preset: "fade_in",
    });
    expect(outcome.ok).toBe(true);
    expect((allClips()[0].keyframes.volume ?? []).length).toBeGreaterThan(0);
  });

  it("adds and removes a reference", async () => {
    const added = await executeTool("add_reference", {
      name: "Hero",
      description: "A consistent hero look",
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const referenceId = (added.result as Record<string, unknown>).reference_id as string;
    expect(
      useProjectStore.getState().referenceBank.some((ref) => ref.id === referenceId),
    ).toBe(true);

    const removed = await executeTool("remove_reference", { id: referenceId });
    expect(removed.ok).toBe(true);
    expect(
      useProjectStore.getState().referenceBank.some((ref) => ref.id === referenceId),
    ).toBe(false);
  });

  it("lists fal models", async () => {
    const outcome = await executeTool("list_fal_models", {});
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect((outcome.result as Record<string, unknown>).count).toBe(2);
  });

  it("removes a background and replaces the clip source", async () => {
    useProjectStore.getState().addClipToTrack("v1", clipData());
    const clipId = allClips()[0].id;
    const outcome = await executeTool("remove_background", { clip_id: clipId });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.method).toBe("mediapipe");
    const updated = allClips().find((clip) => clip.id === clipId)!;
    expect(updated.assetId).not.toBe("asset-1");
  });

  it("cancels an export and manages stickers", async () => {
    const cancelled = await executeTool("cancel_export", {});
    expect(cancelled.ok).toBe(true);

    const imported = await executeTool("import_sticker", { path: "C:/media/logo.png" });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect((imported.result as Record<string, unknown>).path).toBe(
      "C:/stickers/imported.png",
    );

    const deleted = await executeTool("delete_sticker", {
      path: "C:/stickers/imported.png",
    });
    expect(deleted.ok).toBe(true);
  });
});

describe("set_clip_properties: freeform speed curve", () => {
  beforeEach(() => {
    seed();
  });

  const seedClip = () => {
    useProjectStore.getState().addClipToTrack("v1", clipData());
    return allClips()[0];
  };

  it("applies a speed curve and stores it normalised to the clip", async () => {
    const clip = seedClip();

    const outcome = await executeTool("set_clip_properties", {
      clip_id: clip.id,
      speed_curve: [
        { time: 0, speed: 1 },
        { time: 2, speed: 0.5, interpolation: "hold" },
        { time: 4, speed: 3, interpolation: "ease-in" },
      ],
    });
    expect(outcome.ok).toBe(true);

    const updated = allClips()[0];
    const points = updated.speedCurve?.points ?? [];
    // Both ends are anchored by the store, so a 3-point input can become 4.
    expect(points.length).toBeGreaterThanOrEqual(3);
    expect(points[0].time).toBe(0);
    expect(points[points.length - 1].time).toBeCloseTo(updated.duration, 5);
    expect(points.find((point) => point.time === 2)?.interpolation).toBe("hold");

    const result = outcome.ok ? (outcome.result as Record<string, unknown>) : {};
    expect(result.applied).toEqual(expect.arrayContaining(["speed_curve"]));
  });

  it("defaults interpolation to linear and keeps bezier handles", async () => {
    const clip = seedClip();
    await executeTool("set_clip_properties", {
      clip_id: clip.id,
      speed_curve: [
        { time: 0, speed: 1 },
        { time: 2, speed: 2, interpolation: "bezier", bezier: [0.42, 0, 0.58, 1] },
      ],
    });
    const points = allClips()[0].speedCurve?.points ?? [];
    expect(points[0].interpolation).toBe("linear");
    expect(points[1].bezier).toEqual([0.42, 0, 0.58, 1]);
  });

  it("rejects a curve with fewer than two points", async () => {
    const clip = seedClip();
    const outcome = await executeTool("set_clip_properties", {
      clip_id: clip.id,
      speed_curve: [{ time: 0, speed: 2 }],
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.ok || outcome.error).toMatch(/two points/i);
  });

  it("clears the curve and any legacy ramp on request", async () => {
    const clip = seedClip();
    useProjectStore.getState().setClipSpeedRamp(clip.id, { start: 1, end: 2 });
    await executeTool("set_clip_properties", {
      clip_id: clip.id,
      speed_curve: [
        { time: 0, speed: 1 },
        { time: 3, speed: 2 },
      ],
    });

    const cleared = await executeTool("set_clip_properties", {
      clip_id: clip.id,
      clear_speed_curve: true,
    });
    expect(cleared.ok).toBe(true);
    expect(allClips()[0].speedCurve).toBeUndefined();
    expect(allClips()[0].speedRamp).toBeUndefined();
  });

  it("rejects a point whose speed is outside the supported range", async () => {
    const clip = seedClip();
    const outcome = await executeTool("set_clip_properties", {
      clip_id: clip.id,
      speed_curve: [
        { time: 0, speed: 1 },
        { time: 2, speed: 50 },
      ],
    });
    // The shared schema bounds every point, not just the argument.
    expect(outcome.ok).toBe(false);
    expect(outcome.ok || outcome.error).toMatch(/speed_curve\[1\]\.speed/);
  });
});

describe("reorder_transcript_segments", () => {
  const segments = [
    { start: 0, end: 3, text: "one" },
    { start: 3, end: 6, text: "two" },
    { start: 6, end: 9, text: "three" },
    { start: 9, end: 12, text: "four" },
  ];

  beforeEach(() => {
    seed();
    // `seed()` does not reset the playhead, and the handler inserts at the
    // playhead when the asset has no clips yet. Reset it so the layout is
    // deterministic regardless of which test ran before.
    useProjectStore.getState().setPlayheadPosition(0);
    useProjectStore.getState().updateAsset("asset-1", { transcript: segments });
  });

  const trackClips = (trackId = "v1") =>
    [
      ...(useProjectStore.getState().timeline.tracks.find((track) => track.id === trackId)
        ?.clips ?? []),
    ].sort((a, b) => a.startTime - b.startTime);

  it("rebuilds the track in the requested order", async () => {
    const outcome = await executeTool("reorder_transcript_segments", {
      asset_id: "asset-1",
      order: [2, 0, 1, 3],
    });
    expect(outcome.ok).toBe(true);

    const clips = trackClips();
    expect(clips).toHaveLength(4);
    // Sentence 3 ("three", source 6–9) now plays first, then the original order.
    expect(clips.map((clip) => [clip.startTime, clip.offset, clip.duration])).toEqual([
      [0, 6, 3],
      [3, 0, 3],
      [6, 3, 3],
      [9, 9, 3],
    ]);
  });

  it("starts where the asset's existing clips started", async () => {
    useProjectStore.getState().addClipToTrack("v1", clipData("asset-1", 20));

    await executeTool("reorder_transcript_segments", {
      asset_id: "asset-1",
      order: [3, 2, 1, 0],
    });

    const clips = trackClips();
    expect(clips[0].startTime).toBe(20);
    expect(clips[0].offset).toBe(9);
  });

  it("rejects a partial order instead of silently dropping speech", async () => {
    const outcome = await executeTool("reorder_transcript_segments", {
      asset_id: "asset-1",
      order: [0, 1],
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.ok || outcome.error).toMatch(/all 4 segments/);
  });

  it("rejects repeated indices", async () => {
    const outcome = await executeTool("reorder_transcript_segments", {
      asset_id: "asset-1",
      order: [0, 0, 1, 2],
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.ok || outcome.error).toMatch(/repeats/);
  });

  it("leaves other assets' clips untouched", async () => {
    useProjectStore.getState().addClipToTrack("v2", clipData("broll-1", 0));

    await executeTool("reorder_transcript_segments", {
      asset_id: "asset-1",
      order: [1, 0, 3, 2],
    });

    const v2 = useProjectStore.getState().timeline.tracks.find((track) => track.id === "v2");
    expect(v2?.clips).toHaveLength(1);
    expect(v2?.clips[0].assetId).toBe("broll-1");
  });

  it("is one undo step", async () => {
    const before = useProjectStore.getState().timeline.tracks.find((t) => t.id === "v1")!.clips.length;
    await executeTool("reorder_transcript_segments", {
      asset_id: "asset-1",
      order: [0, 1, 2, 3],
    });
    expect(useProjectStore.getState().timeline.tracks.find((t) => t.id === "v1")!.clips.length).toBe(4);

    useProjectStore.getState().undo();
    expect(
      useProjectStore.getState().timeline.tracks.find((t) => t.id === "v1")!.clips.length,
    ).toBe(before);
  });
});

describe("apply_transcript_edit", () => {
  const segments = [
    { start: 0, end: 2, text: "one" },
    { start: 2, end: 5, text: "two" },
    { start: 5, end: 6, text: "three" },
    { start: 6, end: 10, text: "four" },
  ];

  beforeEach(() => {
    seed();
    useProjectStore.getState().setPlayheadPosition(0);
    useProjectStore.getState().updateAsset("asset-1", { transcript: segments });
  });

  const trackClips = () =>
    [
      ...(useProjectStore.getState().timeline.tracks.find((track) => track.id === "v1")
        ?.clips ?? []),
    ].sort((a, b) => a.startTime - b.startTime);

  it("cuts the sentences left out of the order", async () => {
    const outcome = await executeTool("apply_transcript_edit", {
      asset_id: "asset-1",
      order: [0, 3],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.dropped).toBe(2);

    const clips = trackClips();
    expect(clips.map((clip) => [clip.startTime, clip.offset, clip.duration])).toEqual([
      [0, 0, 2],
      [2, 6, 4],
    ]);
  });

  it("duplicates a repeated index", async () => {
    const outcome = await executeTool("apply_transcript_edit", {
      asset_id: "asset-1",
      order: [1, 1, 0],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.duplicated).toBe(1);
    expect(result.dropped).toBe(2);

    expect(trackClips().map((clip) => [clip.offset, clip.duration])).toEqual([
      [2, 3],
      [2, 3],
      [0, 2],
    ]);
  });

  it("rejects an index outside the transcript", async () => {
    const outcome = await executeTool("apply_transcript_edit", {
      asset_id: "asset-1",
      order: [0, 9],
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.ok || outcome.error).toMatch(/outside 0\.\.3/);
  });

  it("rejects a no-op order", async () => {
    const outcome = await executeTool("apply_transcript_edit", {
      asset_id: "asset-1",
      order: [0, 1, 2, 3],
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.ok || outcome.error).toMatch(/nothing to change/);
  });

  it("applies the whole edit as one undo step", async () => {
    const before = trackClips().length;
    await executeTool("apply_transcript_edit", {
      asset_id: "asset-1",
      order: [2, 0, 3],
    });
    expect(trackClips().length).toBe(3);

    useProjectStore.getState().undo();
    expect(trackClips().length).toBe(before);
  });
});

describe("seeing the timeline", () => {
  beforeEach(() => {
    seed();
    useProjectStore.getState().setPlayheadPosition(0);
  });

  const seedClip = (startTime = 0, duration = 4, offset = 2) => {
    useProjectStore.getState().addClipToTrack("v1", {
      ...clipData("asset-1", startTime),
      duration,
      offset,
    });
    return useProjectStore.getState().timeline.tracks
      .flatMap((track) => track.clips)
      .find((clip) => clip.assetId === "asset-1")!;
  };

  it("maps every clip to a clickable block", async () => {
    useProjectStore.getState().addClipToTrack("v1", clipData("asset-1", 0));
    useProjectStore.getState().addClipToTrack("v1", clipData("broll-1", 5));

    const outcome = await executeTool("get_timeline_map", {});
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.track_count).toBe(1);
    expect(result.clip_count).toBe(2);

    const artifacts = result.artifacts as Record<string, unknown>[];
    expect(artifacts[0].kind).toBe("timeline-map");
    const blocks = artifacts[0].blocks as Record<string, unknown>[];
    expect(blocks.map((block) => block.label)).toEqual([
      "clip.mp4",
      "sunset drone.mp4",
    ]);
    expect(blocks[1].start).toBe(5);
  });

  it("honours max_blocks", async () => {
    for (let index = 0; index < 3; index++) {
      useProjectStore.getState().addClipToTrack("v1", clipData("asset-1", index * 8));
    }
    const outcome = await executeTool("get_timeline_map", { max_blocks: 2 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as Record<string, unknown>;
    expect(result.clip_count).toBe(2);
    expect(result.truncated).toBe(true);
  });

  it("captures one frame and attaches an image artifact", async () => {
    const outcome = await executeTool("capture_frame", {
      path: "C:/media/clip.mp4",
      at: 2.5,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.path).toBe("C:/cache/frames/frame.jpg");
    expect(result.time).toBe(2.5);

    const artifacts = result.artifacts as Record<string, unknown>[];
    expect(artifacts[0].kind).toBe("image");
    expect(artifacts[0].caption).toContain("@ 0:02.5");
  });

  it("samples a contact sheet across the asset duration", async () => {
    const outcome = await executeTool("contact_sheet", {
      asset_id: "asset-1",
      count: 4,
      cols: 2,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.end).toBe(12); // the asset's duration
    expect((result.frames as unknown[]).length).toBe(4);
    const artifacts = result.artifacts as Record<string, unknown>[];
    expect(artifacts[0].caption).toContain("cells left-to-right");
  });

  it("probes a clip's trimmed source range", async () => {
    const clip = seedClip(5, 3, 4);
    useProjectStore.getState().setPlayheadPosition(6);

    const outcome = await executeTool("probe_clip_frames", { count: 4 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.clip_id).toBe(clip.id);
    // offset 4, three timeline seconds at 1x → source 4..7.
    expect(result.source_start).toBe(4);
    expect(result.source_end).toBe(7);
  });

  it("fails a clip probe when the playhead is not over a clip", async () => {
    seedClip(0, 2, 0);
    useProjectStore.getState().setPlayheadPosition(30);
    const outcome = await executeTool("probe_clip_frames", {});
    expect(outcome.ok).toBe(false);
    expect(outcome.ok || outcome.error).toMatch(/no clip under the playhead/);
  });
});

describe("edit telemetry (E4)", () => {
  beforeEach(() => {
    seed();
    resetTelemetry();
    useProjectStore.getState().setPlayheadPosition(0);
  });

  it("records which clips a director tool touched", async () => {
    const outcome = await executeTool("add_clip", { asset_id: "asset-1" }, { actor: "director" });
    expect(outcome.ok).toBe(true);

    const event = lastEditEvent();
    expect(event?.tool).toBe("add_clip");
    expect(event?.actor).toBe("director");
    expect(event?.affectedClipIds).toEqual(allClips().map((clip) => clip.id));
  });

  it("attributes a user undo of a director edit", async () => {
    await executeTool("add_clip", { asset_id: "asset-1" }, { actor: "director" });
    // A keyboard undo does not go through the tool registry.
    useProjectStore.getState().undo();

    const undo = lastEditEvent();
    expect(undo?.tool).toBe("undo");
    expect(undo?.actor).toBe("user");
    expect(undo?.reverted?.tool).toBe("add_clip");
  });

  it("attributes an undo issued by the director to the director", async () => {
    await executeTool("add_clip", { asset_id: "asset-1" });
    await executeTool("undo", {}, { actor: "director" });
    expect(lastEditEvent()?.actor).toBe("director");
  });

  it("does not record read-only or non-editing tools", async () => {
    await executeTool("get_project_state", {});
    expect(lastEditEvent()).toBeNull();

    await executeTool("add_clip", { asset_id: "asset-1" });
    resetTelemetry();
    await executeTool("set_playhead", { time: 3 });
    expect(lastEditEvent()).toBeNull();
  });

  it("records nothing when a tool leaves the cut untouched", async () => {
    await executeTool("add_clip", { asset_id: "asset-1" });
    resetTelemetry();
    // Same volume as before: the snapshot diff is empty.
    const clip = allClips()[0];
    await executeTool("set_clip_properties", { clip_id: clip.id, volume: clip.volume });
    expect(lastEditEvent()).toBeNull();
  });
});

describe("critique_cut", () => {
  beforeEach(() => {
    seed();
    resetTelemetry();
    useProjectStore.getState().setPlayheadPosition(0);
  });

  it("returns a review artifact whose steps are executable", async () => {
    const outcome = await executeTool("critique_cut", { brief: "a 30 second reel" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.score).toBe(40);
    expect(result.finding_count).toBe(1);

    // The parser the chat uses accepts the same payload.
    const artifacts = extractArtifacts(result);
    expect(artifacts).toHaveLength(1);
    const review = artifacts[0];
    expect(review.kind).toBe("review");
    if (review.kind !== "review") return;
    expect(review.findings[0].severity).toBe("high");
    expect(review.findings[0].at).toEqual({ start: 4, end: 6 });
    expect(review.findings[0].suggestedToolCalls[0].tool).toBe("move_clip");
  });

  it("requires a brief", async () => {
    const outcome = await executeTool("critique_cut", {});
    expect(outcome.ok).toBe(false);
    expect(outcome.ok || outcome.error).toMatch(/brief/);
  });
});

describe("pacing plans (D3)", () => {
  beforeEach(() => {
    seed();
    resetTelemetry();
    useProjectStore.getState().setPlayheadPosition(0);
    // Three 4s shots: two interior cuts, enough to measure a curve.
    for (let index = 0; index < 3; index++) {
      useProjectStore.getState().addClipToTrack("v1", clipData("asset-1", index * 4));
    }
  });

  it("stores the plan and returns a table artifact", async () => {
    const outcome = await executeTool("generate_pacing_plan", { brief: "a hype reel" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.arc).toBe("calm → build → peak");
    expect(result.scenes).toBe(2);
    const artifacts = result.artifacts as Record<string, unknown>[];
    expect(artifacts[0].kind).toBe("table");
    expect((artifacts[0].rows as unknown[]).length).toBe(2);

    // The plan lives on the project so the map and critique can use it.
    expect(useProjectStore.getState().pacingPlan?.arc).toBe("calm → build → peak");
  });

  it("puts the measured and planned curves on the timeline map", async () => {
    await executeTool("generate_pacing_plan", { brief: "a hype reel" });

    const outcome = await executeTool("get_timeline_map", {});
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.pacing_plan_arc).toBe("calm → build → peak");

    const artifacts = result.artifacts as Record<string, unknown>[];
    const map = artifacts[0];
    const intensity = map.intensity as Array<{ t: number; v: number }>;
    expect(intensity.length).toBeGreaterThan(0);
    expect(intensity.every((point) => point.v >= 0 && point.v <= 1)).toBe(true);
    expect((map.plannedIntensity as unknown[]).length).toBe(2);
  });

  it("omits the curves when intensity is turned off", async () => {
    const outcome = await executeTool("get_timeline_map", { include_intensity: false });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const map = (outcome.result as Record<string, unknown>).artifacts as Record<string, unknown>[];
    expect(map[0].intensity).toBeUndefined();
  });
});

describe("critique frames (D2)", () => {
  beforeEach(() => {
    seed();
    resetTelemetry();
    useProjectStore.getState().setPlayheadPosition(0);
    (invoke as unknown as jest.Mock).mockClear();
  });

  it("captures a contact sheet per sampled clip when include_frames is set", async () => {
    useProjectStore.getState().addClipToTrack("v1", clipData("asset-1", 0));

    const outcome = await executeTool("critique_cut", {
      brief: "a 30 second reel",
      include_frames: true,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const calls = (invoke as unknown as jest.Mock).mock.calls;
    const sheets = calls.filter(([command]) => command === "contact_sheet");
    expect(sheets).toHaveLength(1);

    const critique = calls.find(([command]) => command === "critique_cut");
    expect((critique?.[1] as { imagePaths?: string[] }).imagePaths).toEqual([
      "C:/cache/frames/sheet.jpg",
    ]);

    // The stills come back to the chat along with the findings.
    const artifacts = extractArtifacts(outcome.result);
    expect(artifacts.some((artifact) => artifact.kind === "image")).toBe(true);
  });

  it("does not capture frames for a text-only review", async () => {
    useProjectStore.getState().addClipToTrack("v1", clipData("asset-1", 0));
    await executeTool("critique_cut", { brief: "a 30 second reel" });

    const calls = (invoke as unknown as jest.Mock).mock.calls;
    expect(calls.filter(([command]) => command === "contact_sheet")).toHaveLength(0);
  });

  it("samples head, middle and tail for a longer cut", async () => {
    for (let index = 0; index < 5; index++) {
      useProjectStore.getState().addClipToTrack("v1", clipData("asset-1", index * 5));
    }
    await executeTool("critique_cut", { brief: "reel", include_frames: true });

    const calls = (invoke as unknown as jest.Mock).mock.calls;
    expect(calls.filter(([command]) => command === "contact_sheet")).toHaveLength(3);
  });

  it("carries measured pacing into the review context", async () => {
    useProjectStore.getState().addClipToTrack("v1", clipData("asset-1", 0));
    useProjectStore.getState().setPacingPlan({
      arc: "calm → peak",
      curve: [
        { t: 0, v: 0.2 },
        { t: 2, v: 0.9 },
      ],
      scenes: [],
    });

    await executeTool("critique_cut", { brief: "reel" });
    const calls = (invoke as unknown as jest.Mock).mock.calls;
    const critique = calls.find(([command]) => command === "critique_cut");
    const context = JSON.parse(
      (critique?.[1] as { projectContext: string }).projectContext,
    ) as Record<string, unknown>;

    expect(context.pacing_plan).not.toBeNull();
    expect((context.pacing_measured as unknown[]).length).toBeGreaterThan(0);
    expect(Array.isArray(context.pacing_deviation)).toBe(true);
  });
});

describe("beat matching (P2)", () => {
  beforeEach(() => {
    seed();
    resetTelemetry();
    useProjectStore.getState().setPlayheadPosition(0);
  });

  /** Two 3.7s clips starting at 0 and 3.7 — both cuts sit off the 4s beat grid. */
  const seedOffBeat = () => {
    useProjectStore.getState().addClipToTrack("v1", {
      ...clipData("asset-1", 0),
      duration: 3.7,
    });
    useProjectStore.getState().addClipToTrack("v1", {
      ...clipData("asset-1", 3.7),
      duration: 3.7,
    });
  };

  const trackClips = () =>
    [
      ...(useProjectStore.getState().timeline.tracks.find((track) => track.id === "v1")
        ?.clips ?? []),
    ].sort((a, b) => a.startTime - b.startTime);

  it("proposes without touching the timeline by default", async () => {
    seedOffBeat();
    const before = trackClips().map((clip) => [clip.startTime, clip.duration]);

    const outcome = await executeTool("beat_match", { asset_id: "asset-1" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.applied).toBe(false);
    expect(result.beats).toBe(5);
    // The first cut can reach the 4s beat; the second is too far from 8s.
    expect(result.movable).toBe(1);

    const artifacts = result.artifacts as Record<string, unknown>[];
    expect(artifacts[0].kind).toBe("table");
    expect((artifacts[0].rows as unknown[]).length).toBe(2);

    // Nothing moved.
    expect(trackClips().map((clip) => [clip.startTime, clip.duration])).toEqual(before);
  });

  it("applies the trims and keeps the track gap-free", async () => {
    seedOffBeat();
    const outcome = await executeTool("beat_match", {
      asset_id: "asset-1",
      apply: true,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const result = outcome.result as Record<string, unknown>;
    expect(result.applied).toBe(true);
    expect(result.moved).toBeGreaterThan(0);
    expect(result.failures).toEqual([]);

    const [first, second] = trackClips();
    // The first cut now lands on the 4s beat…
    expect(first.startTime + first.duration).toBeCloseTo(4, 2);
    // …and the second clip follows it instead of leaving a gap.
    expect(second.startTime).toBeCloseTo(first.startTime + first.duration, 2);
  });

  it("is one undo step", async () => {
    seedOffBeat();
    await executeTool("beat_match", { asset_id: "asset-1", apply: true });
    expect(trackClips()[0].duration).toBeCloseTo(4, 2);

    useProjectStore.getState().undo();
    expect(trackClips()[0].duration).toBeCloseTo(3.7, 2);
    expect(trackClips()[1].startTime).toBeCloseTo(3.7, 2);
  });

  it("refuses a track with a single clip", async () => {
    useProjectStore.getState().addClipToTrack("v1", clipData("asset-1", 0));
    const outcome = await executeTool("beat_match", { asset_id: "asset-1" });
    expect(outcome.ok).toBe(false);
    expect(outcome.ok || outcome.error).toMatch(/two clips/);
  });

  it("reports when no beats were detected", async () => {
    seedOffBeat();
    (invoke as unknown as jest.Mock).mockImplementationOnce(async () => ({
      bpm: null,
      beats: [],
    }));
    const outcome = await executeTool("beat_match", { asset_id: "asset-1" });
    expect(outcome.ok).toBe(false);
    expect(outcome.ok || outcome.error).toMatch(/no beats/);
  });
});
