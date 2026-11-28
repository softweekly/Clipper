import {
  buildSourceWindows,
  findTranscriptMatches,
  intersectWindows,
  normalizeText,
  tokenizeTranscript,
} from "../src/lib/transcriptSearch";
import type { TranscriptionSegment } from "../src/types/project";

const transcript: TranscriptionSegment[] = [
  { start: 0, end: 3, text: "So today we are looking at the new camera." },
  { start: 3, end: 6, text: "Honestly, It's bad." },
  { start: 6, end: 9, text: "The autofocus hunts in low light." },
  { start: 9, end: 12, text: "I think it is bad for the price." },
  { start: 12, end: 15, text: "But the battery is great." },
  { start: 15, end: 18, text: "So yeah, its bad." },
];

describe("normalizeText", () => {
  it("lowercases and strips punctuation and apostrophes", () => {
    expect(normalizeText("It's BAD!!")).toBe("its bad");
    expect(normalizeText("  “Quoted” — text…  ")).toBe("quoted text");
  });
});

describe("tokenizeTranscript", () => {
  it("produces timed tokens inside each segment", () => {
    const tokens = tokenizeTranscript([{ start: 2, end: 4, text: "one two three four" }]);
    expect(tokens).toHaveLength(4);
    expect(tokens[0].start).toBeCloseTo(2, 5);
    expect(tokens[3].end).toBeCloseTo(4, 5);
    // Times must increase monotonically inside the segment.
    for (let index = 1; index < tokens.length; index += 1) {
      expect(tokens[index].start).toBeGreaterThanOrEqual(tokens[index - 1].start);
    }
  });

  it("handles empty and whitespace segments", () => {
    expect(tokenizeTranscript([{ start: 0, end: 1, text: "   " }])).toEqual([]);
  });
});

describe("findTranscriptMatches", () => {
  it("finds a phrase with punctuation and case differences", () => {
    const matches = findTranscriptMatches(transcript, "it's bad");
    expect(matches.length).toBeGreaterThanOrEqual(3);
    expect(matches[0].score).toBe(1);
    expect(matches[0].text.toLowerCase()).toContain("bad");
  });

  it("matches when the transcript expands the contraction (it is bad)", () => {
    const matches = findTranscriptMatches(transcript, "it's bad", { fuzzy: true });
    const times = matches.map((match) => match.start);
    // 9s is the "I think it is bad for the price." occurrence.
    expect(times.some((time) => Math.abs(time - 9.7) < 1)).toBe(true);
  });

  it("matches a phrase with no apostrophe in the transcript (Whisper typo)", () => {
    const matches = findTranscriptMatches(transcript, "its bad");
    expect(matches.length).toBeGreaterThanOrEqual(3);
  });

  it("does not match a different phrase", () => {
    expect(findTranscriptMatches(transcript, "it was good")).toEqual([]);
  });

  it("supports exact-only matching", () => {
    const exactOnly = findTranscriptMatches(transcript, "it is bad", { fuzzy: false });
    expect(exactOnly).toHaveLength(1);
    const fuzzyOnly = findTranscriptMatches(transcript, "it's bad", { fuzzy: false });
    // "It's bad." and "its bad." normalize identically, so two exact hits.
    expect(fuzzyOnly).toHaveLength(2);
  });

  it("is case and whitespace insensitive", () => {
    expect(findTranscriptMatches(transcript, "  BUT THE BATTERY  ")).toHaveLength(1);
  });

  it("respects the limit", () => {
    const matches = findTranscriptMatches(transcript, "bad", { limit: 1 });
    expect(matches).toHaveLength(1);
  });

  it("returns nothing for empty input", () => {
    expect(findTranscriptMatches(transcript, "   ")).toEqual([]);
    expect(findTranscriptMatches([], "anything")).toEqual([]);
  });

  it("collapses overlapping candidate windows into one hit", () => {
    const matches = findTranscriptMatches(transcript, "the");
    const starts = matches.map((match) => match.start);
    const unique = new Set(starts.map((start) => start.toFixed(2)));
    expect(unique.size).toBe(starts.length);
  });
});

describe("buildSourceWindows", () => {
  const matches = findTranscriptMatches(transcript, "it's bad");

  it("pads matches by the requested handles", () => {
    const windows = buildSourceWindows([{ start: 10, end: 11, text: "", score: 1 }], 10, 10, 100);
    expect(windows).toHaveLength(1);
    expect(windows[0].start).toBe(0);
    expect(windows[0].end).toBe(21);
  });

  it("merges overlapping windows so footage is never duplicated", () => {
    const windows = buildSourceWindows(matches, 10, 10, 30);
    expect(windows.length).toBeLessThan(matches.length);
    for (let index = 1; index < windows.length; index += 1) {
      expect(windows[index].start).toBeGreaterThan(windows[index - 1].end - 0.011);
    }
    expect(windows.every((window) => window.matchCount >= 1)).toBe(true);
  });

  it("clamps to the source duration", () => {
    const windows = buildSourceWindows([{ start: 1, end: 2, text: "", score: 1 }], 10, 10, 3);
    expect(windows[0].start).toBe(0);
    expect(windows[0].end).toBe(3);
  });
});

describe("intersectWindows", () => {
  it("clips source windows to the visible part of a clip", () => {
    const visible = intersectWindows(
      [{ start: 0, end: 10, matchCount: 1 }, { start: 20, end: 30, matchCount: 1 }],
      5,
      // A 10s clip at 1x consumes 10s of source.
      10,
    );
    expect(visible).toEqual([{ start: 5, end: 10 }]);
  });

  it("honours a source span larger than the clip duration", () => {
    // A 2x clip showing 5s covers 10s of source.
    const visible = intersectWindows([{ start: 8, end: 9, matchCount: 1 }], 4, 10);
    expect(visible).toEqual([{ start: 8, end: 9 }]);
  });

  it("drops windows past the end of the visible source", () => {
    const visible = intersectWindows(
      [{ start: 10, end: 14, matchCount: 1 }, { start: 14, end: 20, matchCount: 1 }],
      0,
      14,
    );
    expect(visible).toEqual([{ start: 10, end: 14 }]);
  });
});
