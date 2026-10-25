import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ResolutionPreset = "source" | "4k" | "1080p" | "720p" | "540p" | "1080x1920" | "720x1280";
export type CodecPreset = "auto" | "h264" | "hevc" | "prores";
export type BitratePreset = "auto" | "8M" | "12M" | "20M" | "40M" | "80M";

export interface ExportPreset {
  id: string;
  name: string;
  resolution: ResolutionPreset;
  codec: CodecPreset;
  bitrate: BitratePreset;
  custom?: boolean;
}

export const BUILT_IN_PRESETS: ExportPreset[] = [
  {
    id: "source",
    name: "Source",
    resolution: "source",
    codec: "auto",
    bitrate: "auto",
  },
  {
    id: "youtube-1080p",
    name: "YouTube 1080p",
    resolution: "1080p",
    codec: "h264",
    bitrate: "12M",
  },
  {
    id: "youtube-4k",
    name: "YouTube 4K",
    resolution: "4k",
    codec: "h264",
    bitrate: "40M",
  },
  {
    id: "social-reel-1080",
    name: "Reel / Short 1080×1920",
    resolution: "1080x1920",
    codec: "h264",
    bitrate: "8M",
  },
  {
    id: "web-720p",
    name: "Web 720p",
    resolution: "720p",
    codec: "h264",
    bitrate: "8M",
  },
  {
    id: "archive-prores",
    name: "Archive ProRes",
    resolution: "source",
    codec: "prores",
    bitrate: "auto",
  },
];

interface ExportPresetsState {
  custom: ExportPreset[];
  addCustomPreset: (preset: Omit<ExportPreset, "id" | "custom">) => string;
  removeCustomPreset: (id: string) => void;
  getAllPresets: () => ExportPreset[];
}

export const useExportPresetsStore = create<ExportPresetsState>()(
  persist(
    (set, get) => ({
      custom: [],

      addCustomPreset: (preset) => {
        const id = `custom-${Date.now()}`;
        set((state) => ({
          custom: [...state.custom, { ...preset, id, custom: true }],
        }));
        return id;
      },

      removeCustomPreset: (id) => {
        set((state) => ({
          custom: state.custom.filter((p) => p.id !== id),
        }));
      },

      getAllPresets: () => [...BUILT_IN_PRESETS, ...get().custom],
    }),
    {
      name: "clipper-export-presets",
      partialize: (state) => ({ custom: state.custom }),
    },
  ),
);
