import type React from "react";
import { useEffect, useState } from "react";
import { Music, FolderOpen, RotateCw } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { useProjectStore } from "../store/projectStore";
import { api } from "../services/api";
import { importMediaPath } from "../services/mediaImport";
import { LibraryPanel, type LibraryCategory } from "./LibraryPanel";

const LIBRARY_PATH_KEY = "clipper-audio-library-path";

interface LibraryEntry {
  name: string;
  path: string;
  duration: number | null;
  category: "music" | "sfx" | "unknown";
}

interface AudioLibraryProps {
  selectedClipId: string | null;
}

export const AudioLibrary: React.FC<AudioLibraryProps> = ({ selectedClipId }) => {
  const [libraryPath, setLibraryPath] = useState<string | null>(null);
  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    applyClipAudioPreset,
    updateClipEffects,
    addAsset,
    addClipToTrack,
    timeline,
  } = useProjectStore();

  useEffect(() => {
    const saved = localStorage.getItem(LIBRARY_PATH_KEY);
    if (saved) {
      setLibraryPath(saved);
      void scan(saved);
    }
  }, []);

  const scan = async (path: string) => {
    setIsScanning(true);
    setError(null);
    try {
      const result = await api.scanAudioLibrary(path);
      setEntries(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsScanning(false);
    }
  };

  const chooseFolder = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Select audio library folder",
    });
    if (!selected || Array.isArray(selected)) return;
    setLibraryPath(selected);
    localStorage.setItem(LIBRARY_PATH_KEY, selected);
    await scan(selected);
  };

  const refresh = () => {
    if (libraryPath) void scan(libraryPath);
  };

  const importAudioFile = async (entry: LibraryEntry) => {
    try {
      const asset = await importMediaPath(entry.path);
      addAsset(asset);

      // Prefer the first audio track; fall back to a new audio track.
      let trackId = timeline.tracks.find((t) => t.type === "audio")?.id;
      if (!trackId) {
        useProjectStore.getState().addTrack("audio");
        trackId = useProjectStore.getState().timeline.tracks.find((t) => t.type === "audio")?.id;
      }
      if (!trackId) return;

      addClipToTrack(trackId, {
        assetId: asset.id,
        startTime: useProjectStore.getState().playheadPosition,
        duration: asset.duration,
        offset: 0,
        layer: 0,
        effects: [],
        opacity: 1,
        volume: 1,
        transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
        keyframes: {},
        speed: 1,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleItemClick = (
    item: { id: string; label: string; description: string; params?: Record<string, unknown> },
    category: LibraryCategory,
  ) => {
    if (category.id === "local-library") {
      const entry = item.params?.entry as LibraryEntry | undefined;
      if (entry) void importAudioFile(entry);
      return;
    }

    if (!selectedClipId) return;
    switch (item.id) {
      case "normalize":
        applyClipAudioPreset(selectedClipId, "normalize");
        break;
      case "noise-reduction":
        updateClipEffects(selectedClipId, {
          id: "audio-noise-reduction",
          type: "audio_filter",
          params: { enabled: true },
          enabled: true,
        });
        break;
      case "fade-in":
        applyClipAudioPreset(selectedClipId, "fadeIn");
        break;
      case "fade-out":
        applyClipAudioPreset(selectedClipId, "fadeOut");
        break;
      default:
        // Sound effects are placeholders until assets are available.
        break;
    }
  };

  const formatDuration = (seconds: number | null) => {
    if (seconds === null) return "";
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const libraryCategories: LibraryCategory[] = [
    {
      id: "local-library-music",
      label: "Local Library — Music",
      items: entries
        .filter((e) => e.category === "music")
        .map((entry) => ({
          id: `audio-lib-${entry.path}`,
          label: entry.name,
          description: formatDuration(entry.duration),
          params: { entry },
        })),
    },
    {
      id: "local-library-sfx",
      label: "Local Library — SFX",
      items: entries
        .filter((e) => e.category === "sfx")
        .map((entry) => ({
          id: `audio-lib-${entry.path}`,
          label: entry.name,
          description: formatDuration(entry.duration),
          params: { entry },
        })),
    },
  ].filter((c) => c.items.length > 0);

  const builtinCategories: LibraryCategory[] = [
    {
      id: "audio-tools",
      label: "Audio Tools",
      items: [
        { id: "normalize", label: "Normalize", description: "Even out loudness across the clip" },
        { id: "noise-reduction", label: "Noise Reduction", description: "Reduce background hiss and noise" },
        { id: "fade-in", label: "Fade In", description: "Ramp volume up at the start" },
        { id: "fade-out", label: "Fade Out", description: "Ramp volume down at the end" },
      ],
    },
    {
      id: "sound-effects",
      label: "Sound Effects",
      items: [
        { id: "beep", label: "Beep", description: "Short beep tone" },
        { id: "whoosh", label: "Whoosh", description: "Fast air whoosh" },
        { id: "explosion", label: "Explosion", description: "Low impact boom" },
        { id: "applause", label: "Applause", description: "Crowd applause" },
      ],
    },
  ];

  const categories = [...libraryCategories, ...builtinCategories];

  return (
    <LibraryPanel
      title="Audio Library"
      icon={<Music size={14} />}
      categories={categories.map((category) => ({
        ...category,
        items: category.items.map((item) => ({
          ...item,
          disabled:
            category.id !== "local-library-music" &&
            category.id !== "local-library-sfx" &&
            !selectedClipId,
        })),
      }))}
      onItemClick={handleItemClick}
      emptyMessage="No audio items available."
      footer={
        <div className="space-y-2">
          {error && <p className="text-[10px] text-red-400">{error}</p>}
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={chooseFolder}
              className="flex items-center gap-1 px-2 py-1 rounded bg-[#1a1a1a] hover:bg-[#222] text-[#aaa] hover:text-white text-[10px] font-medium transition"
            >
              <FolderOpen size={12} />
              {libraryPath ? "Change Folder" : "Scan Folder"}
            </button>
            {libraryPath && (
              <button
                onClick={refresh}
                disabled={isScanning}
                className="flex items-center gap-1 px-2 py-1 rounded bg-[#1a1a1a] hover:bg-[#222] text-[#aaa] hover:text-white text-[10px] font-medium transition disabled:opacity-50"
              >
                <RotateCw size={12} className={isScanning ? "animate-spin" : ""} />
                Refresh
              </button>
            )}
          </div>
          {libraryPath ? (
            <p className="text-[10px] text-[#666] truncate" title={libraryPath}>
              {libraryPath}
            </p>
          ) : (
            <p className="text-[10px] text-[#666]">
              Scan a folder of music or SFX to import clips.
            </p>
          )}
          {selectedClipId ? (
            <p className="text-[10px] text-[#666]">Audio tools apply to the selected clip.</p>
          ) : (
            <p className="text-[10px] text-[#666]">
              Select a clip for audio tools, or click a local-library item to import it.
            </p>
          )}
        </div>
      }
    />
  );
};
