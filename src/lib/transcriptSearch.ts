import type { TranscriptionSegment } from "../types/project";

export interface TranscriptToken {
  word: string;
  raw: string;
  start: number;
  end: number;
}

export interface TranscriptMatch {
  start: number;
  end: number;
  text: string;
  score: number;
}

export interface FindOptions {
  fuzzy?: boolean;
  minScore?: number;
  limit?: number;
}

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

    index += chosen.size - 1;
  }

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
  matchCount: number;
}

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

export function intersectWindows(
  windows: SourceWindow[],
  clipOffset: number,
  sourceSpan: number,
): { start: number; end: number }[] {
  const sourceEnd = clipOffset + Math.max(0, sourceSpan);
  return windows
    .map((window) => ({
      start: Math.max(window.start, clipOffset),
      end: Math.min(window.end, sourceEnd),
    }))
    .filter((window) => window.end - window.start > 0.01);
}
