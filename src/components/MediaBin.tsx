import type React from "react";
import { useState, useRef, useEffect } from "react";
import { type MediaAsset } from "../types/project";
import { api } from "../services/api";
import { getThumbnail } from "../services/thumbnails";
import { useProjectStore } from "../store/projectStore";
import { open } from "@tauri-apps/plugin-dialog";
import { Plus, Search, Film, Music, Image as ImageIcon, FolderOpen, Subtitles, Zap, User } from "lucide-react";

interface MediaMetadata {
  format?: { duration?: number };
  streams?: { width?: number; height?: number }[];
}

interface MediaBinProps {
  onImport?: (assets: MediaAsset[]) => void;
  falEnabled?: boolean;
  falImageToVideoModel?: string;
  falDefaultDuration?: number;
  falEnhancePrompt?: boolean;
  onGenerateVideoFromImage?: (asset: MediaAsset) => void;
}

export const MediaBin: React.FC<MediaBinProps> = ({
  onImport,
  falEnabled,
  falImageToVideoModel,
  falDefaultDuration,
  falEnhancePrompt,
  onGenerateVideoFromImage,
}) => {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [thumbnails, setThumbnails] = useState<Record<string, string | null>>({});
  const [processingFor, setProcessingFor] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const updateAsset = useProjectStore((s) => s.updateAsset);
  const addCaptions = useProjectStore((s) => s.addCaptions);

  const handleGenerateCaptions = async (asset: MediaAsset) => {
    if (!asset.path || asset.type !== "video") return;
    setProcessingFor(asset.id);
    try {
      const segments = await api.generateCaptions(asset.path);
      addCaptions(segments);
    } catch (e) {
      console.error("Caption generation failed", e);
      alert("Caption generation failed. Make sure a Whisper CLI binary is available.");
    } finally {
      setProcessingFor(null);
    }
  };

  const handleGenerateProxy = async (asset: MediaAsset) => {
    if (!asset.path) return;
    setProcessingFor(asset.id);
    try {
      const proxyPath = asset.path.replace(/\.([^.]+)$/, "_proxy.$1");
      await api.generateProxy(asset.path, proxyPath, 540);
      updateAsset(asset.id, { proxyPath });
      setAssets((prev) =>
        prev.map((a) => (a.id === asset.id ? { ...a, proxyPath } : a)),
      );
      alert(`Proxy created: ${proxyPath}`);
    } catch (e) {
      console.error("Proxy generation failed", e);
    } finally {
      setProcessingFor(null);
    }
  };

  const handleRemoveBackground = async (asset: MediaAsset) => {
    if (!asset.path || asset.type !== "video") return;
    setProcessingFor(asset.id);
    try {
      const outputPath = asset.path.replace(/\.([^.]+)$/, "_nogreen.webm");
      await api.removeBackground(asset.path, outputPath);
      alert(`Background removed: ${outputPath}`);
    } catch (e) {
      console.error("Background removal failed", e);
    } finally {
      setProcessingFor(null);
    }
  };

  const handleGenerateVideoFromImage = async (asset: MediaAsset) => {
    if (!asset.path || asset.type !== "image") return;
    if (!falEnabled) {
      alert("Enable fal.ai generation in AI Director Settings first.");
      return;
    }
    const prompt = window.prompt(
      "Describe how the image should animate into a video:",
      "Cinematic motion, gentle camera movement",
    );
    if (!prompt) return;

    setProcessingFor(asset.id);
    try {
      const outputPath = await api.generateFalVideo({
        prompt,
        mode: "image_to_video",
        duration: falDefaultDuration ?? 5,
        imagePath: asset.path,
        enhancePrompt: falEnhancePrompt ?? true,
        model: falImageToVideoModel ?? "fal-ai/luma-dream-machine",
      });

      const metadata = (await api.fetchMediaMetadata(outputPath)) as MediaMetadata;
      const newAsset: MediaAsset = {
        id: Math.random().toString(36).substr(2, 9),
        path: outputPath,
        name: outputPath.split(/[\\/]/).pop() || outputPath,
        duration: metadata.format?.duration || (falDefaultDuration ?? 5),
        type: "video",
        resolution: {
          width: metadata.streams?.[0]?.width || 0,
          height: metadata.streams?.[0]?.height || 0,
        },
      };

      setAssets((prev) => [...prev, newAsset]);
      onImport?.([newAsset]);
      onGenerateVideoFromImage?.(newAsset);
      alert(`Generated video: ${newAsset.name}`);
    } catch (e) {
      console.error("Image-to-video generation failed", e);
      alert(`Image-to-video generation failed: ${e}`);
    } finally {
      setProcessingFor(null);
    }
  };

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
        const metadata = (await api.fetchMediaMetadata(path)) as MediaMetadata;
        const type = file.type.startsWith("video")
          ? "video"
          : file.type.startsWith("audio")
          ? "audio"
          : "image";

        const asset: MediaAsset = {
          id: Math.random().toString(36).substr(2, 9),
          path,
          name: file.name,
          duration: metadata.format?.duration || 0,
          type,
          resolution: {
            width: metadata.streams?.[0]?.width || 0,
            height: metadata.streams?.[0]?.height || 0,
          },
        };
        newAssets.push(asset);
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
          const metadata = (await api.fetchMediaMetadata(path)) as MediaMetadata;
          const ext = path.split(".").pop()?.toLowerCase() || "";
          const type = ["mp4", "mov", "avi", "mkv", "webm"].includes(ext)
            ? "video"
            : ["mp3", "wav", "aac", "flac", "ogg"].includes(ext)
            ? "audio"
            : "image";

          const name = path.split(/[\\/]/).pop() || path;

          const asset: MediaAsset = {
            id: Math.random().toString(36).substr(2, 9),
            path,
            name,
            duration: metadata.format?.duration || 0,
            type,
            resolution: {
              width: metadata.streams?.[0]?.width || 0,
              height: metadata.streams?.[0]?.height || 0,
            },
          };
          newAssets.push(asset);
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

  const addAssets = (newAssets: MediaAsset[]) => {
    if (newAssets.length > 0) {
      setAssets((prev) => [...prev, ...newAssets]);
      onImport?.(newAssets);
    }
  };

  const handleDragStart = (e: React.DragEvent, assetId: string) => {
    e.dataTransfer.setData("assetId", assetId);
    e.dataTransfer.effectAllowed = "copy";
  };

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
      default:
        return <Film size={14} className="text-blue-400" />;
    }
  };

  return (
    <div data-testid="media-bin" className="flex flex-col h-full bg-[#121212] text-white overflow-hidden">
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
          <button className="bg-[#cc3333] hover:bg-[#dd4444] text-white text-xs font-semibold py-1.5 px-3 rounded flex items-center gap-1.5 transition"
          title="Record">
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
                draggable
                onDragStart={(e) => handleDragStart(e, asset.id)}
                className="group bg-[#1a1a1a] rounded border border-[#2a2a2a] hover:border-[#3a7a9a] transition cursor-grab active:cursor-grabbing overflow-hidden"
              >
                <div className="aspect-video bg-[#0d0d0d] relative flex items-center justify-center">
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
                  {asset.type === "video" && (
                    <div className="absolute bottom-1 right-1 flex gap-1">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleGenerateCaptions(asset);
                        }}
                        disabled={processingFor === asset.id}
                        className="p-1 rounded bg-black/60 hover:bg-blue-600/80 text-white transition disabled:opacity-50"
                        title="Generate captions"
                      >
                        <Subtitles size={10} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleGenerateProxy(asset);
                        }}
                        disabled={processingFor === asset.id}
                        className="p-1 rounded bg-black/60 hover:bg-yellow-600/80 text-white transition disabled:opacity-50"
                        title="Generate proxy"
                      >
                        <Zap size={10} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRemoveBackground(asset);
                        }}
                        disabled={processingFor === asset.id}
                        className="p-1 rounded bg-black/60 hover:bg-green-600/80 text-white transition disabled:opacity-50"
                        title="Remove background"
                      >
                        <User size={10} />
                      </button>
                    </div>
                  )}
                  {asset.type === "image" && falEnabled && (
                    <div className="absolute bottom-1 right-1 flex gap-1">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleGenerateVideoFromImage(asset);
                        }}
                        disabled={processingFor === asset.id}
                        className="p-1 rounded bg-black/60 hover:bg-purple-600/80 text-white transition disabled:opacity-50"
                        title="Generate video from image (fal.ai)"
                      >
                        <Film size={10} />
                      </button>
                    </div>
                  )}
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
