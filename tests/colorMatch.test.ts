import {
  buildColorMatchCandidates,
  colorSampleTime,
  describeColorMatch,
} from "../src/lib/colorMatch";
import type { MediaAsset, ReferenceAsset } from "../src/types/project";

const asset = (id: string, type: MediaAsset["type"], name = id): MediaAsset => ({
  id,
  path: `/media/${id}.mp4`,
  name,
  duration: 10,
  type,
});

const reference = (
  id: string,
  kind: ReferenceAsset["kind"],
  path: string | null = `/refs/${id}.png`,
): ReferenceAsset => ({
  id,
  name: id,
  path,
  kind,
  description: "",
});

describe("buildColorMatchCandidates", () => {
  it("offers visual media but not audio", () => {
    const candidates = buildColorMatchCandidates(
      [asset("v1", "video"), asset("i1", "image"), asset("a1", "audio")],
      [],
    );
    expect(candidates.map((c) => c.key)).toEqual(["bin:v1", "bin:i1"]);
  });

  it("excludes the clip's own asset", () => {
    const candidates = buildColorMatchCandidates(
      [asset("v1", "video"), asset("v2", "video")],
      [],
      "v1",
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0].key).toBe("bin:v2");
  });

  it("includes video and image references but not style notes", () => {
    const candidates = buildColorMatchCandidates(
      [],
      [reference("r1", "video"), reference("r2", "image"), reference("r3", "style")],
    );
    expect(candidates.map((c) => c.key)).toEqual(["ref:r1", "ref:r2"]);
  });

  it("skips references with no file", () => {
    const candidates = buildColorMatchCandidates([], [reference("r1", "image", null)]);
    expect(candidates).toHaveLength(0);
  });

  it("never collides bin and reference ids", () => {
    // Same underlying id in both lists must still produce distinct option values.
    const candidates = buildColorMatchCandidates(
      [asset("same", "video")],
      [reference("same", "image")],
    );
    expect(candidates.map((c) => c.key)).toEqual(["ref:same", "bin:same"]);
    expect(new Set(candidates.map((c) => c.key)).size).toBe(2);
  });

  it("lists references before media, and labels each source", () => {
    const candidates = buildColorMatchCandidates(
      [asset("v1", "video", "clip.mp4")],
      [reference("r1", "image", "/refs/look.png")],
    );
    expect(candidates[0].source).toBe("reference");
    expect(candidates[0].label).toContain("(reference)");
    expect(candidates[1].source).toBe("bin");
    expect(candidates[1].label).toContain("(media)");
  });

  it("returns an empty list when there is nothing to match against", () => {
    expect(buildColorMatchCandidates([], [], "anything")).toEqual([]);
  });
});

describe("colorSampleTime", () => {
  it("samples a quarter in, avoiding an opening fade", () => {
    expect(colorSampleTime(8)).toBe(2);
    expect(colorSampleTime(100)).toBe(25);
  });

  it("returns zero for an unknown or empty source", () => {
    expect(colorSampleTime(0)).toBe(0);
    expect(colorSampleTime(-5)).toBe(0);
    expect(colorSampleTime(Number.NaN)).toBe(0);
  });

  it("never samples past the end of a very short clip", () => {
    expect(colorSampleTime(0.1)).toBeLessThanOrEqual(0.05);
    expect(colorSampleTime(0.1)).toBeGreaterThanOrEqual(0);
  });
});

describe("describeColorMatch", () => {
  it("names the size of the shift", () => {
    expect(describeColorMatch(0.005, "")).toBe("already a close match");
    expect(describeColorMatch(0.05, "")).toBe("a slight shift");
    expect(describeColorMatch(0.2, "")).toBe("a noticeable shift");
    expect(describeColorMatch(0.6, "")).toBe("a strong shift");
  });

  it("appends the diagnosis when there is one", () => {
    expect(describeColorMatch(0.2, "reference is brighter")).toBe(
      "a noticeable shift: reference is brighter",
    );
  });

  it("ignores a blank diagnosis", () => {
    expect(describeColorMatch(0.2, "   ")).toBe("a noticeable shift");
  });
});

describe("reference durations", () => {
  it("carries a reference's probed duration into the candidate", () => {
    const candidates = buildColorMatchCandidates(
      [],
      [reference("r1", "video", "/refs/look.mp4")].map((entry) => ({
        ...entry,
        duration: 20,
      })),
    );
    expect(candidates[0].duration).toBe(20);
    // A known duration means the matcher samples a quarter in, not frame zero.
    expect(colorSampleTime(candidates[0].duration)).toBe(5);
  });

  it("falls back to frame zero when the bank has no duration (older indexes)", () => {
    const candidates = buildColorMatchCandidates([], [reference("r1", "image")]);
    expect(candidates[0].duration).toBe(0);
    expect(colorSampleTime(candidates[0].duration)).toBe(0);
  });
});
