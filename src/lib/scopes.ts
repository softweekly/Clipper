export interface ScopeData {
  histogram: {
    r: number[];
    g: number[];
    b: number[];
    luma: number[];
  };
  waveform: {
    width: number;
    height: number;
    /** Density indexed by `row * width + column`. */
    luma: Uint32Array;
    r: Uint32Array;
    g: Uint32Array;
    b: Uint32Array;
  };
  vectorscope: {
    size: number;
    /** Density indexed by `y * size + x` (V, U). */
    density: Uint32Array;
  };
}

export const WAVEFORM_WIDTH = 256;
export const WAVEFORM_HEIGHT = 128;
export const VECTORSCOPE_SIZE = 128;

function lumaOf(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Compute histogram, waveform, RGB parade, and vectorscope densities from one
 * preview frame. The input is intentionally small (the panel samples a 160×90
 * canvas), so this is cheap enough to run a few times per second.
 */
export function computeScopes(image: ImageData): ScopeData {
  const { data, width, height } = image;
  const histogram = {
    r: new Array<number>(256).fill(0),
    g: new Array<number>(256).fill(0),
    b: new Array<number>(256).fill(0),
    luma: new Array<number>(256).fill(0),
  };
  const lumaWave = new Uint32Array(WAVEFORM_WIDTH * WAVEFORM_HEIGHT);
  const rWave = new Uint32Array(WAVEFORM_WIDTH * WAVEFORM_HEIGHT);
  const gWave = new Uint32Array(WAVEFORM_WIDTH * WAVEFORM_HEIGHT);
  const bWave = new Uint32Array(WAVEFORM_WIDTH * WAVEFORM_HEIGHT);
  const density = new Uint32Array(VECTORSCOPE_SIZE * VECTORSCOPE_SIZE);
  const center = VECTORSCOPE_SIZE / 2;
  const uvScale = center / 255;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const r = data[offset];
      const g = data[offset + 1];
      const b = data[offset + 2];
      const luma = Math.min(255, Math.round(lumaOf(r, g, b)));

      histogram.r[r]++;
      histogram.g[g]++;
      histogram.b[b]++;
      histogram.luma[luma]++;

      const column = Math.min(
        WAVEFORM_WIDTH - 1,
        Math.floor((x / width) * WAVEFORM_WIDTH),
      );
      const row = (value: number) =>
        Math.min(
          WAVEFORM_HEIGHT - 1,
          Math.floor(((255 - value) / 255) * WAVEFORM_HEIGHT),
        );
      lumaWave[row(luma) * WAVEFORM_WIDTH + column]++;
      rWave[row(r) * WAVEFORM_WIDTH + column]++;
      gWave[row(g) * WAVEFORM_WIDTH + column]++;
      bWave[row(b) * WAVEFORM_WIDTH + column]++;

      const u = Math.round((b - luma) * uvScale + center);
      const v = Math.round((r - luma) * uvScale + center);
      if (u >= 0 && u < VECTORSCOPE_SIZE && v >= 0 && v < VECTORSCOPE_SIZE) {
        density[v * VECTORSCOPE_SIZE + u]++;
      }
    }
  }

  return {
    histogram,
    waveform: {
      width: WAVEFORM_WIDTH,
      height: WAVEFORM_HEIGHT,
      luma: lumaWave,
      r: rWave,
      g: gWave,
      b: bWave,
    },
    vectorscope: { size: VECTORSCOPE_SIZE, density },
  };
}

function maxOf(...arrays: ArrayLike<number>[]): number {
  let max = 1;
  for (const values of arrays) {
    for (let i = 0; i < values.length; i++) {
      if (values[i] > max) max = values[i];
    }
  }
  return max;
}

export function drawWaveform(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scopes: ScopeData,
): void {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  const { width: sw, height: sh, luma } = scopes.waveform;
  const max = maxOf(luma);
  const image = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = Math.min(sw - 1, Math.floor((x / width) * sw));
      const sy = Math.min(sh - 1, Math.floor((y / height) * sh));
      const alpha = Math.min(1, luma[sy * sw + sx] / max);
      const offset = (y * width + x) * 4;
      image.data[offset] = 34;
      image.data[offset + 1] = 197;
      image.data[offset + 2] = 94;
      image.data[offset + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(image, 0, 0);
}

export function drawParade(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scopes: ScopeData,
): void {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  const { width: sw, height: sh, r, g, b } = scopes.waveform;
  const max = maxOf(r, g, b);
  const third = Math.max(1, Math.floor(width / 3));
  const channels = [
    { data: r, color: [239, 68, 68] as const },
    { data: g, color: [34, 197, 94] as const },
    { data: b, color: [59, 130, 246] as const },
  ];
  const image = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const channelIndex = Math.min(2, Math.floor(x / third));
      const channel = channels[channelIndex];
      const localX = x - channelIndex * third;
      const sx = Math.min(sw - 1, Math.floor((localX / third) * sw));
      const sy = Math.min(sh - 1, Math.floor((y / height) * sh));
      const alpha = Math.min(1, channel.data[sy * sw + sx] / max);
      const offset = (y * width + x) * 4;
      image.data[offset] = channel.color[0];
      image.data[offset + 1] = channel.color[1];
      image.data[offset + 2] = channel.color[2];
      image.data[offset + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(image, 0, 0);
}

export function drawVectorscope(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scopes: ScopeData,
): void {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  const { size, density } = scopes.vectorscope;
  const max = maxOf(density);
  const image = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = Math.min(size - 1, Math.floor((x / width) * size));
      const sy = Math.min(size - 1, Math.floor((y / height) * size));
      const t = Math.min(1, density[sy * size + sx] / max);
      const offset = (y * width + x) * 4;
      // Simple heat ramp: dark -> green -> yellow -> red.
      image.data[offset] = Math.round(255 * Math.min(1, t * 2));
      image.data[offset + 1] = Math.round(255 * Math.min(1, t * 1.5));
      image.data[offset + 2] = Math.round(80 * (1 - t));
      image.data[offset + 3] = Math.round(t * 255);
    }
  }
  ctx.putImageData(image, 0, 0);
}

export function drawHistogram(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scopes: ScopeData,
): void {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  const { r, g, b, luma } = scopes.histogram;
  const max = maxOf(r, g, b, luma);
  const channels = [
    { data: luma, color: "rgba(255,255,255,0.28)" },
    { data: r, color: "rgba(239,68,68,0.55)" },
    { data: g, color: "rgba(34,197,94,0.55)" },
    { data: b, color: "rgba(59,130,246,0.55)" },
  ];
  for (const channel of channels) {
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * width;
      const y = height - (channel.data[i] / max) * height;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fillStyle = channel.color;
    ctx.fill();
  }
}
