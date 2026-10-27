import type { TranscriptionSegment } from "../types/project";

/**
 * Transcript matching for text-based editing.
 *
 * Whisper transcripts are imperfect ("It's bad" may come back as "its bad" or
 * "it is bad"), and users type phrases without punctuation. Matching therefore
 * normalises text and, by default, tolerates a small token-level difference so a
 * phrase still lands on the right moment.
 */

export interface TranscriptToken {
  /** Normalised word used for comparison. */
  word: string;
  /** Original spelling, for display. */
  raw: string;
  start: number;
  end: number;
}

export interface TranscriptMatch {
  start: number;
  end: number;
  text: string;
  /** 1 = exact token match, lower values allow typos. */
  score: number;
}

export interface FindOptions {
  /** Tolerate small differences (default true). */
  fuzzy?: boolean;
  /** Minimum similarity for fuzzy matches (0..1, default 0.72). */
  minScore?: number;
  /** Maximum matches to return (default 500). */
  limit?: number;
}

/** Lowercase, drop punctuation/apostrophes, collapse whitespace. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9äöüßáéíóúñç ]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function words(text: string): string[] {
  const normalized = normalizeText(text);
  return normalized ? normalized.split(" ") : [];
}

/**
 * Flatten a transcript into timed tokens.
 *
 * Segment timing is distributed across its words by word length, which is
 * accurate enough for cutting and avoids needing word-level timestamps.
 */
export function tokenizeTranscript(segments: TranscriptionSegment[]): TranscriptToken[] {
  const tokens: TranscriptToken[] = [];

  for (const segment of segments) {
    const rawWords = segment.text.trim().split(/\s+/).filter(Boolean);
    if (rawWords.length === 0) continue;

    const duration = Math.max(0, segment.end - segment.start);
    const weights = rawWords.map((word) => Math.max(1, normalizeText(word).length || 1));
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    let cursor = segment.start;

    rawWords.forEach((raw, index) => {
      const span = totalWeight > 0 ? (weights[index] / totalWeight) * duration : 0;
      const start = cursor;
      const end = index === rawWords.length - 1 ? segment.end : cursor + span;
      cursor = end;
      tokens.push({ word: normalizeText(raw), raw, start, end });
    });
  }

  return tokens;
}

function characterDistance(left: string, right: string): number {
  const rows = left.length + 1;
  const cols = right.length + 1;
  const table: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));

  for (let i = 0; i < rows; i += 1) table[i][0] = i;
  for (let j = 0; j < cols; j += 1) table[0][j] = j;

  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      table[i][j] = Math.min(
        table[i - 1][j] + 1,
        table[i][j - 1] + 1,
        table[i - 1][j - 1] + cost,
      );
    }
  }
  return table[left.length][right.length];
}

/**
 * Find every time a phrase is spoken.
 *
 * Comparison ignores case, punctuation, and whitespace, so Whisper's
 * "It's bad." / "Its bad" / "It is bad" all match a query of "it's bad". A
 * token window may stretch or shrink by two words, which covers split or merged
 * words, and the score reports how close the match is.
 */
export function findTranscriptMatches(
  segments: TranscriptionSegment[],
  query: string,
  options: FindOptions = {},
): TranscriptMatch[] {
  const fuzzy = options.fuzzy ?? true;
  const minScore = options.minScore ?? 0.8;
  const limit = options.limit ?? 500;

  const queryWords = words(query);
  if (queryWords.length === 0) return [];
  const queryJoined = queryWords.join("");

  const tokens = tokenizeTranscript(segments);
  if (tokens.length === 0) return [];

  const baseSize = queryWords.length;
  const candidates: TranscriptMatch[] = [];
  const sizes = fuzzy
    ? [0, -1, 1, -2, 2].map((delta) => baseSize + delta).filter((size) => size >= 1)
    : [baseSize];

  for (let index = 0; index < tokens.length; index += 1) {
    let best: { score: number; size: number } | null = null;
    let exactSize = 0;

    for (const size of sizes) {
      if (index + size > tokens.length) continue;
      const window = tokens.slice(index, index + size);
      const joined = window.map((token) => token.word).join("");

      if (joined === queryJoined) {
        exactSize = size;
        break;
      }
      if (!fuzzy) continue;

      const distance = characterDistance(joined, queryJoined);
      const score = 1 - distance / Math.max(joined.length, queryJoined.length);
      if (!best || score > best.score) best = { score, size };
    }

    const chosen = exactSize > 0 ? { score: 1, size: exactSize } : best;
    if (!chosen || chosen.score < minScore) continue;

    const window = tokens.slice(index, index + chosen.size);
    candidates.push({
      start: window[0].start,
      end: window[window.length - 1].end,
      text: window.map((token) => token.raw).join(" "),
      score: Math.min(1, Math.max(0, chosen.score)),
    });

    // Consume the matched words so one phrase yields one hit.
    index += chosen.size - 1;
  }

  // Collapse overlapping hits, keeping the best score.
  const chosenMatches: TranscriptMatch[] = [];
  for (const candidate of candidates.sort((a, b) => a.start - b.start || b.score - a.score)) {
    const previous = chosenMatches[chosenMatches.length - 1];
    if (previous && candidate.start < previous.end - 0.01) {
      if (candidate.score > previous.score) chosenMatches[chosenMatches.length - 1] = candidate;
      continue;
    }
    chosenMatches.push(candidate);
  }

  return chosenMatches.slice(0, limit);
}

export interface SourceWindow {
  start: number;
  end: number;
  /** Matches that produced (or merged into) this window. */
  matchCount: number;
}

/**
 * Expand matches into source-time windows, merging overlaps.
 *
 * `before`/`after` are handles around each hit; when two windows overlap (common
 * with generous handles) the union is used so footage is never duplicated.
 */
export function buildSourceWindows(
  matches: TranscriptMatch[],
  before: number,
  after: number,
  sourceDuration?: number,
): SourceWindow[] {
  const pad = (value: number) => Math.max(0, value);
  const windows: SourceWindow[] = [];

  for (const match of matches) {
    const start = pad(match.start - pad(before));
    const end = pad(match.end + pad(after));
    const clampedEnd =
      sourceDuration && sourceDuration > 0 ? Math.min(end, sourceDuration) : end;
    if (clampedEnd - start <= 0.01) continue;

    const previous = windows[windows.length - 1];
    if (previous && start <= previous.end + 0.01) {
      previous.end = Math.max(previous.end, clampedEnd);
      previous.matchCount += 1;
      continue;
    }
    windows.push({ start, end: clampedEnd, matchCount: 1 });
  }

  return windows;
}

/** Clamp `[start, end]` source ranges to a clip's visible span. */
export function intersectWindows(
  windows: SourceWindow[],
  clipOffset: number,
  clipDuration: number,
  speed: number,
): { start: number; end: number }[] {
  const sourceEnd = clipOffset + clipDuration * speed;
  return windows
    .map((window) => ({
      start: Math.max(window.start, clipOffset),
      end: Math.min(window.end, sourceEnd),
    }))
    .filter((window) => window.end - window.start > 0.01);
}
