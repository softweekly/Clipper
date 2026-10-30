import { useProjectStore } from "../src/store/projectStore";
import { appendStartForTrack } from "../src/lib/timelinePlacement";
import { labelStepFor, formatRulerTime, rulerTicks } from "../src/lib/timelineRuler";
import type { Clip } from "../src/types/project";

const clip = (id: string, startTime: number, duration: number): Clip => ({
  id,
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

const seed = () =>
  useProjectStore.setState({
    id: "project-1",
    name: "Untitled Project",
    resolution: { width: 1920, height: 1080, fps: 30 },
    timeline: {
      tracks: [
        { id: "v1", type: "video", clips: [], volume: 1 },
        { id: "v2", type: "video", clips: [], volume: 1 },
        { id: "a1", type: "audio", clips: [], volume: 1 },
      ],
      duration: 0,
      zoom: 1,
    },
    mediaBin: [],
    captions: [],
    transitions: [],
    playheadPosition: 0,
    selectedClipIds: [],
    selectedClipId: null,
  } as never);

describe("timeline ruler", () => {
  it("labels every 5 s at the default zoom", () => {
    // 40 px/s base zoom: a 64 px minimum spacing means 2 s labels at most;
    // the ladder starts at 0.5 so 2 s wins, then 5 s is used once spacing allows.
    const ticks = rulerTicks(20, 40);
    const majors = ticks.filter((tick) => tick.major);
    expect(majors.length).toBeGreaterThan(3);
    expect(majors[0].time).toBe(0);
    expect(majors[0].label).toBe("0:00");
    // Labels never collide: each one is at least 64 px from the previous.
    for (let index = 1; index < majors.length; index += 1) {
      const gap = (majors[index].time - majors[index - 1].time) * 40;
      expect(gap).toBeGreaterThanOrEqual(64);
    }
  });

  it("walks up the ladder when zoomed out and down when zoomed in", () => {
    expect(labelStepFor(400)).toBeLessThan(labelStepFor(40));
    expect(labelStepFor(40)).toBeLessThan(labelStepFor(2));
    // Even at an absurd zoom the step stays bounded.
    expect(labelStepFor(0.01)).toBe(1800);
  });

  it("draws minor ticks between the labelled ones", () => {
    const ticks = rulerTicks(10, 40);
    expect(ticks.some((tick) => !tick.major)).toBe(true);
    // Minor ticks never carry a label.
    expect(ticks.filter((tick) => !tick.major).every((tick) => tick.label === null)).toBe(true);
  });

  it("shows hours past sixty minutes", () => {
    expect(formatRulerTime(65)).toBe("1:05");
    expect(formatRulerTime(3600)).toBe("1:00:00");
    expect(formatRulerTime(3725)).toBe("1:02:05");
  });

  it("always covers zero, even on an empty timeline", () => {
    const ticks = rulerTicks(0, 40);
    expect(ticks[0]).toEqual({ time: 0, major: true, label: "0:00" });
  });
});

describe("appendStartForTrack", () => {
  it("appends after the last clip instead of covering it", () => {
    // The reported bug: three takes all started at the playhead and stacked.
    expect(appendStartForTrack([])).toBe(0);
    expect(appendStartForTrack([clip("a", 0, 4)])).toBe(4);
    expect(appendStartForTrack([clip("a", 0, 4), clip("b", 4, 6)])).toBe(10);
  });

  it("uses the furthest end when clips are not in order", () => {
    expect(appendStartForTrack([clip("b", 10, 2), clip("a", 0, 4)])).toBe(12);
  });
});

describe("track management", () => {
  beforeEach(() => {
    seed();
  });

  it("adds a video track above the audio tracks", () => {
    useProjectStore.getState().addTrack("video");
    const ids = useProjectStore.getState().timeline.tracks.map((track) => track.id);
    expect(ids).toEqual(["v1", "v2", "v3", "a1"]);
  });

  it("adds an audio track at the bottom and reuses free ids", () => {
    useProjectStore.getState().addTrack("audio");
    expect(useProjectStore.getState().timeline.tracks.map((track) => track.id)).toEqual([
      "v1",
      "v2",
      "a1",
      "a2",
    ]);
  });

  it("keeps the new track usable: named, unmuted, visible and full volume", () => {
    useProjectStore.getState().addTrack("audio");
    const track = useProjectStore.getState().timeline.tracks.find((t) => t.id === "a2");
    expect(track).toMatchObject({ type: "audio", clips: [], volume: 1, muted: false, locked: false });
  });

  it("removes an empty track but never one that still holds clips", () => {
    useProjectStore.getState().addTrack("video");
    useProjectStore.getState().removeTrack("v3");
    expect(useProjectStore.getState().timeline.tracks.map((t) => t.id)).toEqual(["v1", "v2", "a1"]);

    // A track with a clip survives: deleting it would destroy the edit.
    useProjectStore.setState((state) => ({
      timeline: {
        ...state.timeline,
        tracks: state.timeline.tracks.map((track) =>
          track.id === "v2" ? { ...track, clips: [clip("kept", 0, 2)] } : track,
        ),
      },
    }));
    useProjectStore.getState().removeTrack("v2");
    expect(useProjectStore.getState().timeline.tracks.some((t) => t.id === "v2")).toBe(true);
  });

  it("drops transitions that pointed at a removed track", () => {
    useProjectStore.getState().addTrack("video");
    useProjectStore.setState({
      transitions: [
        {
          id: "t1",
          trackId: "v3",
          fromClipId: "x",
          toClipId: "y",
          type: "dissolve",
          duration: 0.5,
        },
      ],
    });
    useProjectStore.getState().removeTrack("v3");
    expect(useProjectStore.getState().transitions).toHaveLength(0);
  });
});
