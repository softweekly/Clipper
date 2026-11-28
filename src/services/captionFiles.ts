import { open, save } from "@tauri-apps/plugin-dialog";
import { api } from "./api";
import type { Caption } from "../types/project";
import {
  captionFormat,
  parseCaptions,
  toSrt,
  toVtt,
  type CaptionCue,
} from "../lib/captions";

export interface ImportedCaptions {
  cues: CaptionCue[];
  path: string;
  format: "srt" | "vtt";
}

export const captionFiles = {
  /** Pick and parse a subtitle file, or return null when cancelled. */
  async importFromFile(): Promise<ImportedCaptions | null> {
    const selected = await open({
      filters: [
        { name: "Subtitles", extensions: ["srt", "vtt"] },
        { name: "All files", extensions: ["*"] },
      ],
      multiple: false,
    });
    if (!selected || Array.isArray(selected)) return null;

    const text = await api.readTextFile(selected);
    return {
      cues: parseCaptions(text),
      path: selected,
      format: captionFormat(selected),
    };
  },

  /** Serialise project captions and write them to a chosen file. */
  async exportToFile(
    captions: Caption[],
    format: "srt" | "vtt",
  ): Promise<string | null> {
    const target = await save({
      defaultPath: `captions.${format}`,
      filters: [
        {
          name: format === "vtt" ? "WebVTT" : "SubRip",
          extensions: [format],
        },
      ],
    });
    if (!target || Array.isArray(target)) return null;

    const cues = captions
      .slice()
      .sort((left, right) => left.startTime - right.startTime)
      .map((caption) => ({
        start: caption.startTime,
        end: caption.endTime,
        text: caption.text,
      }));

    const content = format === "vtt" ? toVtt(cues) : toSrt(cues);
    await api.writeTextFile(target, content);
    return target;
  },
};
