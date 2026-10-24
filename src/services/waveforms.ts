import { api } from "./api";

const cache = new Map<string, Promise<number[]>>();

export async function getWaveform(path: string, sampleCount: number): Promise<number[]> {
  const key = `${path}:${sampleCount}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const promise = api.extractWaveform(path, sampleCount).catch((e) => {
    console.error("Waveform extraction failed", e);
    return new Array(sampleCount).fill(0.05);
  });

  cache.set(key, promise);
  return promise;
}
