import { api } from "./api";
import { convertFileSrc } from "@tauri-apps/api/core";

const cache = new Map<string, string>();

export async function getThumbnail(path: string, time: number = 0): Promise<string | null> {
  if (!path) return null;

  const cacheKey = `${path}@${time.toFixed(2)}`;
  if (cache.has(cacheKey)) {
    return cache.get(cacheKey)!;
  }

  const outDir = `clipper-thumbs-${Date.now()}`;
  try {
    const [thumbPath] = await api.extractThumbnails(path, outDir, time + 1, 1);
    if (!thumbPath) return null;
    const url = convertFileSrc(thumbPath);
    cache.set(cacheKey, url);
    return url;
  } catch {
    return null;
  }
}

export async function getFilmstrip(
  path: string,
  duration: number,
  count: number = 10,
): Promise<string[]> {
  if (!path || duration <= 0 || count <= 0) return [];

  try {
    const thumbs = await api.extractThumbnails(path, `clipper-film-${Date.now()}`, duration, count);
    return thumbs.map((p) => convertFileSrc(p));
  } catch {
    return [];
  }
}
