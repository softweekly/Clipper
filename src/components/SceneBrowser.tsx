import type React from "react";
import { useEffect, useState } from "react";
import {
  Clapperboard,
  Film,
  Plus,
  Scan,
  Scissors,
  Loader2,
  Clock,
} from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import { api } from "../services/api";
import { getThumbnail } from "../services/thumbnails";
import type { MediaAsset, SceneRange } from "../types/project";

interface SceneWithAsset {
  asset: MediaAsset;
  scene: SceneRange;
  thumbnail: string | null;
}

export const SceneBrowser: React.FC = () => {
  const { mediaBin, addClipToTrack, updateAsset, timeline, playheadPosition } = useProjectStore();
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [analyzingAssetId, setAnalyzingAssetId] = useState<string | null>(null);
  const [thumbnails, setThumbnails] = useState<Record<string, string | null>>({});
  const [filter, setFilter] = useState<"all" | SceneRange["type"]>("all");
  const [error, setError] = useState<string | null>(null);

  const videoAssets = mediaBin.filter((a) => a.type === "video");

  useEffect(() => {
    let cancelled = false;
    for (const asset of videoAssets) {
      const scenes = asset.scenes ?? [];
      for (const scene of scenes) {
        const mid = scene.start + (scene.end - scene.start) / 2;
        getThumbnail(asset.path, mid).then((url) => {
          if (!cancelled) {
            setThumbnails((prev) => ({ ...prev, [`${asset.id}-${scene.start}`]: url }));
          }
        });
      }
    }
    return () => {
      cancelled = true;
    };
  }, [videoAssets]);

  const detectScenes = async (asset: MediaAsset) => {
    setAnalyzingAssetId(asset.id);
    setError(null);
    try {
      const result = await api.analyzeScenes(asset.path, 0.35, 0.5);
      updateAsset(asset.id, { scenes: result.scenes });
      setSelectedAssetId(asset.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzingAssetId(null);
    }
  };

  const addSceneToTimeline = (entry: SceneWithAsset, trackType: "main" | "overlay") => {
    const { asset, scene } = entry;
    let trackId = timeline.tracks.find((t) => t.type === "video")?.id;
    if (!trackId) {
      useProjectStore.getState().addTrack("video");
      trackId = useProjectStore.getState().timeline.tracks.find((t) => t.type === "video")?.id;
    }
    if (!trackId) return;

    addClipToTrack(trackId, {
      assetId: asset.id,
      startTime: playheadPosition,
      duration: scene.end - scene.start,
      offset: scene.start,
      layer: trackType === "overlay" ? 1 : 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
  };

  const setSceneType = (asset: MediaAsset, scene: SceneRange, type: SceneRange["type"]) => {
    const scenes = asset.scenes?.map((s) =>
      s.start === scene.start && s.end === scene.end ? { ...s, type } : s,
    );
    if (scenes) updateAsset(asset.id, { scenes });
  };

  const allScenes: SceneWithAsset[] = videoAssets.flatMap((asset) =>
    (asset.scenes ?? []).map((scene) => ({
      asset,
      scene,
      thumbnail: thumbnails[`${asset.id}-${scene.start}`] ?? null,
    })),
  );

  const filteredScenes =
    filter === "all" ? allScenes : allScenes.filter((s) => s.scene.type === filter);

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  return (
    <div className="flex flex-col h-full bg-[#121212] text-white overflow-hidden">
      <div className="p-3 border-b border-[#222]">
        <div className="flex items-center gap-2 mb-2">
          <Clapperboard size={14} className="text-purple-400" />
          <h2 className="text-sm font-bold text-[#ddd]">Scene Browser</h2>
        </div>
        <p className="text-[10px] text-[#888]">
          Detect scenes in source footage, then add A-roll or B-roll scenes to the timeline.
        </p>
      </div>

      <div className="p-3 border-b border-[#222] space-y-3">
        <div>
          <label className="text-[10px] text-[#aaa] uppercase font-semibold mb-1 block">
            Source asset
          </label>
          <select
            value={selectedAssetId ?? ""}
            onChange={(e) => setSelectedAssetId(e.target.value || null)}
            className="w-full bg-black border border-[#333] rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-purple-500"
          >
            <option value="">All video assets</option>
            {videoAssets.map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.name} {asset.scenes ? `(${asset.scenes.length} scenes)` : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="flex gap-2">
          <button
            onClick={() => {
              const asset = videoAssets.find((a) => a.id === selectedAssetId);
              if (asset) void detectScenes(asset);
            }}
            disabled={!selectedAssetId || analyzingAssetId !== null}
            className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-purple-600 hover:bg-purple-500 disabled:bg-[#333] text-white text-[10px] font-medium transition"
          >
              {analyzingAssetId === selectedAssetId ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Scan size={12} />
              )}
              Detect Scenes
          </button>
          <button
            onClick={() => {
              videoAssets.forEach((asset) => {
                if (!asset.scenes) void detectScenes(asset);
              });
            }}
            disabled={videoAssets.length === 0 || analyzingAssetId !== null}
            className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#1a1a1a] hover:bg-[#222] text-[#aaa] hover:text-white text-[10px] font-medium transition disabled:opacity-50"
          >
            <Film size={12} />
            All
          </button>
        </div>

        <div>
          <label className="text-[10px] text-[#aaa] uppercase font-semibold mb-1 block">
            Filter by role
          </label>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as SceneRange["type"] | "all")}
            className="w-full bg-black border border-[#333] rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-purple-500"
          >
            <option value="all">All scenes</option>
            <option value="a_roll">A-roll</option>
            <option value="b_roll">B-roll</option>
            <option value="cutaway">Cutaway</option>
            <option value="title">Title</option>
            <option value="music">Music</option>
            <option value="unknown">Unknown</option>
          </select>
        </div>

        {error && <p className="text-[10px] text-red-400">{error}</p>}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {filteredScenes.length === 0 ? (
          <div className="text-center py-10 text-[#666]">
            <Scissors size={24} className="mx-auto mb-2 opacity-50" />
            <p className="text-xs">No scenes yet.</p>
            <p className="text-[10px] mt-1">Select a video asset and detect scenes.</p>
          </div>
        ) : (
          filteredScenes.map((entry, index) => (
            <div
              key={`${entry.asset.id}-${entry.scene.start}-${index}`}
              className="bg-[#1a1a1a] border border-[#2a2a2a] rounded overflow-hidden"
            >
              <div className="relative aspect-video bg-black flex items-center justify-center">
                {entry.thumbnail ? (
                  <img
                    src={entry.thumbnail}
                    alt={entry.scene.label ?? entry.asset.name}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <Film size={20} className="text-[#444]" />
                )}
                <span className="absolute top-1 left-1 px-1.5 py-0.5 bg-black/70 text-[9px] text-white rounded">
                  {formatTime(entry.scene.start)} - {formatTime(entry.scene.end)}
                </span>
                <span className="absolute bottom-1 right-1 px-1.5 py-0.5 bg-black/70 text-[9px] text-white rounded flex items-center gap-1">
                  <Clock size={9} />
                  {formatTime(entry.scene.end - entry.scene.start)}
                </span>
              </div>
              <div className="p-2 space-y-2">
                <p className="text-[10px] text-[#aaa] truncate" title={entry.asset.name}>
                  {entry.asset.name}
                </p>
                <div className="flex items-center gap-2">
                  <select
                    value={entry.scene.type ?? "unknown"}
                    onChange={(e) =>
                      setSceneType(entry.asset, entry.scene, e.target.value as SceneRange["type"])
                    }
                    className="flex-1 bg-black border border-[#333] rounded px-1.5 py-1 text-[10px] text-white focus:outline-none focus:border-purple-500"
                  >
                    <option value="a_roll">A-roll</option>
                    <option value="b_roll">B-roll</option>
                    <option value="cutaway">Cutaway</option>
                    <option value="title">Title</option>
                    <option value="music">Music</option>
                    <option value="unknown">Unknown</option>
                  </select>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => addSceneToTimeline(entry, "main")}
                    className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded bg-[#222] hover:bg-[#333] text-[#ddd] text-[10px] font-medium transition"
                  >
                    <Plus size={10} />
                    A-roll
                  </button>
                  <button
                    onClick={() => addSceneToTimeline(entry, "overlay")}
                    className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded bg-[#222] hover:bg-[#333] text-[#ddd] text-[10px] font-medium transition"
                  >
                    <Plus size={10} />
                    B-roll
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
