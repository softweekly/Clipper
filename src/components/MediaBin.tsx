import type React from "react";
import { useState, useRef, useEffect, useCallback } from "react";
import { type MediaAsset } from "../types/project";
import { api } from "../services/api";
import {
  assetTypeFromName,
  createMediaAsset,
  type RawMediaMetadata,
} from "../services/mediaImport";
import { getThumbnail } from "../services/thumbnails";
import { isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { clearDraggedAssetId, setDraggedAssetId } from "../utils/mediaDrag";
import { useProjectStore } from "../store/projectStore";
import { Plus, Search, Film, Music, Image as ImageIcon, FolderOpen, Type } from "lucide-react";

export interface MediaBinProps {
  onImport?: (assets: MediaAsset[]) => void;
  onSelectAsset?: (assetId: string) => void;
  /** Opens the screen-recording panel from the "Rec" button. */
  onOpenRecord?: () => void;
}

export const MediaBin: React.FC<MediaBinProps> = ({
  onImport,
  onSelectAsset,
  onOpenRecord,
}) => {
  // The project store owns the media bin, so assets added anywhere (recordings,
  // AI generations, voiceovers, stickers) show up here automatically.
  const assets = useProjectStore((state) => state.mediaBin);
  const [thumbnails, setThumbnails] = useState<Record<string, string | null>>({});
  const [search, setSearch] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaBinRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    for (const asset of assets) {
      if (asset.type === "video" && asset.path) {
        getThumbnail(asset.path, 0).then((url) => {
          if (!cancelled && url) {
            setThumbnails((prev) => ({ ...prev, [asset.id]: url }));
          }
        });
      }
    }
    return () => {
      cancelled = true;
    };
  }, [assets]);
  const handleFileImport = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = event.target.files;
    if (!files) return;

    const newAssets: MediaAsset[] = [];
    for (const file of Array.from(files)) {
      const path = file.name;
      try {
        const metadata = (await api.fetchMediaMetadata(path)) as RawMediaMetadata;
        const type = file.type.startsWith("video")
          ? "video"
          : file.type.startsWith("audio")
            ? "audio"
            : assetTypeFromName(file.name);
        newAssets.push(createMediaAsset(path, metadata, { name: file.name, type }));
      } catch (e) {
        console.error(`Failed to load ${file.name}`, e);
      }
    }

    addAssets(newAssets);
  };

  const handleTauriImport = async () => {
    try {
      const selected = await open({
        multiple: true,
        filters: [
          { name: "Media", extensions: ["mp4", "mov", "avi", "mkv", "mp3", "wav", "aac", "png", "jpg", "jpeg"] },
          { name: "All files", extensions: ["*"] },
        ],
      });

      if (!selected || (Array.isArray(selected) && selected.length === 0)) return;

      const paths = Array.isArray(selected) ? selected : [selected];
      const newAssets: MediaAsset[] = [];

      for (const path of paths) {
        try {
          const metadata = (await api.fetchMediaMetadata(path)) as RawMediaMetadata;
          const name = path.split(/[\\/]/).pop() || path;
          newAssets.push(createMediaAsset(path, metadata, { name }));
        } catch (e) {
          console.error(`Failed to load ${path}`, e);
        }
      }

      addAssets(newAssets);
    } catch (e) {
      console.error("Tauri dialog not available, falling back to file input", e);
      fileInputRef.current?.click();
    }
  };

  const addAssets = useCallback(
    (newAssets: MediaAsset[]) => {
      if (newAssets.length > 0) onImport?.(newAssets);
    },
    [onImport],
  );

  const importPaths = useCallback(async (paths: string[]) => {
    const newAssets: MediaAsset[] = [];
    const failedPaths: string[] = [];

    for (const path of paths) {
      try {
        const metadata = (await api.fetchMediaMetadata(path)) as RawMediaMetadata;
        const name = path.split(/[\\/]/).pop() || path;
        newAssets.push(createMediaAsset(path, metadata, { name }));
      } catch (error) {
        console.error(`Failed to load ${path}`, error);
        failedPaths.push(path);
      }
    }

    addAssets(newAssets);
    setImportError(
      failedPaths.length > 0
        ? `Could not import: ${failedPaths.map((path) => path.split(/[\\/]/).pop() || path).join(", ")}`
        : null,
    );
  }, [addAssets]);

  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri()) return;

    let disposed = false;
    let unlisten: (() => void) | undefined;

    void getCurrentWebview()
      .onDragDropEvent(({ payload }) => {
        if (payload.type !== "drop") return;
        const bounds = mediaBinRef.current?.getBoundingClientRect();
        if (!bounds) return;

        const scale = window.devicePixelRatio || 1;
        const x = payload.position.x / scale;
        const y = payload.position.y / scale;
        if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return;

        void importPaths(payload.paths);
      })
      .then((stopListening) => {
        if (disposed) stopListening();
        else unlisten = stopListening;
      }, (error: unknown) => {
        console.error("Failed to register native media drop listener", error);
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [importPaths]);

  const filteredAssets = assets.filter((a) =>
    a.name.toLowerCase().includes(search.toLowerCase()),
  );

  const getIcon = (type: string) => {
    switch (type) {
      case "video":
        return <Film size={14} className="text-blue-400" />;
      case "audio":
        return <Music size={14} className="text-green-400" />;
      case "image":
        return <ImageIcon size={14} className="text-purple-400" />;
      case "text":
        return <Type size={14} className="text-yellow-400" />;
      default:
        return <Film size={14} className="text-blue-400" />;
    }
  };

  return (
    <div
      ref={mediaBinRef}
      data-testid="media-bin"
      className="flex flex-col h-full bg-[#121212] text-white overflow-hidden"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (isTauri()) return;
        const files = event.dataTransfer.files;
        if (files.length > 0) {
          void importPaths(Array.from(files, (file) => file.name));
        }
      }}
    >
      {/* Header */}
      <div className="p-3 border-b border-[#222]">
        <h2 className="text-sm font-bold text-[#ddd] mb-3">Project Media</h2>

        <div className="flex gap-2 mb-3">
          <button
            data-testid="media-import-button"
            onClick={handleTauriImport}
            className="flex-1 bg-[#f0f0f0] hover:bg-white text-black text-xs font-semibold py-1.5 px-3 rounded cursor-pointer flex items-center justify-center gap-1.5 transition"
          >
            <Plus size={14} />
            Import
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="video/*,audio/*,image/*"
            className="hidden"
            onChange={handleFileImport}
          />
          <button
            data-testid="media-record-button"
            onClick={() => onOpenRecord?.()}
            className="bg-[#cc3333] hover:bg-[#dd4444] text-white text-xs font-semibold py-1.5 px-3 rounded flex items-center gap-1.5 transition"
            title="Record screen"
          >
            <FolderOpen size={14} />
            Rec
          </button>
        </div>

        <div className="relative">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-[#666]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search media"
            className="w-full bg-[#0a0a0a] border border-[#2a2a2a] rounded pl-7 pr-2 py-1.5 text-xs text-white placeholder:text-[#555] focus:outline-none focus:border-[#3a7a9a]"
          />
        </div>
      </div>

      {/* Media list */}
      <div className="flex-1 overflow-y-auto p-3">
        {importError && (
          <div role="alert" className="mb-3 rounded border border-red-800 bg-red-950/50 p-2 text-xs text-red-300">
            {importError}
          </div>
        )}
        {assets.length === 0 ? (
          <button
            data-testid="media-empty-import"
            onClick={handleTauriImport}
            className="flex flex-col items-center justify-center gap-3 p-6 border-2 border-dashed border-[#333] rounded-lg cursor-pointer hover:border-[#1a7a4a] hover:bg-[#1a1a1a] transition w-full"
          >
            <div className="w-10 h-10 rounded-full bg-[#1f1f1f] flex items-center justify-center">
              <Plus size={20} className="text-[#666]" />
            </div>
            <div className="text-center">
              <p className="text-xs font-medium text-[#aaa]">Import Media</p>
              <p className="text-[10px] text-[#666] mt-0.5">Click to browse files</p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="video/*,audio/*,image/*"
              className="hidden"
              onChange={handleFileImport}
            />
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {filteredAssets.map((asset) => (
              <div
                key={asset.id}
                data-testid="media-asset"
                data-asset-id={asset.id}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData("assetId", asset.id);
                  event.dataTransfer.effectAllowed = "copy";
                  setDraggedAssetId(asset.id);
                }}
                onDragEnd={clearDraggedAssetId}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  setDraggedAssetId(asset.id);
                }}
                onPointerCancel={clearDraggedAssetId}
                className="group bg-[#1a1a1a] rounded border border-[#2a2a2a] hover:border-[#3a7a9a] transition cursor-grab active:cursor-grabbing overflow-hidden"
              >
                <div className="aspect-video bg-[#0d0d0d] relative flex items-center justify-center cursor-pointer"
                     onClick={() => {
                       onSelectAsset?.(asset.id);
                     }}>
                  {asset.type === "video" && asset.duration > 0 ? (
                    thumbnails[asset.id] ? (
                      <img
                        src={thumbnails[asset.id] ?? undefined}
                        alt=""
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                    ) : (
                      <div className="absolute inset-0 flex animate-pulse">
                        {Array.from({ length: 3 }).map((_, i) => (
                          <div
                            key={i}
                            className="flex-1 border-r border-[#111] bg-gradient-to-b from-[#1a3a5a] to-[#0f1f2f]"
                          />
                        ))}
                      </div>
                    )
                  ) : (
                    <div className="text-[#555]">{getIcon(asset.type)}</div>
                  )}

                  <div className="absolute top-1 right-1 bg-black/60 text-[9px] text-white px-1 py-0.5 rounded">
                    {asset.duration > 0 ? formatDuration(asset.duration) : "--:--"}
                  </div>
                </div>
                <div className="p-2">
                  <p className="text-[10px] font-medium text-[#ccc] truncate">{asset.name}</p>
                  <p className="text-[9px] text-[#666] mt-0.5">
                    {asset.resolution && asset.resolution.width > 0
                      ? `${asset.resolution.width}x${asset.resolution.height}`
                      : asset.type.toUpperCase()}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const frames = Math.floor((seconds % 1) * 30);
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}:${frames.toString().padStart(2, "0")}`;
}
