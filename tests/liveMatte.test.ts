import {
  DEFAULT_SOFTNESS,
  DEFAULT_THRESHOLD,
  VIRTUAL_GREEN,
  alphaFromConfidence,
  alphaToImageData,
  blendAlpha,
  blurAlpha,
  lowLightFilter,
  maskImageData,
  pickPersonConfidence,
} from "../src/lib/liveMatte";

describe("pickPersonConfidence", () => {
  it("returns the single mask unchanged", () => {
    const mask = new Float32Array([0, 0.5, 1]);
    expect(pickPersonConfidence([mask])).toBe(mask);
  });

  it("uses the person channel when the model outputs background + person", () => {
    const background = new Float32Array([1, 0]);
    const person = new Float32Array([0, 1]);
    expect(pickPersonConfidence([background, person])).toEqual(person);
  });

  it("inverts the background channel for multiclass models", () => {
    const background = new Float32Array([1, 0, 0.25]);
    const hair = new Float32Array([0, 0, 0.5]);
    const clothes = new Float32Array([0, 1, 0.25]);
    const person = pickPersonConfidence([background, hair, clothes]);

    expect(person).not.toBeNull();
    expect(Array.from(person as Float32Array)).toEqual([0, 1, 0.75]);
  });

  it("returns null when there are no masks", () => {
    expect(pickPersonConfidence([])).toBeNull();
  });
});

describe("alphaFromConfidence", () => {
  it("maps confidence to a smooth alpha ramp", () => {
    const alpha = alphaFromConfidence(new Float32Array([0, 0.5, 1]), 0.5, 0.2);
    expect(alpha[0]).toBe(0);
    expect(alpha[1]).toBeCloseTo(128, -1); // mid-confidence is half transparent
    expect(alpha[2]).toBe(255);
  });

  it("keeps values below the lower band fully transparent", () => {
    const alpha = alphaFromConfidence(new Float32Array([0.1, 0.29]), 0.5, 0.2);
    expect(alpha[0]).toBe(0);
    expect(alpha[1]).toBe(0);
  });

  it("keeps values above the upper band fully opaque", () => {
    const alpha = alphaFromConfidence(new Float32Array([0.71, 0.95]), 0.5, 0.2);
    expect(alpha[0]).toBe(255);
    expect(alpha[1]).toBe(255);
  });

  it("handles a zero softness as a hard threshold", () => {
    const alpha = alphaFromConfidence(new Float32Array([0.49, 0.51]), DEFAULT_THRESHOLD, 0);
    expect(alpha[0]).toBe(0);
    expect(alpha[1]).toBe(255);
  });

  it("produces one alpha value per input pixel", () => {
    const confidence = new Float32Array(64 * 48);
    const alpha = alphaFromConfidence(confidence);
    expect(alpha).toHaveLength(64 * 48);
  });

  it("clamps out-of-range confidence values", () => {
    const alpha = alphaFromConfidence(new Float32Array([-5, 5]), DEFAULT_THRESHOLD, DEFAULT_SOFTNESS);
    expect(alpha[0]).toBe(0);
    expect(alpha[1]).toBe(255);
  });
});

describe("maskImageData", () => {
  it("writes RGBA with the alpha channel populated and colours left black", () => {
    const data = maskImageData({ confidence: new Float32Array([0, 1]), width: 2, height: 1 });

    expect(data).toHaveLength(2 * 1 * 4);
    expect(Array.from(data.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(data.slice(4, 8))).toEqual([0, 0, 0, 255]);
  });
});

describe("virtual green screen", () => {
  it("uses the same green the chroma key defaults to", () => {
    expect(VIRTUAL_GREEN).toBe("#00ff00");
  });
});

describe("blurAlpha", () => {
  it("returns the input unchanged for radius 0", () => {
    const alpha = new Uint8ClampedArray([0, 255, 0, 255]);
    expect(blurAlpha(alpha, 2, 2, 0)).toBe(alpha);
  });

  it("averages a single bright pixel into its neighbours", () => {
    // 3x1 row with a lone spike.
    const alpha = new Uint8ClampedArray([0, 255, 0]);
    const blurred = blurAlpha(alpha, 3, 1, 1);
    // The centre averages itself plus two zero neighbours.
    expect(blurred[1]).toBe(85);
    expect(blurred[0]).toBeGreaterThan(0);
    expect(blurred[2]).toBeGreaterThan(0);
  });

  it("keeps a fully opaque mask fully opaque", () => {
    const alpha = new Uint8ClampedArray(9).fill(255);
    const blurred = blurAlpha(alpha, 3, 3, 1);
    expect(Array.from(blurred)).toEqual(new Array(9).fill(255));
  });

  it("preserves the buffer length", () => {
    const alpha = new Uint8ClampedArray(64 * 48);
    expect(blurAlpha(alpha, 64, 48, 2)).toHaveLength(64 * 48);
  });
});

describe("blendAlpha (temporal smoothing)", () => {
  it("returns a copy of the current alpha when there is no history", () => {
    const current = new Uint8ClampedArray([10, 20]);
    const blended = blendAlpha(null, current, 0.5);
    expect(Array.from(blended)).toEqual([10, 20]);
    expect(blended).not.toBe(current);
  });

  it("moves gradually toward the new frame", () => {
    const previous = new Uint8ClampedArray([0, 100]);
    const current = new Uint8ClampedArray([100, 200]);
    // Keep 50% of the past: halfway between the two frames.
    expect(Array.from(blendAlpha(previous, current, 0.5))).toEqual([50, 150]);
  });

  it("ignores history when keep is 0", () => {
    const previous = new Uint8ClampedArray([0]);
    const current = new Uint8ClampedArray([255]);
    expect(Array.from(blendAlpha(previous, current, 0))).toEqual([255]);
  });

  it("clamps the keep factor", () => {
    const previous = new Uint8ClampedArray([0]);
    const current = new Uint8ClampedArray([255]);
    expect(Array.from(blendAlpha(previous, current, 5))).toEqual([0]);
    expect(Array.from(blendAlpha(previous, current, -5))).toEqual([255]);
  });

  it("restarts when the mask size changes", () => {
    const previous = new Uint8ClampedArray([0, 0, 0]);
    const current = new Uint8ClampedArray([255, 255]);
    expect(Array.from(blendAlpha(previous, current, 0.9))).toEqual([255, 255]);
  });
});

describe("lowLightFilter", () => {
  it("is a no-op at zero strength", () => {
    expect(lowLightFilter(0)).toBe("none");
  });

  it("brightens and adds a little contrast", () => {
    const filter = lowLightFilter(1);
    expect(filter).toContain("brightness(1.45)");
    expect(filter).toContain("contrast(1.12)");
  });

  it("clamps out-of-range strengths", () => {
    expect(lowLightFilter(-2)).toBe("none");
    expect(lowLightFilter(9)).toBe(lowLightFilter(1));
  });

  it("scales monotonically", () => {
    const quarter = Number(lowLightFilter(0.25).match(/brightness\(([\d.]+)\)/)?.[1] ?? 0);
    const half = Number(lowLightFilter(0.5).match(/brightness\(([\d.]+)\)/)?.[1] ?? 0);
    expect(quarter).toBeGreaterThan(1);
    expect(half).toBeGreaterThan(quarter);
  });
});

describe("alphaToImageData", () => {
  it("expands an alpha channel into RGBA with black colour", () => {
    const data = alphaToImageData(new Uint8ClampedArray([0, 128]), 2, 1);
    expect(data).toHaveLength(8);
    expect(Array.from(data)).toEqual([0, 0, 0, 0, 0, 0, 0, 128]);
  });
});
