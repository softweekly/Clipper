import { api } from "./api";
import { fileSrc } from "../utils/fileSrc";

/** Resolved thumbnail URLs, keyed by source + time. */
const thumbnailCache = new Map<string, string>();
/** In-flight requests, so concurrent components share one extraction. */
const inFlight = new Map<string, Promise<string | null>>();
/** Full filmstrips keyed by source + count. */
const filmstripCache = new Map<string, string[]>();

/** Maximum thumbnails per filmstrip; more does not help and costs CPU. */
const MAX_FILMSTRIP_FRAMES = 16;

export async function getThumbnail(path: string, time: number = 0): Promise<string | null> {
  if (!path) return null;

  const cacheKey = `${path}@${time.toFixed(2)}`;
  const cached = thumbnailCache.get(cacheKey);
  if (cached) return cached;

  const pending = inFlight.get(cacheKey);
  if (pending) return pending;

  const job = api
    .getCachedThumbnails(path, time + 1, 1)
    .then((paths) => {
      const first = paths?.[0];
      if (!first) return null;
      const url = fileSrc(first) ?? null;
      if (url) thumbnailCache.set(cacheKey, url);
      return url;
    })
    .catch(() => null)
    .finally(() => {
      inFlight.delete(cacheKey);
    });

  inFlight.set(cacheKey, job);
  return job;
}

export async function getFilmstrip(
  path: string,
  duration: number,
  count: number = 10,
): Promise<string[]> {
  if (!path || duration <= 0 || count <= 0) return [];

  const frames = Math.min(count, MAX_FILMSTRIP_FRAMES);
  const cacheKey = `${path}@${duration.toFixed(2)}#${frames}`;
  const cached = filmstripCache.get(cacheKey);
  if (cached) return cached;

  try {
    const thumbs = await api.getCachedThumbnails(path, duration, frames);
    const urls = (thumbs ?? []).map((thumb) => fileSrc(thumb) ?? thumb).filter(Boolean);
    if (urls.length > 0) filmstripCache.set(cacheKey, urls);
    return urls;
  } catch {
    return [];
  }
}
