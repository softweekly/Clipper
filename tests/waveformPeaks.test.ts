import { slicePeaks, warpPeaks } from "../src/lib/waveformPeaks";

/** A ramp so the slice boundaries are readable in assertions. */
const ramp = (count: number) => Array.from({ length: count }, (_, index) => index);

describe("slicePeaks", () => {
  it("keeps the whole window when the clip uses the whole source", () => {
    expect(slicePeaks(ramp(10), 0, 10, 10)).toEqual(ramp(10));
  });

  it("starts where the clip starts inside the source", () => {
    // Halfway into a 10s source, showing the remaining 5s.
    const sliced = slicePeaks(ramp(10), 5, 5, 10);
    expect(sliced[0]).toBeGreaterThanOrEqual(5);
    expect(sliced.length).toBeLessThanOrEqual(5);
  });

  it("shows only the trimmed span, not the rest of the file", () => {
    // A 2s clip from the middle of a 10s source covers ~20% of the peaks.
    const full = slicePeaks(ramp(100), 0, 10, 10).length;
    const trimmed = slicePeaks(ramp(100), 4, 2, 10).length;
    expect(trimmed).toBeLessThan(full);
    expect(trimmed).toBeGreaterThan(0);
    expect(trimmed).toBeLessThanOrEqual(21);
  });

  it("follows speed: a 2x clip covers twice the source in the same time", () => {
    const normal = slicePeaks(ramp(100), 0, 2, 10, 1).length;
    const fast = slicePeaks(ramp(100), 0, 2, 10, 2).length;
    expect(fast).toBeGreaterThan(normal);
  });

  it("clamps at the end of the source instead of overrunning", () => {
    const sliced = slicePeaks(ramp(10), 9, 5, 10);
    expect(sliced.length).toBeGreaterThan(0);
    expect(sliced.length).toBeLessThanOrEqual(2);
  });

  it("treats an unknown source duration as 'peaks cover this clip'", () => {
    expect(slicePeaks(ramp(10), 0, 5, 0)).toEqual(ramp(10));
  });

  it("handles empty peaks and nonsense input", () => {
    expect(slicePeaks([], 0, 5, 10)).toEqual([]);
    expect(slicePeaks(ramp(5), -3, -1, 10).length).toBeGreaterThan(0);
    expect(slicePeaks(ramp(5), 0, 5, 10, 0).length).toBeGreaterThan(0);
  });
});

describe("warpPeaks", () => {
  it("maps each column through the time function", () => {
    // Constant rate: the mapping is linear, so every column advances evenly.
    // Index = round(sourceTime / sourceLength × lastIndex).
    const warped = warpPeaks(ramp(10), 5, 10, 10, (t) => t);
    expect(warped).toEqual([0, 2, 5, 7, 9]);
  });

  it("honours the clip offset into the source", () => {
    const warped = warpPeaks(ramp(10), 2, 10, 5, (t) => 5 + t);
    expect(warped[0]).toBe(5);
    expect(warped[warped.length - 1]).toBe(9);
  });

  it("draws slower passages with fewer peaks than fast ones", () => {
    // First half slow (0.5x), second half fast (2x).
    const timeAt = (t: number) => (t <= 5 ? t * 0.5 : 2.5 + (t - 5) * 2);
    const warped = warpPeaks(ramp(100), 20, 10, 10, timeAt);
    const firstHalf = warped[10] - warped[0];
    const secondHalf = warped[19] - warped[10];
    expect(secondHalf).toBeGreaterThan(firstHalf);
  });

  it("is monotonic for a monotonic mapping", () => {
    const timeAt = (t: number) => t * t * 0.1;
    const warped = warpPeaks(ramp(100), 12, 10, 10, timeAt);
    for (let i = 1; i < warped.length; i++) {
      expect(warped[i]).toBeGreaterThanOrEqual(warped[i - 1]);
    }
  });

  it("clamps out-of-range source times instead of returning undefined", () => {
    const warped = warpPeaks(ramp(10), 4, 10, 10, () => 999);
    expect(warped.every((value) => value === 9)).toBe(true);
    const negative = warpPeaks(ramp(10), 4, 10, 10, () => -50);
    expect(negative.every((value) => value === 0)).toBe(true);
  });

  it("handles empty peaks and a single column", () => {
    expect(warpPeaks([], 5, 10, 10, (t) => t)).toEqual([]);
    expect(warpPeaks(ramp(10), 1, 10, 10, (t) => t)).toEqual([0]);
  });
});
