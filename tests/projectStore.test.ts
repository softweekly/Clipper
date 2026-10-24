import { useProjectStore } from "../src/store/projectStore";

describe("ProjectStore", () => {
  beforeEach(() => {
    useProjectStore.setState({
      id: "project-1",
      name: "Untitled Project",
      resolution: { width: 1920, height: 1080, fps: 30 },
      timeline: {
        tracks: [
          { id: "v1", type: "video", clips: [] },
          { id: "v2", type: "video", clips: [] },
          { id: "a1", type: "audio", clips: [] },
        ],
        duration: 0,
      },
      mediaBin: [],
      captions: [],
      playheadPosition: 0,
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
      effects: [],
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
      effects: [],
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
      effects: [],
    });

    const clipId = useProjectStore.getState().timeline.tracks[0].clips[0].id;
    useProjectStore.getState().updateClipDuration(clipId, 12);

    const state = useProjectStore.getState();
    expect(state.timeline.tracks[0].clips[0].duration).toBe(12);
    expect(state.timeline.duration).toBeCloseTo(12);
  });

  it("supports functional playhead updates", () => {
    useProjectStore.getState().setPlayheadPosition(10);
    useProjectStore.getState().setPlayheadPosition((prev) => prev + 5);
    expect(useProjectStore.getState().playheadPosition).toBe(15);
  });
});
