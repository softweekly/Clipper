import { useProjectStore } from "../src/store/projectStore";
import {
  activeSpeedPoints,
  clipSourceTimeAt,
  clipTimelineTimeForSource,
  sliceClipSpeed,
  sourceTimeAtPoints,
  speedAtPoints,
  trimClipHead,
} from "../src/lib/speedCurve";
import { buildRenderSegments } from "../src/lib/renderSegments";
import type { Clip, SpeedPoint, Track } from "../src/types/project";

const point = (
  time: number,
  speed: number,
  interpolation: SpeedPoint["interpolation"] = "linear",
): SpeedPoint => ({ time, speed, interpolation });

/** 8 s clip: 1× → 0.5× at 3 s → 3× at 8 s. */
const curvedClip = (overrides: Partial<Clip> = {}): Clip => ({
  id: "clip-1",
  assetId: "asset-1",
  startTime: 0,
  duration: 8,
  offset: 10,
  layer: 0,
  effects: [],
  opacity: 1,
  volume: 1,
  transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
  keyframes: {},
  speed: 1,
  speedCurve: { points: [point(0, 1), point(3, 0.5), point(8, 3)] },
  ...overrides,
});

const speedOf = (clip: Clip, t: number): number =>
  speedAtPoints(activeSpeedPoints(clip)!, t, clip.duration);

const sourceOf = (clip: Clip, t: number): number =>
  sourceTimeAtPoints(activeSpeedPoints(clip)!, t, clip.duration);

describe("source ↔ timeline mapping through a curve", () => {
  it("inverts the forward mapping", () => {
    const clip = curvedClip();
    for (const t of [0, 1, 2.5, 4, 6, 8]) {
      const source = clipSourceTimeAt(clip, t);
      expect(clipTimelineTimeForSource(clip, source)).toBeCloseTo(t, 3);
    }
  });

  it("is not the linear approximation a constant speed would give", () => {
    const clip = curvedClip();
    // The clip slows down early, so less source is consumed than 1× would.
    expect(clipSourceTimeAt(clip, 3)).toBeLessThan(3);
    expect(clipSourceTimeAt(clip, 3)).toBeCloseTo(sourceOf(clip, 3), 6);
  });

  it("clamps outside the clip instead of extrapolating wildly", () => {
    const clip = curvedClip();
    expect(clipTimelineTimeForSource(clip, -5)).toBe(0);
    expect(clipTimelineTimeForSource(clip, 10_000)).toBeCloseTo(clip.duration, 6);
  });

  it("still works for a plain constant-speed clip", () => {
    const clip = curvedClip({ speedCurve: undefined, speed: 2, duration: 5 });
    expect(clipSourceTimeAt(clip, 2)).toBeCloseTo(4);
    expect(clipTimelineTimeForSource(clip, 4)).toBeCloseTo(2);
  });
});

describe("sliceClipSpeed", () => {
  it("gives both halves the curve they had, without a jump at the cut", () => {
    const clip = curvedClip();
    const cut = 5;
    const { head, tail } = sliceClipSpeed(clip, cut);

    const speedBefore = speedOf(clip, cut);
    const headPoints = head.speedCurve!.points;
    const tailPoints = tail.speedCurve!.points;

    // Speed is continuous: the last head point and first tail point both equal
    // the rate the original clip had at the cut.
    expect(headPoints[headPoints.length - 1].speed).toBeCloseTo(speedBefore, 6);
    expect(tailPoints[0].speed).toBeCloseTo(speedBefore, 6);

    // And it stays continuous a moment either side.
    expect(speedAtPoints(headPoints, cut - 0.5, cut)).toBeCloseTo(
      speedOf(clip, cut - 0.5),
      5,
    );
    expect(speedAtPoints(tailPoints, 0.5, clip.duration - cut)).toBeCloseTo(
      speedOf(clip, cut + 0.5),
      5,
    );
  });

  it("conserves total source time across the cut", () => {
    const clip = curvedClip();
    const cut = 5;
    const { head, tail } = sliceClipSpeed(clip, cut);
    const headSource = sourceTimeAtPoints(head.speedCurve!.points, cut, cut);
    const tailSource = sourceTimeAtPoints(
      tail.speedCurve!.points,
      clip.duration - cut,
      clip.duration - cut,
    );
    expect(headSource + tailSource).toBeCloseTo(sourceOf(clip, clip.duration), 4);
  });

  it("splits a legacy ramp at the interpolated rate", () => {
    const clip = curvedClip({ speedCurve: undefined, speedRamp: { start: 1, end: 3 } });
    const cut = 4;
    const { head, tail } = sliceClipSpeed(clip, cut);
    // Linear ramp over 8 s at 4 s is the midpoint rate.
    expect(head.speedRamp?.start).toBeCloseTo(1, 6);
    expect(head.speedRamp?.end).toBeCloseTo(2, 6);
    expect(tail.speedRamp?.start).toBeCloseTo(2, 6);
    expect(tail.speedRamp?.end).toBeCloseTo(3, 6);
    // A ramp keeps its easing shape on both halves.
    expect(head.speedRamp?.curve).toBeUndefined();
  });

  it("clears stale automation on a constant-speed clip", () => {
    const clip = curvedClip({ speedCurve: undefined, duration: 4 });
    const { head, tail } = sliceClipSpeed(clip, 2);
    expect(head.speedCurve).toBeUndefined();
    expect(head.speedRamp).toBeUndefined();
    expect(tail.speedCurve).toBeUndefined();
    expect(head.speed).toBe(1);
  });
});

describe("trimClipHead", () => {
  it("advances the in-point through the curve when trimming", () => {
    const clip = curvedClip();
    const trimmed = trimClipHead(clip, 2);
    expect(trimmed.offset).toBeCloseTo(clip.offset + clipSourceTimeAt(clip, 2), 6);
    // The rate the clip now starts with is the rate at the old 2 s mark.
    const points = trimmed.speedCurve!.points;
    expect(points[0].speed).toBeCloseTo(speedOf(clip, 2), 6);
  });

  it("keeps the same footage and the same tail when trimming", () => {
    const clip = curvedClip();
    const trimmed = trimClipHead(clip, 2);
    const newDuration = clip.duration - 2;
    const trimmedSource = sourceTimeAtPoints(
      trimmed.speedCurve!.points,
      newDuration,
      newDuration,
    );
    // New offset + new span must equal old offset + old span: nothing is lost.
    expect(trimmed.offset + trimmedSource).toBeCloseTo(
      clip.offset + sourceOf(clip, clip.duration),
      4,
    );
  });

  it("shifts automation with the footage when the head grows", () => {
    const clip = curvedClip();
    const extended = trimClipHead(clip, -2);
    const points = extended.speedCurve!.points;
    // Extending holds the old starting rate over the new 2 s of head…
    expect(points[0].time).toBe(0);
    expect(points[0].speed).toBeCloseTo(1, 6);
    // …and every original point moves 2 s later: the old start (0 s, 1×) is now
    // at 2 s, and the 0.5× dip that was at 3 s is now at 5 s.
    expect(points[1].time).toBeCloseTo(2, 4);
    expect(points[1].speed).toBeCloseTo(1, 6);
    expect(points[2].time).toBeCloseTo(5, 4);
    expect(points[2].speed).toBeCloseTo(0.5, 6);
    // Extending can never push the in-point below zero.
    expect(extended.offset).toBeGreaterThanOrEqual(0);
  });

  it("is a no-op for a zero trim", () => {
    const clip = curvedClip();
    const same = trimClipHead(clip, 0);
    expect(same.offset).toBe(clip.offset);
    expect(same.speedCurve).toBe(clip.speedCurve);
  });
});

describe("store: editing a curved clip", () => {
  const seedCurvedClip = () => {
    const store = useProjectStore.getState();
    store.resetProject();
    const { speedCurve, offset, duration, ...base } = curvedClip();
    store.addClipToTrack("v1", { ...base, offset, duration, speedCurve } as never);
    return useProjectStore.getState().timeline.tracks.find((t) => t.id === "v1")!
      .clips[0];
  };

  it("splits on the curve, not on `localSplit × speed`", () => {
    const before = seedCurvedClip();
    const expectedSource = clipSourceTimeAt(before, 5);

    useProjectStore.getState().splitClip(before.id, 5);

    const clips = useProjectStore.getState().timeline.tracks.find((t) => t.id === "v1")!.clips;
    expect(clips).toHaveLength(2);
    const [left, right] = [...clips].sort((a, b) => a.startTime - b.startTime);

    expect(left.duration).toBeCloseTo(5);
    expect(right.duration).toBeCloseTo(3);
    // The right half starts where the left half's footage ended.
    expect(right.offset - left.offset).toBeCloseTo(expectedSource, 4);
    // The naive linear result would have been 5 × 1 = 5 source seconds.
    expect(right.offset - left.offset).not.toBeCloseTo(5, 2);

    // Both halves keep automation, and it is continuous at the cut.
    expect(speedOf(left, left.duration)).toBeCloseTo(speedOf(right, 0), 5);
  });

  it("conserves the source span across a split", () => {
    const before = seedCurvedClip();
    const totalBefore = clipSourceTimeAt(before, before.duration);
    useProjectStore.getState().splitClip(before.id, 5);

    const clips = useProjectStore.getState().timeline.tracks.find((t) => t.id === "v1")!.clips;
    const [left, right] = [...clips].sort((a, b) => a.startTime - b.startTime);
    const span =
      clipSourceTimeAt(left, left.duration) + clipSourceTimeAt(right, right.duration);
    expect(span).toBeCloseTo(totalBefore, 4);
  });

  it("render segments stay contiguous after a split", () => {
    seedCurvedClip();
    const id = useProjectStore.getState().timeline.tracks.find((t) => t.id === "v1")!.clips[0].id;
    useProjectStore.getState().splitClip(id, 5);

    const tracks = useProjectStore.getState().timeline.tracks as Track[];
    const assets = [
      {
        id: "asset-1",
        path: "/tmp/source.mp4",
        name: "source.mp4",
        duration: 600,
        type: "video" as const,
      },
    ];
    const segments = buildRenderSegments(tracks, assets, []);
    const total = segments.reduce((sum, segment) => sum + segment.duration, 0);
    expect(total).toBeCloseTo(8, 4);
    for (const segment of segments) {
      expect(Number.isFinite(segment.layers![0].offset)).toBe(true);
      expect(segment.layers![0].duration).toBeGreaterThan(0);
    }
  });

  it("ripple-trims the head through the curve", () => {
    const before = seedCurvedClip();
    const expectedOffset = before.offset + clipSourceTimeAt(before, 2);

    useProjectStore.getState().rippleTrimClip(before.id, "start", 6);

    const clip = useProjectStore.getState().timeline.tracks.find((t) => t.id === "v1")!.clips[0];
    expect(clip.duration).toBeCloseTo(6);
    expect(clip.offset).toBeCloseTo(expectedOffset, 4);
    // Linear would have advanced only 2 × 1 = 2 source seconds.
    expect(clip.offset - before.offset).not.toBeCloseTo(2, 2);
    // Automation still describes the surviving 6 s.
    expect(clip.speedCurve?.points.length).toBeGreaterThanOrEqual(2);
  });

  it("ripple-trimming a constant-speed clip is unchanged", () => {
    const store = useProjectStore.getState();
    store.resetProject();
    const plain = curvedClip({ speed: 2, duration: 8 });
    store.addClipToTrack("v1", { ...plain, speedCurve: undefined } as never);
    const id = useProjectStore.getState().timeline.tracks.find((t) => t.id === "v1")!.clips[0].id;

    useProjectStore.getState().rippleTrimClip(id, "start", 6);
    const clip = useProjectStore.getState().timeline.tracks.find((t) => t.id === "v1")!.clips[0];
    expect(clip.offset - plain.offset).toBeCloseTo(2 * 2, 6);
  });
});
