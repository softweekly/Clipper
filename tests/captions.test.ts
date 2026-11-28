import {
  captionFormat,
  formatSrtTime,
  formatVttTime,
  parseCaptions,
  toSrt,
  toVtt,
} from "../src/lib/captions";

describe("parseCaptions", () => {
  it("parses SubRip cues", () => {
    const srt = `1
00:00:01,000 --> 00:00:04,000
Hello world

2
00:00:05,500 --> 00:00:07,250
Second line
`;

    expect(parseCaptions(srt)).toEqual([
      { start: 1, end: 4, text: "Hello world" },
      { start: 5.5, end: 7.25, text: "Second line" },
    ]);
  });

  it("parses WebVTT cues and skips headers, notes, and identifiers", () => {
    const vtt = `WEBVTT

NOTE this is a comment

cue-1
00:00:01.000 --> 00:00:02.500
First caption
`;

    expect(parseCaptions(vtt)).toEqual([
      { start: 1, end: 2.5, text: "First caption" },
    ]);
  });

  it("accepts both comma and dot millisecond separators", () => {
    const text = `1
00:00:01.500 --> 00:00:03,000
Mixed separators
`;
    expect(parseCaptions(text)).toEqual([
      { start: 1.5, end: 3, text: "Mixed separators" },
    ]);
  });

  it("strips HTML and ASS override tags", () => {
    const text = `1
00:00:00,000 --> 00:00:01,000
<i>Hello</i> {\\an8}world
`;
    expect(parseCaptions(text)).toEqual([
      { start: 0, end: 1, text: "Hello world" },
    ]);
  });

  it("ignores malformed blocks", () => {
    expect(parseCaptions("not a subtitle file")).toEqual([]);
  });
});

describe("caption serialisation", () => {
  const cues = [
    { start: 0, end: 1.5, text: "One" },
    { start: 2, end: 3.25, text: "Two\nlines" },
  ];

  it("round-trips through SubRip", () => {
    expect(parseCaptions(toSrt(cues))).toEqual(cues);
  });

  it("round-trips through WebVTT", () => {
    expect(parseCaptions(toVtt(cues))).toEqual(cues);
  });

  it("formats timestamps", () => {
    expect(formatSrtTime(3661.234)).toBe("01:01:01,234");
    expect(formatVttTime(3661.234)).toBe("01:01:01.234");
  });

  it("detects the format from a path or content", () => {
    expect(captionFormat("captions.vtt")).toBe("vtt");
    expect(captionFormat("WEBVTT\n\n...")).toBe("vtt");
    expect(captionFormat("captions.srt")).toBe("srt");
  });
});
