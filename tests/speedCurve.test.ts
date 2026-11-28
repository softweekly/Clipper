import {
  SPEED_MAX,
  SPEED_MIN,
  averageSpeed,
  hasSpeedCurve,
  normalizeSpeedCurve,
  rampToCurve,
  removeSpeedPoint,
  sortSpeedPoints,
  sourceTimeAtPoints,
  speedAtPoints,
  speedCurvePreset,
  SPEED_CURVE_PRESETS,
  upsertSpeedPoint,
} from "../src/lib/speedCurve";
import {
  buildRenderSegments,
  sourceTimeAt,
  speedAt,
  speedOver,
} from "../src/lib/renderSegments";
import type { Clip, MediaAsset, SpeedPoint, Track } from "../src/types/project";

const asset: MediaAsset = {
  id: "asset-1",
  path: "/tmp/source.mp4",
  name: "source.mp4",
  duration: 60,
  type: "video",
};

const makeClip = (overrides: Partial<Clip> = {}): Clip =>
  ({
    id: "clip-1",
    assetId: "asset-1",
    startTime: 0,
    duration: 10,
    offset: 0,
    layer: 0,
    effects: [],
    opacity: 1,
    volume: 1,
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    keyframes: {},
    speed: 1,
    ...overrides,
  }) satisfies Clip;

const point = (time: number, speed: number, interpolation: SpeedPoint["interpolation"] = "linear") =>
  ({ time, speed, interpolation }) satisfies SpeedPoint;

describe("speed curve math", () => {
  it("evaluates a constant curve", () => {
    const points = [point(0, 2), point(10, 2)];
    expect(speedAtPoints(points, 5, 10)).toBe(2);
    // Integrating a constant rate is just rate × time.
    expect(sourceTimeAtPoints(points, 10, 10)).toBeCloseTo(20);
  });

  it("interpolates linearly between two points", () => {
    const points = [point(0, 1), point(10, 3)];
    expect(speedAtPoints(points, 0, 10)).toBeCloseTo(1);
    expect(speedAtPoints(points, 5, 10)).toBeCloseTo(2);
    expect(speedAtPoints(points, 10, 10)).toBeCloseTo(3);
    // Average of 1 and 3 across 10s = 20 source seconds.
    expect(sourceTimeAtPoints(points, 10, 10)).toBeCloseTo(20);
    expect(sourceTimeAtPoints(points, 5, 10)).toBeCloseTo(1 * 5 + (0.5 * 2 * 5 * 5) / 10);
  });

  it("holds the left value across a hold segment", () => {
    const points = [point(0, 1, "hold"), point(10, 4)];
    expect(speedAtPoints(points, 9.9, 10)).toBeCloseTo(1);
    expect(sourceTimeAtPoints(points, 10, 10)).toBeCloseTo(10);
  });

  it("integrates a three-point curve piecewise", () => {
    // 0–4s at 1×, then ramps 1→3 over 4–10s.
    const points = [point(0, 1), point(4, 1), point(10, 3)];
    const head = 4 * 1;
    const tail = 6 * ((1 + 3) / 2);
    expect(sourceTimeAtPoints(points, 10, 10)).toBeCloseTo(head + tail);
    // Halfway through the ramp.
    expect(sourceTimeAtPoints(points, 7, 10)).toBeCloseTo(head + 3 * ((1 + 2) / 2));
  });

  it("handles a slow-motion dip in the middle", () => {
    const points = [point(0, 1), point(5, 0.5), point(10, 1)];
    // Symmetric dip: 5s at (1→0.5) plus 5s at (0.5→1) = 2 × 3.75.
    expect(sourceTimeAtPoints(points, 10, 10)).toBeCloseTo(7.5);
    expect(speedAtPoints(points, 5, 10)).toBeCloseTo(0.5);
  });

  it("keeps bezier integration monotonic and bounded", () => {
    const points = [point(0, 1, "bezier"), point(10, 3, "bezier")];
    const samples = [0, 2, 4, 6, 8, 10].map((t) => sourceTimeAtPoints(points, t, 10));
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1]);
    }
    // Bounded by the slowest and fastest constant rates.
    expect(samples[samples.length - 1]).toBeGreaterThan(10);
    expect(samples[samples.length - 1]).toBeLessThan(30);
  });

  it("clamps speeds into the representable math range", () => {
    const points = normalizeSpeedCurve([point(0, -5), point(10, 999)], 10);
    // The curve may represent a freeze (0) but never a negative rate…
    expect(points[0].speed).toBe(0);
    // …and never exceeds the maximum playback rate.
    expect(points[points.length - 1].speed).toBe(SPEED_MAX);
  });

  it("clamps exported segment rates to the atempo floor", () => {
    // A curve that starts frozen would otherwise emit atempo=0, which FFmpeg
    // rejects; the renderer floors each emitted rate at SPEED_MIN instead.
    const clip = makeClip({ speedCurve: { points: [point(0, 0), point(10, 1)] } });
    const track: Track = { id: "v1", type: "video", clips: [clip], volume: 1 };
    const segments = buildRenderSegments([track], [asset], []);
    for (const segment of segments) {
      expect(segment.layers![0].speed).toBeGreaterThanOrEqual(SPEED_MIN);
    }
  });

  it("guarantees points at both clip ends", () => {
    const points = normalizeSpeedCurve([point(3, 2), point(6, 4)], 10);
    expect(points[0].time).toBe(0);
    expect(points[points.length - 1].time).toBe(10);
    expect(points).toHaveLength(4);
  });

  it("averages a curve over an arbitrary window", () => {
    const points = [point(0, 1), point(10, 3)];
    expect(averageSpeed(points, 0, 10, 10)).toBeCloseTo(2);
    expect(averageSpeed(points, 5, 5, 10)).toBeCloseTo(2);
  });

  it("sorts points without mutating the input", () => {
    const input = [point(5, 1), point(0, 1)];
    const sorted = sortSpeedPoints(input);
    expect(sorted[0].time).toBe(0);
    expect(input[0].time).toBe(5);
  });

  it("replaces a point at the same time and refuses to drop below two", () => {
    const base = [point(0, 1), point(5, 2), point(10, 1)];
    expect(upsertSpeedPoint(base, point(5, 4))).toHaveLength(3);
    expect(upsertSpeedPoint(base, point(5, 4)).find((p) => p.time === 5)?.speed).toBe(4);
    expect(removeSpeedPoint(base, 5)).toHaveLength(2);
    expect(removeSpeedPoint([point(0, 1), point(10, 1)], 0)).toHaveLength(2);
  });
});

describe("ramp / curve compatibility", () => {
  it("produces the same integral as the legacy ramp formulas", () => {
    const cases = [
      { start: 1, end: 3, curve: "linear" as const },
      { start: 0, end: 2, curve: "ease-in" as const },
      { start: 0, end: 2, curve: "ease-out" as const },
      { start: 0, end: 2, curve: "ease" as const },
    ];
    for (const ramp of cases) {
      const legacy = makeClip({ speedRamp: ramp });
      const curve = makeClip({ speedCurve: rampToCurve(ramp, 10) });
      expect(sourceTimeAt(curve, 10)).toBeCloseTo(sourceTimeAt(legacy, 10), 5);
      expect(sourceTimeAt(curve, 4)).toBeCloseTo(sourceTimeAt(legacy, 4), 5);
    }
  });

  it("prefers the freeform curve over the ramp", () => {
    const clip = makeClip({
      speedRamp: { start: 1, end: 1 },
      speedCurve: { points: [point(0, 2), point(10, 2)] },
    });
    expect(speedOver(clip, 0, 10)).toBeCloseTo(2);
    expect(speedAt(clip, 5)).toBeCloseTo(2);
  });
});

describe("freeform curve rendering", () => {
  it("emits contiguous segments that cover the whole source", () => {
    const clip = makeClip({
      speedCurve: { points: [point(0, 1), point(4, 0.5), point(10, 3)] },
    });
    const track: Track = { id: "v1", type: "video", clips: [clip], volume: 1 };
    const segments = buildRenderSegments([track], [asset], []);

    expect(segments.length).toBeGreaterThan(3);
    expect(segments.reduce((sum, segment) => sum + segment.duration, 0)).toBeCloseTo(10, 5);

    const first = segments[0].layers![0];
    expect(first.offset).toBeCloseTo(0);

    // Offsets must chain: each segment starts where the previous one ended.
    let expectedOffset = 0;
    for (const segment of segments) {
      const layer = segment.layers![0];
      expect(layer.offset).toBeCloseTo(expectedOffset, 5);
      expectedOffset += layer.duration;
    }
    expect(expectedOffset).toBeCloseTo(sourceTimeAt(clip, 10), 5);
  });

  it("cuts at every control point", () => {
    const clip = makeClip({
      speedCurve: { points: [point(0, 1), point(3, 2), point(6, 0.5), point(10, 1)] },
    });
    const track: Track = { id: "v1", type: "video", clips: [clip], volume: 1 };
    const segments = buildRenderSegments([track], [asset], []);

    let cursor = 0;
    const starts = segments.map((segment) => {
      const at = cursor;
      cursor += segment.duration;
      return at;
    });
    for (const controlTime of [3, 6]) {
      expect(starts.some((start) => Math.abs(start - controlTime) < 1e-6)).toBe(true);
    }
  });

  it("keeps a plain clip as a single segment", () => {
    const track: Track = { id: "v1", type: "video", clips: [makeClip({ speed: 1.5 })], volume: 1 };
    const segments = buildRenderSegments([track], [asset], []);
    expect(segments).toHaveLength(1);
    expect(segments[0].layers![0].speed).toBe(1.5);
  });

  it("keeps the legacy ramp at eight slices", () => {
    const track: Track = {
      id: "v1",
      type: "video",
      clips: [makeClip({ speedRamp: { start: 1, end: 3 } })],
      volume: 1,
    };
    expect(buildRenderSegments([track], [asset], [])).toHaveLength(8);
  });

  it("splits the multi-track timeline at curve control points", () => {
    const clip = makeClip({
      speedCurve: { points: [point(0, 1), point(5, 2), point(10, 1)] },
    });
    const overlay = { ...makeClip({ id: "clip-2", layer: 1 }), startTime: 0 };
    const tracks: Track[] = [
      { id: "v1", type: "video", clips: [clip], volume: 1 },
      { id: "v2", type: "video", clips: [overlay], volume: 1 },
    ];
    const segments = buildRenderSegments(tracks, [asset], []);
    expect(segments.length).toBeGreaterThan(2);
    expect(segments.reduce((sum, segment) => sum + segment.duration, 0)).toBeCloseTo(10, 4);
  });
});

describe("speed curve presets", () => {
  it("builds a valid normalised curve for every preset", () => {
    for (const preset of SPEED_CURVE_PRESETS) {
      const curve = speedCurvePreset(preset.id, 8, 1);
      expect(curve).not.toBeNull();
      const points = curve!.points;
      expect(points.length).toBeGreaterThanOrEqual(2);
      expect(points[0].time).toBe(0);
      expect(points[points.length - 1].time).toBe(8);
      // Times must be strictly increasing.
      for (let i = 1; i < points.length; i++) {
        expect(points[i].time).toBeGreaterThan(points[i - 1].time);
      }
      // Source time must be finite and positive.
      expect(sourceTimeAtPoints(points, 8, 8)).toBeGreaterThan(0);
    }
  });

  it("returns null for an unknown preset id", () => {
    expect(speedCurvePreset("nope", 5)).toBeNull();
  });
});

describe("hasSpeedCurve", () => {
  it("requires at least two points", () => {
    expect(hasSpeedCurve(makeClip({}))).toBe(false);
    expect(
      hasSpeedCurve(makeClip({ speedCurve: { points: [point(0, 1)] } })),
    ).toBe(false);
    expect(
      hasSpeedCurve(makeClip({ speedCurve: { points: [point(0, 1), point(5, 2)] } })),
    ).toBe(true);
  });
});

describe("curve survives trimming", () => {
  it("drops points that collapse onto the new end instead of duplicating times", () => {
    // A curve authored for a 10s clip, then trimmed to 4s.
    const points = normalizeSpeedCurve(
      [
        point(0, 1),
        point(3, 2),
        point(7, 0.5),
        point(10, 1),
      ],
      4,
    );
    const times = points.map((candidate) => candidate.time);
    // No repeated timestamps.
    expect(new Set(times).size).toBe(times.length);
    // Still clamped to the trimmed clip.
    expect(times[0]).toBe(0);
    expect(times[times.length - 1]).toBe(4);
    // The surviving interior point is inside the new duration.
    expect(times.every((time) => time >= 0 && time <= 4)).toBe(true);
  });

  it("still integrates cleanly after a trim", () => {
    const clip = makeClip({
      duration: 4,
      speedCurve: {
        points: [point(0, 1), point(7, 0.5), point(10, 1)],
      },
    });
    expect(Number.isFinite(sourceTimeAt(clip, 4))).toBe(true);
    // A curve that slowed down must consume less than 1× would.
    expect(sourceTimeAt(clip, 4)).toBeLessThan(4);
  });
});
