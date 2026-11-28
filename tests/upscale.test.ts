import { upscaleOutputPath } from "../src/lib/upscale";

describe("upscaleOutputPath", () => {
  it("keeps the source extension for the local engine", () => {
    expect(upscaleOutputPath("C:/media/take.mov", "local")).toBe(
      "C:/media/take_upscaled.mov",
    );
    expect(upscaleOutputPath("C:/media/take.mp4", "local")).toBe(
      "C:/media/take_upscaled.mp4",
    );
  });

  it("forces an .mp4 container for the neural engine", () => {
    // fal always returns MP4; keeping `.mov`/`.mkv` would be a container lie.
    expect(upscaleOutputPath("C:/media/take.mov", "neural")).toBe(
      "C:/media/take_upscaled_neural.mp4",
    );
    expect(upscaleOutputPath("C:/media/take.mkv", "neural")).toBe(
      "C:/media/take_upscaled_neural.mp4",
    );
  });

  it("gives the two engines distinct paths so neither overwrites the other", () => {
    const local = upscaleOutputPath("C:/media/take.mp4", "local");
    const neural = upscaleOutputPath("C:/media/take.mp4", "neural");
    expect(local).not.toBe(neural);
  });

  it("does not mangle dots inside folder names", () => {
    expect(upscaleOutputPath("C:/My.Media/take.mp4", "local")).toBe(
      "C:/My.Media/take_upscaled.mp4",
    );
  });

  it("only strips the final extension", () => {
    expect(upscaleOutputPath("C:/media/clip.v2.final.mp4", "local")).toBe(
      "C:/media/clip.v2.final_upscaled.mp4",
    );
  });

  it("appends a suffix when the input has no extension", () => {
    expect(upscaleOutputPath("C:/media/take", "local")).toBe(
      "C:/media/take_upscaled",
    );
    expect(upscaleOutputPath("C:/media/take", "neural")).toBe(
      "C:/media/take_upscaled_neural.mp4",
    );
  });

  it("handles Windows backslash paths", () => {
    expect(upscaleOutputPath("C:\\media\\take.mp4", "local")).toBe(
      "C:\\media\\take_upscaled.mp4",
    );
  });
});
