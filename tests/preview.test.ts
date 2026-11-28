import {
  EmptyPreviewError,
  buildPreviewPlan,
  sliceClipToRange,
  sliceTracksToRange,
  timelineSignature,
} from "../src/lib/preview";
import type { Clip, MediaAsset, ProjectState, Track } from "../src/types/project";

function clip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: "clip-1",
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
    ...overrides,
  };
}

function asset(overrides: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: "asset-1",
    path: "C:/media/clip.mp4",
    name: "clip.mp4",
    duration: 30,
    type: "video",
    resolution: { width: 1920, height: 1080 },
    ...overrides,
  };
}

function state(overrides: Partial<ProjectState> = {}): ProjectState {
  const videoTrack: Track = { id: "v1", type: "video", clips: [clip()], volume: 1 };
  return {
    id: "p1",
    name: "Test",
    resolution: { width: 1920, height: 1080, fps: 30 },
    timeline: { tracks: [videoTrack], duration: 4 },
    mediaBin: [asset()],
    referenceBank: [],
    captions: [],
    transitions: [],
    masterVolume: 1,
    ...overrides,
  };
}

describe("sliceClipToRange", () => {
  it("trims the head and tail, moving the source offset", () => {
    const sliced = sliceClipToRange(
      clip({ startTime: 2, duration: 4, offset: 10 }),
      3,
      5,
    );
    expect(sliced).not.toBeNull();
    expect(sliced?.startTime).toBe(3);
    expect(sliced?.duration).toBe(2);
    expect(sliced?.offset).toBe(11);
  });

  it("consumes source time through the speed rate", () => {
    const sliced = sliceClipToRange(
      clip({ startTime: 0, duration: 4, offset: 0, speed: 2 }),
      1,
      3,
    );
    expect(sliced?.offset).toBe(2);
    expect(sliced?.duration).toBe(2);
  });

  it("drops keyframes the cut removed and rebases the survivors", () => {
    const sliced = sliceClipToRange(
      clip({
        startTime: 0,
        duration: 4,
        keyframes: {
          opacity: [
            { time: 1, value: 0, interpolation: "linear" },
            { time: 3.5, value: 1, interpolation: "linear" },
          ],
        },
      }),
      1,
      2,
    );
    expect(sliced?.keyframes.opacity).toEqual([
      { time: 0, value: 0, interpolation: "linear" },
    ]);
  });

  it("returns null when the range misses the clip", () => {
    expect(sliceClipToRange(clip({ startTime: 0, duration: 2 }), 5, 8)).toBeNull();
  });

  it("leaves an untouched clip's automation alone", () => {
    const original = clip({ speedRamp: { start: 1, end: 2 } });
    const sliced = sliceClipToRange(original, 0, 10);
    expect(sliced?.speedRamp).toEqual(original.speedRamp);
    expect(sliced?.offset).toBe(original.offset);
    expect(sliced?.duration).toBe(original.duration);
  });
});

describe("sliceTracksToRange", () => {
  it("keeps only the clips that overlap the range", () => {
    const tracks: Track[] = [
      {
        id: "v1",
        type: "video",
        volume: 1,
        clips: [
          clip({ id: "a", startTime: 0, duration: 2 }),
          clip({ id: "b", startTime: 2, duration: 2 }),
          clip({ id: "c", startTime: 8, duration: 2 }),
        ],
      },
    ];
    const sliced = sliceTracksToRange(tracks, 1, 3);
    expect(sliced[0].clips.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(sliced[0].clips[0].startTime).toBe(1);
    expect(sliced[0].clips[0].duration).toBe(1);
    expect(sliced[0].clips[1].startTime).toBe(2);
    expect(sliced[0].clips[1].duration).toBe(1);
  });
});

describe("buildPreviewPlan", () => {
  it("keeps the project aspect ratio inside the width limit", () => {
    const plan = buildPreviewPlan(state(), { maxWidth: 640 });
    expect(plan.width).toBe(640);
    expect(plan.height).toBe(360);
    expect(plan.duration).toBeCloseTo(4, 5);
    expect(plan.segments).toHaveLength(1);
  });

  it("renders only the requested range", () => {
    const plan = buildPreviewPlan(state(), { start: 1, end: 3, maxWidth: 320 });
    expect(plan.range).toEqual({ start: 1, end: 3 });
    expect(plan.duration).toBeCloseTo(2, 5);
    expect(plan.segments[0].layers?.[0].offset).toBe(1);
  });

  it("shifts captions and audio into range-relative time", () => {
    const withAudio = state({
      timeline: {
        duration: 12,
        tracks: [
          { id: "v1", type: "video", clips: [clip({ startTime: 0, duration: 12 })], volume: 1 },
          {
            id: "a1",
            type: "audio",
            volume: 1,
            clips: [
              clip({
                id: "audio-1",
                assetId: "music-1",
                startTime: 5,
                duration: 3,
                offset: 0,
              }),
            ],
          },
        ],
      },
      mediaBin: [asset({ duration: 30 }), asset({ id: "music-1", name: "bed.mp3", type: "audio" })],
      captions: [
        { id: "c1", startTime: 4, endTime: 5, text: "inside", style: {} },
        { id: "c2", startTime: 9, endTime: 10, text: "outside", style: {} },
      ],
    });

    const plan = buildPreviewPlan(withAudio, { start: 4, end: 8, maxWidth: 320 });
    expect(plan.audioClips).toHaveLength(1);
    expect(plan.audioClips[0].start).toBeCloseTo(1, 5);
    expect(plan.captions).toEqual([{ startTime: 0, endTime: 1, text: "inside" }]);
  });

  it("throws when the range holds no footage", () => {
    expect(() => buildPreviewPlan(state(), { start: 10, end: 12 })).toThrow(
      EmptyPreviewError,
    );
  });

  it("is stable across calls and changes when the cut changes", () => {
    const first = buildPreviewPlan(state(), { maxWidth: 640 });
    const second = buildPreviewPlan(state(), { maxWidth: 640 });
    expect(second.signature).toBe(first.signature);

    const moved = state({
      timeline: { duration: 4, tracks: [{ id: "v1", type: "video", clips: [clip({ startTime: 1 })], volume: 1 }] },
    });
    expect(buildPreviewPlan(moved, { maxWidth: 640 }).signature).not.toBe(first.signature);
  });
});

describe("timelineSignature", () => {
  it("ignores the preview range but tracks edits", () => {
    const base = state();
    const ranged = state();
    expect(timelineSignature(base)).toBe(timelineSignature(ranged));

    const edited = state({
      timeline: {
        duration: 4,
        tracks: [{ id: "v1", type: "video", clips: [clip({ duration: 3 })], volume: 1 }],
      },
    });
    expect(timelineSignature(edited)).not.toBe(timelineSignature(base));
  });
});
