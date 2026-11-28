import {
  buildRenderSegments,
  sourceTimeAt,
  speedOver,
} from "../src/lib/renderSegments";
import type { Clip, MediaAsset, Track } from "../src/types/project";

const asset: MediaAsset = {
  id: "asset-1",
  path: "/tmp/source.mp4",
  name: "source.mp4",
  duration: 60,
  type: "video",
};

const makeClip = (overrides: Partial<Clip> = {}): Clip => ({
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
});

describe("speed ramps", () => {
  it("integrates a constant speed", () => {
    const clip = makeClip({ speed: 2 });
    expect(sourceTimeAt(clip, 3)).toBe(6);
    expect(speedOver(clip, 0, 3)).toBe(2);
  });

  it("integrates a linear ramp", () => {
    const clip = makeClip({ speedRamp: { start: 1, end: 3 } });
    // Average speed over the whole clip is (1 + 3) / 2 = 2.
    expect(speedOver(clip, 0, 10)).toBeCloseTo(2);
    // Source time at the end is average speed * duration.
    expect(sourceTimeAt(clip, 10)).toBeCloseTo(20);
  });

  it("subdivides a ramped clip into constant-speed segments", () => {
    const track: Track = {
      id: "v1",
      type: "video",
      clips: [makeClip({ speedRamp: { start: 1, end: 3 } })],
      volume: 1,
    };

    const segments = buildRenderSegments([track], [asset], []);
    expect(segments).toHaveLength(8);
    expect(
      segments.reduce((sum, segment) => sum + segment.duration, 0),
    ).toBeCloseTo(10);

    const speeds = segments.map(
      (segment) => segment.layers?.[0]?.speed ?? 0,
    );
    expect(speeds[0]).toBeLessThan(speeds[speeds.length - 1]);

    // Source offsets are contiguous and end at the integrated source time.
    const first = segments[0].layers?.[0];
    expect(first?.offset).toBeCloseTo(0);
    const last = segments[segments.length - 1].layers?.[0];
    const lastEnd = (last?.offset ?? 0) + (last?.duration ?? 0);
    expect(lastEnd).toBeCloseTo(20);
  });

  it("leaves constant-speed clips as a single segment", () => {
    const track: Track = {
      id: "v1",
      type: "video",
      clips: [makeClip({ speed: 1.5 })],
      volume: 1,
    };
    const segments = buildRenderSegments([track], [asset], []);
    expect(segments).toHaveLength(1);
    expect(segments[0].layers?.[0]?.speed).toBe(1.5);
  });

  it("integrates eased ramp curves", () => {
    const easeIn = makeClip({
      speedRamp: { start: 0, end: 2, curve: "ease-in" },
    });
    // ∫ ease-in from 0..D = D * delta / 3.
    expect(sourceTimeAt(easeIn, 10)).toBeCloseTo((10 * 2) / 3, 5);

    const easeOut = makeClip({
      speedRamp: { start: 0, end: 2, curve: "ease-out" },
    });
    // ∫ ease-out = D * delta * 2/3.
    expect(sourceTimeAt(easeOut, 10)).toBeCloseTo((10 * 2 * 2) / 3, 5);

    const smooth = makeClip({
      speedRamp: { start: 0, end: 2, curve: "ease" },
    });
    // ∫ smoothstep from 0..D = D * delta / 2.
    expect(sourceTimeAt(smooth, 10)).toBeCloseTo(10 * 2 * 0.5, 5);

    // Ease-in is slower early than a linear ramp.
    const linear = makeClip({ speedRamp: { start: 0, end: 2 } });
    expect(sourceTimeAt(easeIn, 5)).toBeLessThan(sourceTimeAt(linear, 5));
  });

  it("subdivides an eased ramp with matching total source time", () => {
    const clip = makeClip({
      speedRamp: { start: 0.5, end: 2, curve: "ease-in" },
    });
    const track: Track = {
      id: "v1",
      type: "video",
      clips: [clip],
      volume: 1,
    };
    const segments = buildRenderSegments([track], [asset], []);
    expect(segments).toHaveLength(8);
    expect(
      segments.reduce((sum, segment) => sum + segment.duration, 0),
    ).toBeCloseTo(10);

    const last = segments[segments.length - 1].layers?.[0];
    expect((last?.offset ?? 0) + (last?.duration ?? 0)).toBeCloseTo(
      sourceTimeAt(clip, 10),
      5,
    );
  });
});
