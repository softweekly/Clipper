import { useProjectStore } from "../src/store/projectStore";

const makeClip = (startTime: number, duration: number, offset = 0) => ({
  assetId: "asset-1",
  startTime,
  duration,
  offset,
  layer: 0,
  effects: [],
  keyframes: {},
  opacity: 1,
  volume: 1,
  transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
});

describe("professional trim tools", () => {
  beforeEach(() => {
    const emptyTracks = [
      { id: "v1", type: "video" as const, clips: [], volume: 1 },
    ];
    useProjectStore.setState({
      id: "project-1",
      name: "Trim Test",
      resolution: { width: 1920, height: 1080, fps: 30 },
      timeline: { tracks: emptyTracks, duration: 0 },
      mediaBin: [
        {
          id: "asset-1",
          path: "/tmp/source.mp4",
          name: "source.mp4",
          duration: 10,
          type: "video" as const,
          resolution: { width: 1920, height: 1080 },
        },
      ],
      captions: [],
      transitions: [],
      masterVolume: 1,
      playheadPosition: 0,
      _history: [
        {
          name: "Trim Test",
          timeline: { tracks: emptyTracks, duration: 0 },
          mediaBin: [],
          referenceBank: [],
          captions: [],
          transitions: [],
        },
      ],
      _historyIndex: 0,
      canUndo: false,
      canRedo: false,
    });
  });

  const seedTwoClips = () => {
    useProjectStore.getState().addClipToTrack("v1", makeClip(0, 5));
    useProjectStore.getState().addClipToTrack("v1", makeClip(5, 5));
    const clips = useProjectStore.getState().timeline.tracks[0].clips;
    return { a: clips[0], b: clips[1] };
  };

  it("ripple-trims the tail and pulls later clips", () => {
    const { a } = seedTwoClips();
    useProjectStore.getState().rippleTrimClip(a.id, "end", 4);

    const state = useProjectStore.getState();
    const [nextA, nextB] = state.timeline.tracks[0].clips;
    expect(nextA.duration).toBe(4);
    expect(nextB.startTime).toBe(4);
    expect(state.timeline.duration).toBe(9);
  });

  it("ripple-trims the head, moves the in-point and pulls later clips", () => {
    const { a } = seedTwoClips();
    useProjectStore.getState().rippleTrimClip(a.id, "start", 3);

    const state = useProjectStore.getState();
    const [nextA, nextB] = state.timeline.tracks[0].clips;
    expect(nextA.duration).toBe(3);
    expect(nextA.offset).toBe(2);
    expect(nextB.startTime).toBe(3);
    expect(state.timeline.duration).toBe(8);
  });

  it("rolls the cut point between two clips", () => {
    const { a, b } = seedTwoClips();
    useProjectStore.getState().rollTrimClips(a.id, b.id, 1);

    const state = useProjectStore.getState();
    const [nextA, nextB] = state.timeline.tracks[0].clips;
    expect(nextA.duration).toBe(6);
    expect(nextB.startTime).toBe(6);
    expect(nextB.offset).toBe(1);
    expect(nextB.duration).toBe(4);
    expect(state.timeline.duration).toBe(10);
  });

  it("slips the source in-point without moving the clip", () => {
    const { a } = seedTwoClips();
    useProjectStore.getState().slipClip(a.id, 2);

    const state = useProjectStore.getState();
    const [nextA] = state.timeline.tracks[0].clips;
    expect(nextA.offset).toBe(2);
    expect(nextA.startTime).toBe(0);
    expect(nextA.duration).toBe(5);
  });

  it("slides a clip and resizes its neighbour", () => {
    const { a } = seedTwoClips();
    useProjectStore.getState().slideClip(a.id, 1);

    const state = useProjectStore.getState();
    const [nextA, nextB] = state.timeline.tracks[0].clips;
    expect(nextA.startTime).toBe(1);
    expect(nextB.startTime).toBe(6);
    expect(nextB.offset).toBe(1);
    expect(nextB.duration).toBe(4);
    expect(state.timeline.duration).toBe(10);
  });
});
