import {
  beginHistoryTransaction,
  endHistoryTransaction,
  useProjectStore,
} from "../src/store/projectStore";

describe("ProjectStore", () => {
  beforeEach(() => {
    useProjectStore.setState({
      id: "project-1",
      name: "Untitled Project",
      resolution: { width: 1920, height: 1080, fps: 30 },
      timeline: {
        tracks: [
          { id: "v1", type: "video", clips: [], volume: 1 },
          { id: "v2", type: "video", clips: [], volume: 1 },
          { id: "a1", type: "audio", clips: [], volume: 1 },
          { id: "c1", type: "caption", clips: [], volume: 1 },
        ],
        duration: 0,
      },
      mediaBin: [],
      captions: [],
      transitions: [],
      masterVolume: 1,
      playheadPosition: 0,
      _history: [{ name: "Untitled Project", timeline: { tracks: [
        { id: "v1", type: "video", clips: [], volume: 1 },
        { id: "v2", type: "video", clips: [], volume: 1 },
        { id: "a1", type: "audio", clips: [], volume: 1 },
        { id: "c1", type: "caption", clips: [], volume: 1 },
      ], duration: 0 }, mediaBin: [], referenceBank: [], captions: [], transitions: [] }],
      _historyIndex: 0,
      canUndo: false,
      canRedo: false,
    });
  });

  it("adds an asset", () => {
    const asset = {
      id: "a1",
      path: "/tmp/video.mp4",
      name: "video.mp4",
      duration: 10,
      type: "video" as const,
      resolution: { width: 1920, height: 1080 },
    };

    useProjectStore.getState().addAsset(asset);
    expect(useProjectStore.getState().mediaBin).toContainEqual(asset);
  });

  it("adds a clip and updates duration", () => {
    useProjectStore.getState().addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const state = useProjectStore.getState();
    expect(state.timeline.tracks[0].clips).toHaveLength(1);
    expect(state.timeline.duration).toBeCloseTo(5);
  });

  it("moves a clip and keeps duration", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    useProjectStore.getState().moveClip(clipId, 10);

    const state = useProjectStore.getState();
    expect(state.timeline.tracks[0].clips[0].startTime).toBe(10);
    expect(state.timeline.duration).toBeCloseTo(15);
  });

  it("updates clip duration and timeline duration", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    useProjectStore.getState().updateClipDuration(clipId, 12);

    const state = useProjectStore.getState();
    expect(state.timeline.tracks[0].clips[0].duration).toBe(12);
    expect(state.timeline.duration).toBeCloseTo(12);
  });

  it("loads a project", () => {
    const project = {
      id: "loaded-1",
      name: "Loaded Project",
      resolution: { width: 1280, height: 720, fps: 24 },
      timeline: {
        tracks: [
          {
            id: "v1",
            type: "video" as const,
            volume: 1,
            clips: [
              {
                id: "clip-loaded",
                assetId: "asset-loaded",
                startTime: 2,
                duration: 8,
                offset: 0,
                layer: 0,
                effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
              },
            ],
          },
          { id: "a1", type: "audio" as const, volume: 1, clips: [] },
        ],
        duration: 0,
      },
      mediaBin: [],
      referenceBank: [],
      captions: [],
      transitions: [],
      masterVolume: 1,
    };

    useProjectStore.getState().loadProject(project);
    const state = useProjectStore.getState();
    expect(state.name).toBe("Loaded Project");
    expect(state.resolution.fps).toBe(24);
    expect(state.timeline.tracks[0].clips[0].startTime).toBe(2);
    expect(state.timeline.duration).toBeCloseTo(10);
  });

  it("updates clip effects", () => {
    useProjectStore.getState().addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    useProjectStore.getState().updateClipEffects(clipId, {
      id: "brightness",
      type: "color",
      params: { value: 150 },
      enabled: true,
    });

    const clip = useProjectStore.getState().timeline.tracks[0].clips[0];
    expect(clip.effects).toHaveLength(1);
    expect(clip.effects[0].params.value).toBe(150);
  });

  it("splits a clip at the playhead", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 2,
      duration: 8,
      offset: 1,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    useProjectStore.getState().splitClip(clipId, 5);

    const clips = useProjectStore.getState().timeline.tracks[0].clips;
    expect(clips).toHaveLength(2);
    expect(clips[0].startTime).toBe(2);
    expect(clips[0].duration).toBeCloseTo(3);
    expect(clips[0].offset).toBe(1);
    expect(clips[1].startTime).toBe(5);
    expect(clips[1].duration).toBeCloseTo(5);
    expect(clips[1].offset).toBe(4);
  });

  it("does not split outside a clip", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    useProjectStore.getState().splitClip(clipId, 10);

    expect(useProjectStore.getState().timeline.tracks[0].clips).toHaveLength(1);
  });

  it("supports undo and redo", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    expect(useProjectStore.getState().timeline.tracks[0].clips).toHaveLength(1);
    expect(useProjectStore.getState().canUndo).toBe(true);

    useProjectStore.getState().undo();
    expect(useProjectStore.getState().timeline.tracks[0].clips).toHaveLength(0);
    expect(useProjectStore.getState().canRedo).toBe(true);

    useProjectStore.getState().redo();
    expect(useProjectStore.getState().timeline.tracks[0].clips).toHaveLength(1);
  });

  it("truncates redo history on new action", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    useProjectStore.getState().undo();
    expect(useProjectStore.getState().canRedo).toBe(true);

    store.addClipToTrack("v1", {
      assetId: "a2",
      startTime: 0,
      duration: 3,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });
    expect(useProjectStore.getState().canRedo).toBe(false);
  });

  it("adds and removes volume keyframes", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    store.setClipKeyframe(clipId, "volume", { time: 0, value: 0, interpolation: "linear" });
    store.setClipKeyframe(clipId, "volume", { time: 2, value: 1, interpolation: "linear" });

    const keyframes = useProjectStore.getState().timeline.tracks[0].clips[0].keyframes.volume;
    expect(keyframes).toHaveLength(2);
    expect(keyframes?.[0].value).toBe(0);
    expect(keyframes?.[1].value).toBe(1);

    store.removeClipKeyframe(clipId, "volume", 0);
    expect(useProjectStore.getState().timeline.tracks[0].clips[0].keyframes.volume).toHaveLength(1);
  });

  it("applies volume fade preset", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 0.8, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    store.applyClipAudioPreset(clipId, "fadeIn");

    const keyframes = useProjectStore.getState().timeline.tracks[0].clips[0].keyframes.volume;
    expect(keyframes?.[0].value).toBe(0);
    expect(keyframes?.[keyframes.length - 1].value).toBe(0.8);
  });

  it("updates clip speed and clamps to range", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    store.updateClipSpeed(clipId, 2);
    expect(useProjectStore.getState().timeline.tracks[0].clips[0].speed).toBe(2);

    store.updateClipSpeed(clipId, 100);
    expect(useProjectStore.getState().timeline.tracks[0].clips[0].speed).toBe(8);

    store.updateClipSpeed(clipId, 0);
    expect(useProjectStore.getState().timeline.tracks[0].clips[0].speed).toBe(0.125);
  });

  it("accounts for speed when splitting a clip", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 10,
      offset: 0,
      layer: 0,
      speed: 2,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    store.splitClip(clipId, 5);

    const clips = useProjectStore.getState().timeline.tracks[0].clips;
    expect(clips).toHaveLength(2);
    expect(clips[0].duration).toBeCloseTo(5);
    expect(clips[0].offset).toBe(0);
    expect(clips[1].duration).toBeCloseTo(5);
    expect(clips[1].offset).toBe(10); // 5 timeline seconds * speed 2
    expect(clips[1].speed).toBe(2);
  });

  it("applies normalize audio filter", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    store.applyClipAudioPreset(clipId, "normalize");

    const effects = useProjectStore.getState().timeline.tracks[0].clips[0].effects;
    expect(effects.some((e) => e.id === "audio-normalize" && e.enabled)).toBe(true);
  });

  it("groups selected clips and moves them together", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });
    store.addClipToTrack("v1", {
      assetId: "a2",
      startTime: 10,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clips = useProjectStore.getState().timeline.tracks[0].clips;
    store.selectClip(clips[0].id);
    store.selectClip(clips[1].id, true);
    store.groupSelected();

    const grouped = useProjectStore.getState().timeline.tracks[0].clips;
    expect(grouped[0].groupId).toBeDefined();
    expect(grouped[1].groupId).toBe(grouped[0].groupId);

    store.moveClip(grouped[0].id, 3);
    expect(useProjectStore.getState().timeline.tracks[0].clips[0].startTime).toBe(3);
    expect(useProjectStore.getState().timeline.tracks[0].clips[1].startTime).toBe(13);
  });

  it("ungroups clips", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });
    store.addClipToTrack("v1", {
      assetId: "a2",
      startTime: 10,
      duration: 5,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clips = useProjectStore.getState().timeline.tracks[0].clips;
    store.selectClip(clips[0].id);
    store.selectClip(clips[1].id, true);
    store.groupSelected();

    const groupId = useProjectStore.getState().timeline.tracks[0].clips[0].groupId;
    expect(groupId).toBeDefined();
    store.ungroup(groupId as string);

    expect(useProjectStore.getState().timeline.tracks[0].clips[0].groupId).toBeUndefined();
    expect(useProjectStore.getState().timeline.tracks[0].clips[1].groupId).toBeUndefined();
  });



  it("tracks locked, visible, muted, and solo state", () => {
    const store = useProjectStore.getState();
    store.setTrackLocked("v1", true);
    store.setTrackMuted("a1", true);
    store.setTrackSolo("a1", true);
    store.setTrackVisible("v2", false);

    const tracks = useProjectStore.getState().timeline.tracks;
    expect(tracks.find((t) => t.id === "v1")?.locked).toBe(true);
    expect(tracks.find((t) => t.id === "a1")?.muted).toBe(true);
    expect(tracks.find((t) => t.id === "a1")?.solo).toBe(true);
    expect(tracks.find((t) => t.id === "v2")?.visible).toBe(false);
  });

  it("loads project with default track state", () => {
    const project = {
      id: "loaded-1",
      name: "Loaded Project",
      resolution: { width: 1280, height: 720, fps: 24 },
      timeline: {
        tracks: [
          {
            id: "v1",
            type: "video" as const,
            volume: 1,
            clips: [
              {
                id: "clip-loaded",
                assetId: "asset-loaded",
                startTime: 2,
                duration: 8,
                offset: 0,
                layer: 0,
                effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
              },
            ],
          },
          { id: "a1", type: "audio" as const, volume: 1, clips: [] },
        ],
        duration: 0,
      },
      mediaBin: [],
      referenceBank: [],
      captions: [],
      transitions: [],
      masterVolume: 1,
    };

    useProjectStore.getState().loadProject(project);
    const tracks = useProjectStore.getState().timeline.tracks;
    expect(tracks[0].visible).toBe(true);
    expect(tracks[0].locked).toBe(false);
    expect(tracks[1].muted).toBe(false);
    expect(tracks[1].solo).toBe(false);
  });
  it("clears groupId when splitting a grouped clip", () => {
    const store = useProjectStore.getState();
    store.addClipToTrack("v1", {
      assetId: "a1",
      startTime: 0,
      duration: 10,
      offset: 0,
      layer: 0,
      effects: [], keyframes: {}, opacity: 1, volume: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    store.updateClip(clipId, { groupId: "g1" });
    store.splitClip(clipId, 5);

    const clips = useProjectStore.getState().timeline.tracks[0].clips;
    expect(clips).toHaveLength(2);
    expect(clips[0].groupId).toBeUndefined();
    expect(clips[1].groupId).toBeUndefined();
  });
});

describe("history granularity", () => {
  const clipData = {
    assetId: "a1",
    startTime: 0,
    duration: 4,
    offset: 0,
    layer: 0,
    effects: [] as never[],
    opacity: 1,
    volume: 1,
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    keyframes: {},
  };

  beforeEach(() => {
    const store = useProjectStore.getState();
    store.resetProject();
    store.addClipToTrack("v1", clipData);
  });

  const clipId = () =>
    useProjectStore.getState().timeline.tracks[0].clips[0].id?? null;

  it("collapses a whole drag into one undo step", () => {
    const id = clipId();
    const before = useProjectStore.getState()._history.length;

    beginHistoryTransaction(`drag:${id}`);
    for (let step = 1; step <= 40; step += 1) {
      useProjectStore.getState().moveClip(id, step * 0.1);
    }
    endHistoryTransaction();

    expect(useProjectStore.getState()._history.length - before).toBe(1);

    // One undo restores the position from before the drag, not one mouse step.
    useProjectStore.getState().undo();
    expect(useProjectStore.getState().timeline.tracks[0].clips[0].startTime).toBe(0);
  });

  it("keeps two separate drags as two undo steps", () => {
    const id = clipId();

    beginHistoryTransaction(`drag:${id}`);
    useProjectStore.getState().moveClip(id, 1);
    useProjectStore.getState().moveClip(id, 2);
    endHistoryTransaction();

    beginHistoryTransaction(`drag:${id}`);
    useProjectStore.getState().moveClip(id, 3);
    endHistoryTransaction();

    useProjectStore.getState().undo();
    expect(useProjectStore.getState().timeline.tracks[0].clips[0].startTime).toBe(2);

    useProjectStore.getState().undo();
    expect(useProjectStore.getState().timeline.tracks[0].clips[0].startTime).toBe(0);
  });

  it("collapses a slider drag into one undo step without an explicit transaction", () => {
    const id = clipId();
    const before = useProjectStore.getState()._history.length;

    for (let step = 0; step <= 20; step += 1) {
      useProjectStore.getState().updateClipOpacity(id, 1 - step * 0.01);
    }

    expect(useProjectStore.getState()._history.length - before).toBe(1);

    useProjectStore.getState().undo();
    expect(useProjectStore.getState().timeline.tracks[0].clips[0].opacity).toBe(1);
  });

  it("does not record a click that does not move the clip", () => {
    const id = clipId();
    const before = useProjectStore.getState()._history.length;

    useProjectStore.getState().moveClip(id, 0);
    useProjectStore.getState().updateClipOpacity(id, 1);
    useProjectStore.getState().updateClipVolume(id, 1);

    expect(useProjectStore.getState()._history.length).toBe(before);
  });

  it("keeps discrete edits separate", () => {
    const id = clipId();
    const before = useProjectStore.getState()._history.length;

    useProjectStore.getState().splitClip(id, 2);
    useProjectStore.getState().addClipToTrack("v2", { ...clipData, assetId: "a2" });

    // Split and add are different actions, even inside the coalescing window.
    expect(useProjectStore.getState()._history.length - before).toBe(2);
  });

  it("stops at the oldest entry", () => {
    const store = useProjectStore.getState();
    store.resetProject();
    for (let i = 0; i < 80; i += 1) {
      useProjectStore.getState().addAsset({
        id: `asset-${i}`,
        path: `C:/clip-${i}.mp4`,
        name: `clip-${i}.mp4`,
        duration: 5,
        type: "video",
      });
    }
    expect(useProjectStore.getState().canUndo).toBe(true);
    expect(useProjectStore.getState()._history.length).toBeLessThanOrEqual(50);
  });

  it("adds, updates, and removes references", () => {
    useProjectStore.getState().resetProject();
    const reference = {
      id: "ref-1",
      name: "Host",
      kind: "style" as const,
      description: "A young woman with sunglasses",
    };

    useProjectStore.getState().addReference(reference);
    expect(useProjectStore.getState().referenceBank).toHaveLength(1);
    expect(useProjectStore.getState().referenceBank[0].name).toBe("Host");

    useProjectStore.getState().updateReference("ref-1", { description: "Updated description" });
    expect(useProjectStore.getState().referenceBank[0].description).toBe("Updated description");

    useProjectStore.getState().removeReference("ref-1");
    expect(useProjectStore.getState().referenceBank).toHaveLength(0);
  });

  it("undoes reference changes", () => {
    useProjectStore.getState().resetProject();
    const reference = {
      id: "ref-2",
      kind: "style" as const,
      description: "Cinematic color grade",
    };

    useProjectStore.getState().addReference(reference);
    expect(useProjectStore.getState().referenceBank).toHaveLength(1);

    useProjectStore.getState().undo();
    expect(useProjectStore.getState().referenceBank).toHaveLength(0);

    useProjectStore.getState().redo();
    expect(useProjectStore.getState().referenceBank).toHaveLength(1);
  });

  it("replaces a clip's voice with a cloned audio clip and restores it", () => {
    useProjectStore.getState().addClipToTrack("v1", {
      assetId: "a1",
      startTime: 2,
      duration: 4,
      offset: 0.5,
      layer: 0,
      effects: [],
      keyframes: {},
      opacity: 1,
      volume: 0.8,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    });
    const clipId = useProjectStore.getState().timeline.tracks[0].clips.at(-1)!.id;
    expect(useProjectStore.getState().timeline.tracks[0].clips.at(-1)!.volume).toBe(0.8);

    const voiceAsset = {
      id: "voice-asset",
      path: "/tmp/voice.mp3",
      name: "voice.mp3",
      duration: 4,
      type: "audio" as const,
    };
    useProjectStore.getState().addAsset(voiceAsset);
    useProjectStore.getState().replaceClipVoice(clipId, {
      assetId: voiceAsset.id,
      voiceId: "voice-1",
      voiceName: "My Clone",
      duration: 4,
    });

    const replacedState = useProjectStore.getState();
    const sourceClip = replacedState.timeline.tracks
      .flatMap((track) => track.clips)
      .find((clip) => clip.id === clipId)!;
    expect(sourceClip.volume).toBe(0);
    expect(sourceClip.voiceReplacement?.voiceName).toBe("My Clone");
    expect(sourceClip.voiceReplacement?.originalVolume).toBe(0.8);

    const voiceTrack = replacedState.timeline.tracks.find(
      (track) => track.id === "voice-replacements",
    )!;
    expect(voiceTrack.clips).toHaveLength(1);
    expect(voiceTrack.clips[0].assetId).toBe(voiceAsset.id);
    expect(voiceTrack.clips[0].startTime).toBe(2);
    expect(voiceTrack.clips[0].duration).toBe(4);
    expect(sourceClip.groupId).toBe(voiceTrack.clips[0].groupId);

    useProjectStore.getState().restoreClipVoice(clipId);
    const restoredState = useProjectStore.getState();
    const restoredClip = restoredState.timeline.tracks
      .flatMap((track) => track.clips)
      .find((clip) => clip.id === clipId)!;
    expect(restoredClip.volume).toBe(0.8);
    expect(restoredClip.voiceReplacement).toBeUndefined();
    expect(
      restoredState.timeline.tracks.some((track) => track.id === "voice-replacements"),
    ).toBe(false);
  });
});

describe("speed curve store actions", () => {
  const clipData = {
    assetId: "a1",
    startTime: 0,
    duration: 8,
    offset: 0,
    layer: 0,
    effects: [] as never[],
    opacity: 1,
    volume: 1,
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    keyframes: {},
  };

  const clip = () => useProjectStore.getState().timeline.tracks[0].clips[0];

  beforeEach(() => {
    const store = useProjectStore.getState();
    store.resetProject();
    store.addClipToTrack("v1", clipData);
  });

  it("sets a curve and normalises it to the clip duration", () => {
    const id = clip().id;
    useProjectStore.getState().setClipSpeedCurve(id, {
      points: [
        { time: 2, speed: 0.5, interpolation: "linear" },
        { time: 6, speed: 2, interpolation: "linear" },
      ],
    });
    const points = clip().speedCurve?.points ?? [];
    expect(points[0].time).toBe(0);
    expect(points[points.length - 1].time).toBe(8);
    // Ends inherit the nearest point's speed.
    expect(points[0].speed).toBe(0.5);
    expect(points[points.length - 1].speed).toBe(2);
  });

  it("clears the curve", () => {
    const id = clip().id;
    useProjectStore.getState().setClipSpeedCurve(id, {
      points: [
        { time: 0, speed: 1, interpolation: "linear" },
        { time: 8, speed: 2, interpolation: "linear" },
      ],
    });
    useProjectStore.getState().setClipSpeedCurve(id, null);
    expect(clip().speedCurve).toBeUndefined();
  });

  it("upserts a point by replacing the one at the same time", () => {
    const id = clip().id;
    useProjectStore.getState().setClipSpeedCurve(id, {
      points: [
        { time: 0, speed: 1, interpolation: "linear" },
        { time: 4, speed: 1, interpolation: "linear" },
        { time: 8, speed: 1, interpolation: "linear" },
      ],
    });
    useProjectStore.getState().upsertClipSpeedPoint(id, {
      time: 4,
      speed: 3,
      interpolation: "hold",
    });
    const points = clip().speedCurve?.points ?? [];
    expect(points).toHaveLength(3);
    expect(points.find((point) => point.time === 4)?.speed).toBe(3);
  });

  it("seeds a curve from the clip speed when none exists", () => {
    const id = clip().id;
    useProjectStore.getState().updateClipSpeed(id, 1.5);
    useProjectStore.getState().upsertClipSpeedPoint(id, {
      time: 4,
      speed: 4,
      interpolation: "linear",
    });
    const points = clip().speedCurve?.points ?? [];
    expect(points[0].speed).toBe(1.5);
    expect(points[points.length - 1].speed).toBe(1.5);
  });

  it("refuses to remove below two points", () => {
    const id = clip().id;
    useProjectStore.getState().setClipSpeedCurve(id, {
      points: [
        { time: 0, speed: 1, interpolation: "linear" },
        { time: 8, speed: 2, interpolation: "linear" },
      ],
    });
    useProjectStore.getState().removeClipSpeedPoint(id, 0);
    expect(clip().speedCurve?.points.length).toBeGreaterThanOrEqual(2);
  });

  it("collapses a whole curve drag into one undo step", () => {
    const id = clip().id;
    useProjectStore.getState().setClipSpeedCurve(id, {
      points: [
        { time: 0, speed: 1, interpolation: "linear" },
        { time: 8, speed: 1, interpolation: "linear" },
      ],
    });

    beginHistoryTransaction(`speed-curve:${id}`);
    for (let step = 1; step <= 10; step += 1) {
      useProjectStore.getState().setClipSpeedCurve(id, {
        points: [
          { time: 0, speed: 1, interpolation: "linear" },
          { time: 8, speed: 1 + step * 0.1, interpolation: "linear" },
        ],
      });
    }
    endHistoryTransaction();
    expect(clip().speedCurve?.points.at(-1)?.speed).toBeCloseTo(2);

    // One undo must land back on the pre-drag value, not on step 9 of 10.
    useProjectStore.getState().undo();
    expect(clip().speedCurve?.points.at(-1)?.speed).toBe(1);
  });
});
