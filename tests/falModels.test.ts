import {
  isLikelyFalModelId,
  normalizeFalModelId,
} from "../src/lib/falModels";

describe("normalizeFalModelId", () => {
  it("keeps a bare endpoint id untouched", () => {
    expect(normalizeFalModelId("fal-ai/flux/dev")).toBe("fal-ai/flux/dev");
    expect(normalizeFalModelId("fal-ai/kling-video/v2/master/text-to-video")).toBe(
      "fal-ai/kling-video/v2/master/text-to-video",
    );
  });

  it("trims whitespace and copy-paste wrappers", () => {
    expect(normalizeFalModelId("  fal-ai/flux/dev  ")).toBe("fal-ai/flux/dev");
    expect(normalizeFalModelId("`fal-ai/flux/dev`")).toBe("fal-ai/flux/dev");
    expect(normalizeFalModelId('"fal-ai/flux/dev"')).toBe("fal-ai/flux/dev");
  });

  it("reduces a pasted model page URL to the id", () => {
    expect(normalizeFalModelId("https://fal.ai/models/fal-ai/flux/dev")).toBe("fal-ai/flux/dev");
    expect(normalizeFalModelId("https://www.fal.ai/models/fal-ai/flux/dev/")).toBe("fal-ai/flux/dev");
    // The API tab appends /api.
    expect(normalizeFalModelId("https://fal.ai/models/fal-ai/flux/dev/api")).toBe("fal-ai/flux/dev");
  });

  it("reduces a pasted endpoint URL to the id", () => {
    expect(normalizeFalModelId("https://queue.fal.run/fal-ai/flux/dev")).toBe("fal-ai/flux/dev");
    expect(normalizeFalModelId("https://fal.run/fal-ai/flux/dev/")).toBe("fal-ai/flux/dev");
  });

  it("drops query strings and fragments", () => {
    expect(
      normalizeFalModelId("https://fal.ai/models/fal-ai/kling-video/v2/master/text-to-video?tab=api"),
    ).toBe("fal-ai/kling-video/v2/master/text-to-video");
    expect(normalizeFalModelId("fal-ai/flux/dev#pricing")).toBe("fal-ai/flux/dev");
  });

  it("returns an empty string for unusable input", () => {
    expect(normalizeFalModelId("")).toBe("");
    expect(normalizeFalModelId("   ")).toBe("");
  });
});

describe("isLikelyFalModelId", () => {
  it("accepts org/model ids with extra path segments", () => {
    expect(isLikelyFalModelId("fal-ai/flux/dev")).toBe(true);
    expect(isLikelyFalModelId("fal-ai/veo3/fast")).toBe(true);
    expect(isLikelyFalModelId("fal-ai/kling-video/v2/master/text-to-video")).toBe(true);
    // Pasted URLs are judged on the normalised id.
    expect(isLikelyFalModelId("https://fal.ai/models/fal-ai/flux/dev")).toBe(true);
  });

  it("rejects the mistakes that 404", () => {
    expect(isLikelyFalModelId("")).toBe(false);
    expect(isLikelyFalModelId("flux")).toBe(false);
    expect(isLikelyFalModelId("fal-ai/")).toBe(false);
    expect(isLikelyFalModelId("/flux")).toBe(false);
    expect(isLikelyFalModelId("fal-ai/flux dev")).toBe(false);
    expect(isLikelyFalModelId("fal ai/flux")).toBe(false);
  });
});
