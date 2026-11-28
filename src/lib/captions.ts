export interface CaptionCue {
  /** Seconds from the start of the program. */
  start: number;
  end: number;
  text: string;
}

const TIMING =
  /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;

function timestamp(
  hours: string,
  minutes: string,
  seconds: string,
  fraction: string,
): number {
  const millis = Number(fraction.padEnd(3, "0").slice(0, 3)) / 1000;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + millis;
}

/** Remove HTML tags and ASS/WebVTT override tags from cue text. */
function cleanCueText(text: string): string {
  return text
    .replace(/\{[^}]*\}/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

/**
 * Parse SubRip (.srt) or WebVTT (.vtt) text into captions.
 *
 * Both formats share the same `HH:MM:SS,mmm --> HH:MM:SS,mmm` timing line, so a
 * single parser handles both. Cue identifiers, the `WEBVTT` header, and
 * `NOTE`/`STYLE`/`REGION` blocks are skipped.
 */
export function parseCaptions(text: string): CaptionCue[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const cues: CaptionCue[] = [];

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    if (/^WEBVTT/i.test(trimmed)) continue;
    if (/^(NOTE|STYLE|REGION)\b/i.test(trimmed)) continue;

    const lines = trimmed.split("\n");
    const timingIndex = lines.findIndex((line) => TIMING.test(line));
    if (timingIndex === -1) continue;

    const match = lines[timingIndex].match(TIMING);
    if (!match) continue;

    const start = timestamp(match[1], match[2], match[3], match[4]);
    const end = timestamp(match[5], match[6], match[7], match[8]);
    const cleaned = cleanCueText(lines.slice(timingIndex + 1).join("\n"));
    if (!cleaned || end <= start) continue;

    cues.push({ start, end, text: cleaned });
  }

  cues.sort((left, right) => left.start - right.start);
  return cues;
}

function pad(value: number, size = 2): string {
  return Math.floor(value).toString().padStart(size, "0");
}

export function formatSrtTime(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const ms = totalMs % 1000;
  const s = Math.floor(totalMs / 1000) % 60;
  const m = Math.floor(totalMs / 60_000) % 60;
  const h = Math.floor(totalMs / 3_600_000);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

export function formatVttTime(seconds: number): string {
  return formatSrtTime(seconds).replace(",", ".");
}

export function toSrt(cues: CaptionCue[]): string {
  return cues
    .map(
      (cue, index) =>
        `${index + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\n${cue.text.trim()}\n`,
    )
    .join("\n");
}

export function toVtt(cues: CaptionCue[]): string {
  const body = cues
    .map(
      (cue) =>
        `${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}\n${cue.text.trim()}\n`,
    )
    .join("\n");
  return `WEBVTT\n\n${body}`;
}

/** Guess the format from a file name or from the first non-empty line. */
export function captionFormat(pathOrText: string): "srt" | "vtt" {
  if (/\.vtt\b/i.test(pathOrText)) return "vtt";
  if (/^\s*WEBVTT/i.test(pathOrText)) return "vtt";
  return "srt";
}
