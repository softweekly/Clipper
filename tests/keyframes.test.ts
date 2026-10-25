import { evaluateKeyframes } from "../src/utils/keyframes";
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
});
