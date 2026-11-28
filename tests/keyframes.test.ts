import { applyKeyframeEasing, evaluateKeyframes } from "../src/utils/keyframes";
import type { Keyframe } from "../src/types/project";

describe("evaluateKeyframes", () => {
  it("returns undefined when no keyframes", () => {
    expect(evaluateKeyframes(undefined, 1)).toBeUndefined();
    expect(evaluateKeyframes([], 1)).toBeUndefined();
  });

  it("clamps to first and last keyframe values", () => {
    const kfs: Keyframe[] = [
      { time: 1, value: 10, interpolation: "linear" },
      { time: 3, value: 30, interpolation: "linear" },
    ];
    expect(evaluateKeyframes(kfs, 0)).toBe(10);
    expect(evaluateKeyframes(kfs, 4)).toBe(30);
  });

  it("interpolates linearly between keyframes", () => {
    const kfs: Keyframe[] = [
      { time: 0, value: 0, interpolation: "linear" },
      { time: 2, value: 100, interpolation: "linear" },
    ];
    expect(evaluateKeyframes(kfs, 1)).toBe(50);
    expect(evaluateKeyframes(kfs, 0.5)).toBe(25);
  });

  it("holds value when interpolation is hold", () => {
    const kfs: Keyframe[] = [
      { time: 0, value: 0, interpolation: "hold" },
      { time: 2, value: 100, interpolation: "linear" },
    ];
    expect(evaluateKeyframes(kfs, 1)).toBe(0);
  });
  it("applies the outgoing keyframe's easing", () => {
    const easeIn: Keyframe[] = [
      { time: 0, value: 0, interpolation: "ease-in" },
      { time: 2, value: 100, interpolation: "linear" },
    ];
    expect(evaluateKeyframes(easeIn, 1)).toBe(25);

    const easeOut: Keyframe[] = [
      { time: 0, value: 0, interpolation: "ease-out" },
      { time: 2, value: 100, interpolation: "linear" },
    ];
    expect(evaluateKeyframes(easeOut, 1)).toBe(75);

    const smooth: Keyframe[] = [
      { time: 0, value: 0, interpolation: "ease" },
      { time: 2, value: 100, interpolation: "linear" },
    ];
    expect(evaluateKeyframes(smooth, 1)).toBe(50);
  });
});

describe("applyKeyframeEasing", () => {
  it("returns the expected curve at the midpoint", () => {
    expect(applyKeyframeEasing(0.5, "linear")).toBe(0.5);
    expect(applyKeyframeEasing(0.5, "ease-in")).toBe(0.25);
    expect(applyKeyframeEasing(0.5, "ease-out")).toBe(0.75);
    expect(applyKeyframeEasing(0.5, "ease")).toBe(0.5);
    expect(applyKeyframeEasing(0.5, "hold")).toBe(0);
  });

  it("clamps out-of-range progress", () => {
    expect(applyKeyframeEasing(-1, "linear")).toBe(0);
    expect(applyKeyframeEasing(2, "linear")).toBe(1);
  });
});

describe("bezier easing", () => {
  it("matches linear control points", () => {
    expect(
      applyKeyframeEasing(0.5, "bezier", [1 / 3, 1 / 3, 2 / 3, 2 / 3]),
    ).toBeCloseTo(0.5, 2);
  });

  it("clamps the endpoints", () => {
    expect(applyKeyframeEasing(0, "bezier", [0.42, 0, 0.58, 1])).toBeCloseTo(0, 3);
    expect(applyKeyframeEasing(1, "bezier", [0.42, 0, 0.58, 1])).toBeCloseTo(1, 3);
  });

  it("uses the keyframe's bezier control points", () => {
    const keyframes: Keyframe[] = [
      {
        time: 0,
        value: 0,
        interpolation: "bezier",
        bezier: [0.42, 0, 0.58, 1],
      },
      { time: 2, value: 100, interpolation: "linear" },
    ];
    const eased = applyKeyframeEasing(0.5, "bezier", [0.42, 0, 0.58, 1]);
    expect(evaluateKeyframes(keyframes, 1)).toBeCloseTo(100 * eased, 3);
  });
});
