import { slicePeaks } from "../src/lib/waveformPeaks";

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
