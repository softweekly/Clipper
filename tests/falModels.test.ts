import {
  FAL_IMAGE_TO_VIDEO_EXAMPLES,
  FAL_TEXT_TO_IMAGE_EXAMPLES,
  FAL_TEXT_TO_VIDEO_EXAMPLES,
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

describe("suggested endpoints", () => {
  const lists = [
    ["text-to-video", FAL_TEXT_TO_VIDEO_EXAMPLES],
    ["text-to-image", FAL_TEXT_TO_IMAGE_EXAMPLES],
    ["image-to-video", FAL_IMAGE_TO_VIDEO_EXAMPLES],
  ] as const;

  it("offers only ids that pass the same check the field applies", () => {
    for (const [name, list] of lists) {
      for (const option of list) {
        expect({ list: name, id: option.id, ok: isLikelyFalModelId(option.id) }).toEqual({
          list: name,
          id: option.id,
          ok: true,
        });
        // Suggestions must survive the normaliser unchanged, or picking one
        // would silently edit the id.
        expect(normalizeFalModelId(option.id)).toBe(option.id);
      }
    }
  });

  it("has no duplicates within a list", () => {
    for (const [name, list] of lists) {
      const ids = list.map((option) => option.id);
      expect({ list: name, unique: new Set(ids).size === ids.length }).toEqual({
        list: name,
        unique: true,
      });
    }
  });

  it("keeps the corrected Recraft path, which was `recraft-v3` and 404s", () => {
    expect(FAL_TEXT_TO_IMAGE_EXAMPLES.some((o) => o.id === "fal-ai/recraft/v3/text-to-image")).toBe(true);
    expect(FAL_TEXT_TO_IMAGE_EXAMPLES.some((o) => o.id === "fal-ai/recraft-v3")).toBe(false);
  });
});
