import type { MediaAsset, ReferenceAsset } from "../types/project";

/**
 * A source the user can match a clip's look against.
 *
 * `key` is the option value in the picker: `bin:<id>` for a media-bin asset and
 * `ref:<id>` for a Reference Bank entry, so the two lists can never collide.
 */
export interface ColorMatchCandidate {
  key: string;
  label: string;
  path: string;
  source: "bin" | "reference";
  /** Source duration in seconds, 0 when unknown. */
  duration: number;
}

const isVisual = (type: string): boolean => type === "video" || type === "image";

/**
 * Build the reference picker's options.
 *
 * Audio-only media is excluded (there is nothing to grade), as is the clip's own
 * asset — matching a clip to itself is always a no-op and only clutters the list.
 */
export function buildColorMatchCandidates(
  mediaBin: MediaAsset[],
  references: ReferenceAsset[],
  excludeAssetId?: string,
): ColorMatchCandidate[] {
  const fromBin = mediaBin.flatMap<ColorMatchCandidate>((asset) =>
    asset.path && isVisual(asset.type) && asset.id !== excludeAssetId
      ? [
          {
            key: `bin:${asset.id}`,
            label: `${asset.name} (media)`,
            path: asset.path,
            source: "bin",
            duration: asset.duration ?? 0,
          },
        ]
      : [],
  );

  const fromReferences = references.flatMap<ColorMatchCandidate>((reference) =>
    reference.path && (reference.kind === "image" || reference.kind === "video")
      ? [
          {
            key: `ref:${reference.id}`,
            label: `${reference.name?.trim() || reference.id} (reference)`,
            path: reference.path,
            source: "reference",
            // Known once the bank probed the file on add; older indexes have none.
            duration: reference.duration ?? 0,
          },
        ]
      : [],
  );

  return [...fromReferences, ...fromBin];
}

/**
 * Frame to sample from a reference source.
 *
 * A quarter in, not frame zero: openings are often a fade from black, which
 * would report a luma of ~0 and produce a wildly brightening correction.
 */
export function colorSampleTime(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  const quarter = duration * 0.25;
  const clamped = Math.min(quarter, Math.max(0, duration - 0.05));
  return Math.round(clamped * 1000) / 1000;
}

function verdictFor(difference: number): string {
  if (difference < 0.02) return "already a close match";
  if (difference < 0.1) return "a slight shift";
  if (difference < 0.25) return "a noticeable shift";
  return "a strong shift";
}

/** How much a match changed things, in words, for the panel's note. */
export function describeColorMatch(difference: number, diagnosis: string): string {
  const trimmed = diagnosis.trim();
  const verdict = verdictFor(difference);
  return trimmed ? `${verdict}: ${trimmed}` : verdict;
}
