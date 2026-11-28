/**
 * fal.ai endpoint ids.
 *
 * fal's catalogue moves fast, so this list is **examples, not a catalogue**: it
 * seeds the settings field and nothing more. The field itself is free text, so
 * you can paste the id of any model you can open on fal.ai/models — that is the
 * only reliable way to get a current one.
 */

export interface FalModelOption {
  id: string;
  name: string;
}

/** Where to copy an endpoint id from. */
export const FAL_MODELS_URL = "https://fal.ai/models";

/**
 * Shortcuts offered in the picker.
 *
 * Every id below was checked against its model page on 2026-10-29. Verify with:
 *
 *   curl https://fal.ai/models/<id>/llms.txt | grep "Model ID"
 *
 * Four of the ids that used to ship here were unusable: `mochi-1` and
 * `kling-video/v1/standard` no longer exist, `recraft-v3` is actually
 * `recraft/v3/text-to-image`, and `flux-realism` is a private model. fal retires
 * endpoints without notice, so treat this as a shortlist, never a catalogue.
 */
export const FAL_TEXT_TO_VIDEO_EXAMPLES: FalModelOption[] = [
  { id: "alibaba/wan-3.0/reference-to-video", name: "Wan 3.0 (Ref-to-Video)" },
  { id: "fal-ai/luma-dream-machine", name: "Luma Dream Machine" },
  { id: "fal-ai/minimax/video-01", name: "MiniMax Video-01" },
  { id: "fal-ai/kling-video/v2.5-turbo/pro/text-to-video", name: "Kling 2.5 Turbo Pro" },
  { id: "fal-ai/veo3.1", name: "Veo 3.1 (with sound)" },
];

export const FAL_TEXT_TO_IMAGE_EXAMPLES: FalModelOption[] = [
  { id: "fal-ai/flux/dev", name: "FLUX.1 [dev]" },
  { id: "fal-ai/flux-pro/v1.1", name: "FLUX Pro 1.1" },
  { id: "fal-ai/recraft/v3/text-to-image", name: "Recraft v3" },
];

export const FAL_IMAGE_TO_VIDEO_EXAMPLES: FalModelOption[] = [
  { id: "alibaba/wan-3.0/reference-to-video", name: "Wan 3.0 (Ref-to-Video)" },
  { id: "fal-ai/luma-dream-machine", name: "Luma Dream Machine" },
  { id: "fal-ai/minimax/hailuo-2.3/standard/image-to-video", name: "Hailuo 2.3 Standard" },
  { id: "fal-ai/kling-video/v2.5-turbo/pro/image-to-video", name: "Kling 2.5 Turbo Pro" },
];

/**
 * Upscale endpoints.
 *
 * The first entry is the app's default when the field is left blank. Like every
 * other id here it is a shortcut, not a promise that the endpoint still exists —
 * check `https://fal.ai/models` before you rely on it.
 *
 * These are video endpoints: the neural path posts `video_url`, so stills use the
 * local Lanczos path instead.
 */
export const FAL_UPSCALE_EXAMPLES: FalModelOption[] = [
  { id: "fal-ai/topaz/upscale/video", name: "Topaz Video Upscale (default)" },
];

/**
 * Reduce a pasted value to a bare endpoint id.
 *
 * People paste whatever the model page shows: a bare id, a full URL, or a URL
 * with trailing junk. The backend builds `https://queue.fal.run/{id}`, so only
 * the path matters. An unusable value comes back as an empty string.
 */
export function normalizeFalModelId(input: string): string {
  let value = input.trim();
  // Strip wrapping quotes or backticks people copy along with the id.
  value = value.replace(/^[`"'<]+/, "").replace(/[`"'>]+$/, "").trim();
  if (!value) return "";

  value = value
    .replace(/^https?:\/\//i, "")
    .replace(/^(www\.)?fal\.ai\/models\//i, "")
    .replace(/^(queue\.)?fal\.run\//i, "")
    .replace(/^(www\.)?fal\.ai\//i, "");

  // Drop query strings, fragments and docs anchors.
  value = value.split(/[?#]/)[0];

  // Model pages link to "…/<id>/api" for the API tab.
  value = value.replace(/\/api\/?$/i, "");

  return value.replace(/^\/+/, "").replace(/\/+$/, "").trim();
}

/**
 * Cheap structural check, not a lookup.
 *
 * fal ids are `<org>/<model>` and may have more path segments. This only catches
 * obvious typos like "flux" or "fal-ai/" so the field can warn before a request
 * 404s.
 */
export function isLikelyFalModelId(value: string): boolean {
  const id = normalizeFalModelId(value);
  if (!id) return false;
  if (/\s/.test(id)) return false;
  return /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/i.test(id);
}
