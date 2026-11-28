import {
  averageIntensity,
  compareToPlan,
  computeIntensity,
  downsampleCurve,
  pacingDeviations,
} from "../src/lib/pacing";
import type { Clip, Timeline, Transition } from "../src/types/project";

function clip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: "c1",
    assetId: "a1",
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

function timeline(clips: Clip[], duration = 12): Timeline {
  return {
    duration,
    tracks: [{ id: "v1", type: "video", clips, volume: 1 }],
  };
}

/** n shots of `shot` seconds each, back to back. */
function montage(n: number, shot: number): Clip[] {
  return Array.from({ length: n }, (_, index) => ({
    ...clip({ id: `c${index}`, duration: shot }),
    startTime: index * shot,
  }));
}

describe("computeIntensity", () => {
  it("returns nothing for an empty timeline", () => {
    expect(computeIntensity(timeline([], 0), [])).toEqual([]);
  });

  it("reads one long take as calm", () => {
    const points = computeIntensity(timeline([clip({ duration: 12 })], 12), []);
    expect(points.length).toBe(12);
    for (const point of points) expect(point.v).toBeLessThan(0.4);
  });

  it("scores a fast montage above a long take", () => {
    const calm = averageIntensity(computeIntensity(timeline([clip({ duration: 12 })], 12), []));
    const fast = averageIntensity(
      computeIntensity(timeline(montage(24, 0.5), 12), []),
    );
    expect(fast).toBeGreaterThan(calm);
  });

  it("stays inside 0..1", () => {
    const points = computeIntensity(timeline(montage(120, 0.1), 12), []);
    for (const point of points) {
      expect(point.v).toBeGreaterThanOrEqual(0);
      expect(point.v).toBeLessThanOrEqual(1);
    }
  });

  it("counts a transition as busier than the same cut without one", () => {
    const clips = montage(4, 3);
    const transitions: Transition[] = [
      {
        id: "t1",
        trackId: "v1",
        fromClipId: "c0",
        toClipId: "c1",
        type: "dissolve",
        duration: 0.5,
      },
    ];
    const withTransitions = computeIntensity(timeline(clips, 12), transitions);
    const without = computeIntensity(timeline(clips, 12), []);
    const atCut = withTransitions.find((point) => point.t === 3)?.v ?? 0;
    const baseline = without.find((point) => point.t === 3)?.v ?? 0;
    expect(atCut).toBeGreaterThan(baseline);
  });

  it("honours the sampling step", () => {
    const points = computeIntensity(timeline([clip({ duration: 12 })], 12), [], { step: 3 });
    expect(points.map((point) => point.t)).toEqual([0, 3, 6, 9]);
  });

  it("ignores hidden video tracks", () => {
    const hidden: Timeline = {
      duration: 12,
      tracks: [
        { id: "v1", type: "video", clips: montage(12, 1), volume: 1, visible: false },
      ],
    };
    // No visible clips to measure, so the curve is empty rather than intense.
    expect(computeIntensity(hidden, [])).toEqual([]);
  });
});

describe("compareToPlan", () => {
  const actual = [
    { t: 0, v: 0.2 },
    { t: 4, v: 0.9 },
    { t: 8, v: 0.3 },
  ];

  it("pairs each planned point with the nearest measured one", () => {
    const result = compareToPlan(
      { curve: [{ t: 0, v: 0.2 }, { t: 4.4, v: 0.4 }] },
      actual,
    );
    expect(result).toHaveLength(2);
    expect(result[1].actual).toBe(0.9);
    expect(result[1].delta).toBe(0.5);
  });

  it("returns nothing when there is no measurement", () => {
    expect(compareToPlan({ curve: [{ t: 0, v: 0.5 }] }, [])).toEqual([]);
  });
});

describe("pacing deviations", () => {
  const actual = [
    { t: 0, v: 0.2 },
    { t: 5, v: 0.3 },
    { t: 10, v: 0.8 },
  ];

  it("keeps only mismatches above the threshold, biggest first", () => {
    const plan = {
      curve: [
        { t: 0, v: 0.2 },
        { t: 5, v: 0.9 },
        { t: 10, v: 0.75 },
      ],
    };
    const deviations = pacingDeviations(plan, actual);
    expect(deviations).toHaveLength(1);
    expect(deviations[0].t).toBe(5);
    expect(deviations[0].delta).toBe(-0.6);
  });

  it("respects the limit", () => {
    const plan = { curve: Array.from({ length: 20 }, (_, i) => ({ t: i, v: 1 })) };
    const measured = Array.from({ length: 20 }, (_, i) => ({ t: i, v: 0 }));
    expect(pacingDeviations(plan, measured, { limit: 3 })).toHaveLength(3);
    expect(pacingDeviations(plan, measured, { threshold: 2 })).toHaveLength(0);
  });

  it("downsamples while keeping the ends", () => {
    const points = Array.from({ length: 100 }, (_, i) => ({ t: i, v: 0.5 }));
    const kept = downsampleCurve(points, 10);
    expect(kept).toHaveLength(10);
    expect(kept[0].t).toBe(0);
    expect(kept[kept.length - 1].t).toBe(99);
    // No-op below the cap.
    expect(downsampleCurve(points, 200)).toHaveLength(100);
  });
});
