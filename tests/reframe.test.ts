import {
  centroidToPan,
  maskCentroid,
  reframeGeometry,
  REFRAME_ASPECTS,
} from "../src/lib/reframe";

describe("reframeGeometry", () => {
  it("fills a vertical frame from a landscape source", () => {
    const geometry = reframeGeometry(
      { width: 1920, height: 1080 },
      REFRAME_ASPECTS["9:16"],
    );
    expect(geometry).not.toBeNull();
    expect(geometry!.scale).toBeCloseTo(1920 / 607.5, 4);
    expect(geometry!.maxPanX).toBeCloseTo(
      ((1920 / 607.5) * 1080 - 1080) / 2,
      4,
    );
    expect(geometry!.maxPanY).toBeCloseTo(0, 4);
    expect(geometry!.contentHeight).toBeCloseTo(1920, 4);
  });

  it("fills a landscape frame from a vertical source", () => {
    const geometry = reframeGeometry(
      { width: 1080, height: 1920 },
      REFRAME_ASPECTS["16:9"],
    );
    expect(geometry!.maxPanY).toBeGreaterThan(0);
    expect(geometry!.maxPanX).toBeCloseTo(0, 4);
  });

  it("is a no-op for matching aspects", () => {
    const geometry = reframeGeometry(
      { width: 1920, height: 1080 },
      REFRAME_ASPECTS["16:9"],
    );
    expect(geometry!.scale).toBeCloseTo(1, 4);
    expect(geometry!.maxPanX).toBeCloseTo(0, 4);
    expect(geometry!.maxPanY).toBeCloseTo(0, 4);
  });

  it("returns null for missing dimensions", () => {
    expect(
      reframeGeometry({ width: 0, height: 1080 }, REFRAME_ASPECTS["9:16"]),
    ).toBeNull();
    expect(
      reframeGeometry({ width: 1920, height: 1080 }, { width: 0, height: 0 }),
    ).toBeNull();
  });
});

describe("centroidToPan", () => {
  it("centers at 0.5", () => {
    expect(centroidToPan(0.5, 3000, 1000)).toBe(0);
  });

  it("pins to the pan limits at the edges", () => {
    expect(centroidToPan(0, 3000, 1000)).toBe(-1000);
    expect(centroidToPan(1, 3000, 1000)).toBe(1000);
  });

  it("clamps and ignores unavailable pan", () => {
    expect(centroidToPan(-1, 3000, 1000)).toBe(-1000);
    expect(centroidToPan(2, 3000, 1000)).toBe(1000);
    expect(centroidToPan(0.9, 3000, 0)).toBe(0);
  });
});

describe("maskCentroid", () => {
  it("returns null for an empty mask", () => {
    expect(maskCentroid(new Float32Array(16), 4, 4)).toBeNull();
  });

  it("centers a full mask", () => {
    const mask = new Float32Array(16).fill(1);
    const centroid = maskCentroid(mask, 4, 4);
    expect(centroid!.x).toBeCloseTo(0.5, 5);
    expect(centroid!.y).toBeCloseTo(0.5, 5);
  });

  it("finds the left half", () => {
    const mask = new Float32Array(4 * 4);
    for (let y = 0; y < 4; y++) {
      mask[y * 4 + 0] = 1;
      mask[y * 4 + 1] = 1;
    }
    const centroid = maskCentroid(mask, 4, 4);
    expect(centroid!.x).toBeCloseTo(0.25, 5);
    expect(centroid!.y).toBeCloseTo(0.5, 5);
  });

  it("ignores pixels below the threshold", () => {
    const mask = new Float32Array(16).fill(0.4);
    expect(maskCentroid(mask, 4, 4, 0.5)).toBeNull();
  });
});
