import {
  DEFAULT_SOFTNESS,
  DEFAULT_THRESHOLD,
  VIRTUAL_GREEN,
  alphaFromConfidence,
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
