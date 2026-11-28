import { computeScopes } from "../src/lib/scopes";

function frame(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = rgba[0];
    data[i * 4 + 1] = rgba[1];
    data[i * 4 + 2] = rgba[2];
    data[i * 4 + 3] = rgba[3];
  }
  return { data, width, height } as ImageData;
}

describe("computeScopes", () => {
  it("histograms a black frame into the darkest bins", () => {
    const scopes = computeScopes(frame(2, 2, [0, 0, 0, 255]));
    expect(scopes.histogram.luma[0]).toBe(4);
    expect(scopes.histogram.r[0]).toBe(4);
  });

  it("histograms a white frame into the brightest bins", () => {
    const scopes = computeScopes(frame(2, 2, [255, 255, 255, 255]));
    expect(scopes.histogram.luma[255]).toBe(4);
    expect(scopes.histogram.r[255]).toBe(4);
  });

  it("separates the colour channels", () => {
    const scopes = computeScopes(frame(1, 1, [255, 0, 0, 255]));
    expect(scopes.histogram.r[255]).toBe(1);
    expect(scopes.histogram.g[0]).toBe(1);
    expect(scopes.histogram.b[0]).toBe(1);
  });

  it("fills waveform and vectorscope densities", () => {
    const scopes = computeScopes(frame(8, 8, [128, 128, 128, 255]));
    const waveTotal = scopes.waveform.luma.reduce(
      (sum, value) => sum + value,
      0,
    );
    const vectorTotal = scopes.vectorscope.density.reduce(
      (sum, value) => sum + value,
      0,
    );
    expect(waveTotal).toBe(64);
    expect(vectorTotal).toBe(64);
  });
});
