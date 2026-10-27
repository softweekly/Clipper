import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Clapperboard, FolderPlus, Plus, Trash2 } from "lucide-react";
import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { api, type StickerEntry } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import { insertImageOverlay } from "../lib/timelinePlacement";

/** Shape ids mirrored from `sticker_engine::supported_shapes()` (offline fallback). */
const FALLBACK_SHAPES = [
  "star",
  "sparkle",
  "heart",
  "circle",
  "badge",
  "squircle",
  "burst",
  "speech",
  "arrow-right",
  "arrow-left",
  "arrow-up",
  "arrow-down",
  "triangle",
  "diamond",
  "hexagon",
  "lightning",
  "check",
  "cross",
  "plus",
  "play",
  "pause",
];

const COLOR_SWATCHES = [
  "#ffd23f",
  "#ff6b6b",
  "#4dd4ac",
  "#5b8cff",
  "#c77dff",
  "#ff9f43",
];

function labelForShape(shape: string): string {
  return shape
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function toFileSrc(path: string): string | undefined {
  if (!path) return undefined;
  try {
    return convertFileSrc(path);
  } catch {
    return path;
  }
}

function fallbackEntries(): StickerEntry[] {
  return FALLBACK_SHAPES.map((shape, index) => ({
    id: `builtin-${shape}`,
    name: labelForShape(shape),
    path: "",
    kind: "builtin" as const,
    shape,
    color: COLOR_SWATCHES[index % COLOR_SWATCHES.length],
  }));
}

export const StickersLibrary: React.FC = () => {
  const { timeline, playheadPosition, addAsset, addClipToTrack } = useProjectStore();
  const [entries, setEntries] = useState<StickerEntry[]>([]);
  const [color, setColor] = useState<string>(COLOR_SWATCHES[0]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const list = await api.listStickers();
      setEntries(Array.isArray(list) && list.length > 0 ? list : fallbackEntries());
    } catch {
      // Running outside Tauri (e2e / browser preview): show the catalog only.
      setEntries(fallbackEntries());
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const builtins = useMemo(
    () => entries.filter((entry) => entry.kind === "builtin"),
    [entries],
  );
  const customs = useMemo(
    () => entries.filter((entry) => entry.kind === "custom"),
    [entries],
  );

  const filteredBuiltins = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return builtins;
    return builtins.filter(
      (entry) =>
        entry.name.toLowerCase().includes(term) ||
        (entry.shape ?? "").toLowerCase().includes(term),
    );
  }, [builtins, search]);

  const handleAdd = async (entry: StickerEntry) => {
    if (!entry.shape) {
      // Imported stickers already exist on disk.
      addStickerClip(entry.path, entry.name);
      return;
    }

    setBusy(true);
    try {
      const path = await api.generateSticker({ shape: entry.shape, color, size: 512 });
      if (typeof path === "string" && path.length > 0) {
        addStickerClip(path, entry.name);
        setStatus(`Added ${entry.name} sticker at the playhead.`);
      } else {
        setStatus("Sticker generation is only available in the desktop app.");
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const addStickerClip = (path: string, name: string) => {
    const result = insertImageOverlay(
      { timelineTracks: timeline.tracks, playheadPosition, addAsset, addClipToTrack },
      { path, name: `${name} Sticker`, duration: 3, scale: 0.35, offsetY: -120 },
    );
    if ("error" in result) setStatus(result.error);
  };

  const handleImport = async () => {
    if (!isTauri()) {
      setStatus("Importing stickers requires the desktop app.");
      return;
    }
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: "Images", extensions: ["png", "webp", "jpg", "jpeg", "gif"] }],
      });
      if (!selected || Array.isArray(selected)) return;
      const stored = await api.importStickerFile(selected);
      await refresh();
      if (typeof stored === "string") {
        setStatus(`Imported ${stored.split(/[\\/]/).pop() ?? "sticker"}.`);
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  };

  const handleDelete = async (entry: StickerEntry) => {
    try {
      await api.deleteStickerFile(entry.path);
      await refresh();
      setStatus(`Removed ${entry.name}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div
      data-testid="stickers-library"
      className="flex flex-col h-full bg-[#121212] text-white overflow-hidden"
    >
      <div className="p-3 border-b border-[#222] space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-purple-400">
            <Clapperboard size={14} />
          </span>
          <h2 className="text-sm font-bold text-[#ddd]">Stickers</h2>
        </div>

        <input
          type="text"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search stickers"
          className="w-full bg-black border border-gray-700 rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
        />

        <div className="flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-wide text-[#777]">Colour</span>
          <div className="flex items-center gap-1.5">
            {COLOR_SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                data-testid={`sticker-color-${swatch.replace("#", "")}`}
                onClick={() => setColor(swatch)}
                title={swatch}
                style={{ backgroundColor: swatch }}
                className={`w-4 h-4 rounded-full border transition ${
                  color === swatch ? "border-white scale-110" : "border-[#333] hover:border-[#666]"
                }`}
              />
            ))}
          </div>
        </div>

        <button
          type="button"
          data-testid="sticker-import-button"
          onClick={() => void handleImport()}
          className="w-full flex items-center justify-center gap-1.5 bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#333] rounded py-1.5 text-[11px] font-medium text-[#ccc] transition"
        >
          <FolderPlus size={12} />
          Import Sticker
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        <section>
          <h3 className="text-[10px] font-semibold uppercase tracking-wide text-[#888] mb-2">
            Built-in Shapes
          </h3>
          <div className="grid grid-cols-3 gap-2">
            {filteredBuiltins.map((entry) => {
              const src = toFileSrc(entry.path);
              return (
                <button
                  key={entry.id}
                  type="button"
                  data-testid="sticker-item"
                  data-sticker-shape={entry.shape ?? entry.id}
                  disabled={busy}
                  onClick={() => void handleAdd(entry)}
                  title={`Add ${entry.name} at the playhead`}
                  className="group relative aspect-square rounded border border-[#2a2a2a] bg-[#0d0d0d] hover:border-blue-500 transition flex items-center justify-center p-1.5 disabled:opacity-50"
                >
                  {src ? (
                    <img
                      src={src}
                      alt={entry.name}
                      className="max-w-full max-h-full object-contain"
                      loading="lazy"
                    />
                  ) : (
                    <span className="text-[9px] text-[#777] text-center px-1">{entry.name}</span>
                  )}
                  <span className="absolute bottom-0 inset-x-0 bg-black/60 text-[9px] text-[#bbb] truncate px-1 py-0.5 opacity-0 group-hover:opacity-100 transition">
                    {entry.name}
                  </span>
                </button>
              );
            })}
          </div>
          {filteredBuiltins.length === 0 && (
            <p className="text-[10px] text-[#555] mt-2">No shapes match “{search}”.</p>
          )}
        </section>

        <section>
          <h3 className="text-[10px] font-semibold uppercase tracking-wide text-[#888] mb-2">
            My Stickers
          </h3>
          {customs.length === 0 ? (
            <p className="text-[10px] text-[#555]">
              Import a PNG, WebP, or GIF to reuse your own stickers.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {customs.map((entry) => {
                const src = toFileSrc(entry.path);
                return (
                  <div key={entry.id} className="group relative aspect-square">
                    <button
                      type="button"
                      data-testid="sticker-item-custom"
                      onClick={() => void handleAdd(entry)}
                      title={`Add ${entry.name} at the playhead`}
                      className="w-full h-full rounded border border-[#2a2a2a] bg-[#0d0d0d] hover:border-blue-500 transition flex items-center justify-center p-1.5"
                    >
                      {src ? (
                        <img
                          src={src}
                          alt={entry.name}
                          className="max-w-full max-h-full object-contain"
                          loading="lazy"
                        />
                      ) : (
                        <span className="text-[9px] text-[#777]">{entry.name}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(entry)}
                      title="Remove sticker"
                      className="absolute top-1 right-1 p-1 rounded bg-black/70 text-[#888] hover:text-red-400 opacity-0 group-hover:opacity-100 transition"
                    >
                      <Trash2 size={10} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <div className="p-3 border-t border-[#222] space-y-1">
        <p className="text-[10px] text-[#666] flex items-center gap-1">
          <Plus size={10} /> Click a sticker to place it above your video.
        </p>
        {status && (
          <p data-testid="sticker-status" className="text-[10px] text-emerald-400">
            {status}
          </p>
        )}
      </div>
    </div>
  );
};
