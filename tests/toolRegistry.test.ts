import { executeTool, missingHandlers, TOOL_HANDLERS } from "../src/services/toolRegistry";
import { toolNames } from "../src/lib/toolSchema";
import { useProjectStore } from "../src/store/projectStore";
import { buildSourceWindows, findTranscriptMatches } from "../src/lib/transcriptSearch";
import type { MediaAsset } from "../src/types/project";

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
});
