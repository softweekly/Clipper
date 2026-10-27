import type React from "react";
import { useEffect, useRef, useState } from "react";
import { useProjectStore } from "../store/projectStore";
import { VideoPreview } from "./VideoPreview";
import { TransportControls } from "./TransportControls";
import { LayoutGrid, Square } from "lucide-react";
import { previewPathFor, type PreviewQuality } from "../services/proxies";
import { fileSrc } from "../utils/fileSrc";

interface DualViewerProps {
  viewerMode: "single" | "dual";
  onToggleViewerMode: () => void;
  selectedAssetId: string | null;
  previewQuality: PreviewQuality;
  onPreviewQualityChange: (quality: PreviewQuality) => void;
  isPlaying: boolean;
  setIsPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  isLooping: boolean;
  onToggleLoop: () => void;
}

function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const frames = Math.floor((seconds % 1) * 30);
  if (h > 0) {
    return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}:${frames.toString().padStart(2, "0")}`;
  }
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}:${frames.toString().padStart(2, "0")}`;
}

export const DualViewer: React.FC<DualViewerProps> = ({
  viewerMode,
  onToggleViewerMode,
  selectedAssetId,
  previewQuality,
  onPreviewQualityChange,
  isPlaying: timelinePlaying,
  setIsPlaying: setTimelinePlaying,
  isLooping,
  onToggleLoop,
}) => {
  const { timeline, playheadPosition, setPlayheadPosition, mediaBin } = useProjectStore();

  const [sourcePlaying, setSourcePlaying] = useState(false);
  const [sourceTime, setSourceTime] = useState(0);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const sourceVideoRef = useRef<HTMLVideoElement>(null);
  const sourcePlaybackRef = useRef<number | null>(null);
  const timelinePlaybackRef = useRef<number | null>(null);
  const lastTimelineFrameRef = useRef<number>(0);

  const selectedAsset = selectedAssetId
    ? mediaBin.find((a) => a.id === selectedAssetId) ?? null
    : null;

  // Timeline playback loop.
  useEffect(() => {
    if (timelinePlaying) {
      lastTimelineFrameRef.current = performance.now();
      const tick = (now: number) => {
        const delta = (now - lastTimelineFrameRef.current) / 1000;
        lastTimelineFrameRef.current = now;
        setPlayheadPosition((prev) => {
          const next = prev + delta;
          if (isLooping && next > timeline.duration) {
            return 0;
          }
          if (next >= timeline.duration) {
            setTimelinePlaying(false);
            return timeline.duration;
          }
          return next;
        });
        timelinePlaybackRef.current = requestAnimationFrame(tick);
      };
      timelinePlaybackRef.current = requestAnimationFrame(tick);
    } else if (timelinePlaybackRef.current) {
      cancelAnimationFrame(timelinePlaybackRef.current);
      timelinePlaybackRef.current = null;
    }
    return () => {
      if (timelinePlaybackRef.current) cancelAnimationFrame(timelinePlaybackRef.current);
    };
  }, [timelinePlaying, isLooping, timeline.duration, setPlayheadPosition]);

  // Source playback loop.
  useEffect(() => {
    if (sourcePlaying && selectedAsset?.path) {
      lastTimelineFrameRef.current = performance.now();
      const tick = (now: number) => {
        const delta = (now - lastTimelineFrameRef.current) / 1000;
        lastTimelineFrameRef.current = now;
        setSourceTime((prev) => {
          const duration = selectedAsset.duration || 0;
          const next = prev + delta;
          if (isLooping && duration > 0 && next > duration) {
            return 0;
          }
          if (duration > 0 && next >= duration) {
            setSourcePlaying(false);
            return duration;
          }
          return next;
        });
        sourcePlaybackRef.current = requestAnimationFrame(tick);
      };
      sourcePlaybackRef.current = requestAnimationFrame(tick);
    } else if (sourcePlaybackRef.current) {
      cancelAnimationFrame(sourcePlaybackRef.current);
      sourcePlaybackRef.current = null;
    }
    return () => {
      if (sourcePlaybackRef.current) cancelAnimationFrame(sourcePlaybackRef.current);
    };
  }, [sourcePlaying, isLooping, selectedAsset]);

  // Sync source video element to sourceTime.
  useEffect(() => {
    const video = sourceVideoRef.current;
    if (!video || !selectedAsset?.path) return;
    if (Math.abs(video.currentTime - sourceTime) > 0.05) {
      video.currentTime = Math.max(0, sourceTime);
    }
  }, [sourceTime, selectedAsset]);

  // Pause/play source video element.
  useEffect(() => {
    const video = sourceVideoRef.current;
    if (!video || !selectedAsset?.path) return;
    if (sourcePlaying) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [sourcePlaying, selectedAsset]);

  // Reset source time when asset changes.
  useEffect(() => {
    setSourceTime(0);
    setSourcePlaying(false);
    setSourceError(null);
  }, [selectedAssetId]);

  const handleTimelineStep = (direction: number) => {
    const frameStep = 1 / 30;
    setPlayheadPosition(Math.max(0, playheadPosition + direction * frameStep));
  };

  const handleSourceStep = (direction: number) => {
    const frameStep = 1 / 30;
    const duration = selectedAsset?.duration || 0;
    setSourceTime((prev) => Math.max(0, Math.min(duration, prev + direction * frameStep)));
  };

  const renderTimelineViewer = () => (
    <div className="flex flex-col h-full min-h-0 bg-black overflow-hidden">
      <div className="flex-1 min-h-0 relative">
        <VideoPreview
          isPlaying={timelinePlaying}
          previewQuality={previewQuality}
          onTimeUpdate={(time) => {
            if (timelinePlaying) {
              setPlayheadPosition(time);
            }
          }}
        />
      </div>
      <div className="h-9 bg-[#121212] border-t border-[#222] flex items-center justify-between px-4 flex-shrink-0">
        <div className="flex items-center gap-3">
          <TransportControls
            isPlaying={timelinePlaying}
            onPlayPause={() => setTimelinePlaying((p) => !p)}
            onStepBack={() => handleTimelineStep(-1)}
            onStepForward={() => handleTimelineStep(1)}
            onToggleLoop={onToggleLoop}
            isLooping={isLooping}
          />
        </div>
        <div className="flex items-center gap-4 text-[11px] font-mono text-[#aaa]">
          <span className="text-white">{formatTime(playheadPosition)}</span>
          <span className="text-[#555]">/</span>
          <span>{formatTime(timeline.duration)}</span>
        </div>
      </div>
    </div>
  );

  const renderSourceViewer = () => {
    const asset = selectedAsset;
    if (!asset?.path) {
      return (
        <div className="flex flex-col h-full min-h-0 bg-black overflow-hidden">
          <div className="flex-1 flex flex-col items-center justify-center text-[#555] gap-3">
            <div className="w-16 h-16 rounded-full border-2 border-dashed border-[#444] flex items-center justify-center">
              <span className="text-2xl text-[#444]">▶</span>
            </div>
            <span className="text-sm">Select media in the bin to preview</span>
          </div>
          <div className="h-9 bg-[#121212] border-t border-[#222] flex items-center justify-between px-4 flex-shrink-0">
            {/* No media selected: show the controls, but disabled rather than dead. */}
            <TransportControls
              isPlaying={false}
              onPlayPause={() => {}}
              onStepBack={() => {}}
              onStepForward={() => {}}
              onToggleLoop={onToggleLoop}
              isLooping={isLooping}
              disabled
            />
            <div className="text-[11px] font-mono text-[#aaa]">--:--:--</div>
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-col h-full min-h-0 bg-black overflow-hidden">
        <div className="flex-1 min-h-0 relative flex items-center justify-center">
          {asset.type === "image" ? (
            <img
              src={fileSrc(asset.path)}
              alt={asset.name}
              className="max-w-full max-h-full object-contain"
            />
          ) : (
            <video
              data-testid="source-preview-video"
              ref={sourceVideoRef}
              src={fileSrc(previewPathFor(asset, previewQuality))}
              className="max-w-full max-h-full object-contain"
              controls
              muted
              playsInline
              onTimeUpdate={(e) => setSourceTime(e.currentTarget.currentTime)}
              onError={() => setSourceError("Unable to play this video. Check its format and file access.")}
            />
          )}
          {sourceError && (
            <div role="alert" className="absolute bottom-3 left-3 right-3 z-50 rounded bg-red-950/90 px-3 py-2 text-xs text-red-200">
              {sourceError}
            </div>
          )}
        </div>
        <div className="h-9 bg-[#121212] border-t border-[#222] flex items-center justify-between px-4 flex-shrink-0">
          <div className="flex items-center gap-3">
            <TransportControls
              isPlaying={sourcePlaying}
              onPlayPause={() => setSourcePlaying((p) => !p)}
              onStepBack={() => handleSourceStep(-1)}
              onStepForward={() => handleSourceStep(1)}
              onToggleLoop={onToggleLoop}
              isLooping={isLooping}
            />
          </div>
          <div className="flex items-center gap-4 text-[11px] font-mono text-[#aaa]">
            <span className="text-white">{formatTime(sourceTime)}</span>
            <span className="text-[#555]">/</span>
            <span>{formatTime(asset.duration)}</span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#0a0a0a]">
      {/* Preview header */}
      <div className="h-8 bg-[#121212] border-b border-[#222] flex items-center justify-between px-3 flex-shrink-0">
        <div className="flex items-center h-full gap-2">
          <button
            onClick={onToggleViewerMode}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium transition ${
              viewerMode === "dual"
                ? "bg-[#1a3a5a] text-blue-300"
                : "bg-[#1f1f1f] text-white hover:bg-[#2a2a2a]"
            }`}
            title={viewerMode === "dual" ? "Switch to single viewer" : "Switch to dual viewer"}
          >
            {viewerMode === "dual" ? <LayoutGrid size={13} /> : <Square size={13} />}
            {viewerMode === "dual" ? "Dual View" : "Single View"}
          </button>
          {viewerMode === "dual" && (
            <span className="text-[10px] text-[#666]">Source / Timeline</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-[#666]">Quality</span>
          <select
            value={previewQuality}
            data-testid="preview-quality-select"
            onChange={(e) => onPreviewQualityChange(e.target.value as PreviewQuality)}
            className="bg-[#1a1a1a] border border-[#333] rounded text-[10px] px-2 py-0.5 text-[#aaa] focus:outline-none"
          >
            <option value="auto">Auto</option>
            <option value="full">Full</option>
            <option value="half">1/2</option>
            <option value="quarter">1/4</option>
          </select>
        </div>
      </div>

      {/* Viewers */}
      {viewerMode === "single" ? (
        <div className="flex-1 min-h-0">{renderTimelineViewer()}</div>
      ) : (
        <div className="flex-1 min-h-0 flex">
          <div className="flex-1 min-w-0 border-r border-[#222]">{renderSourceViewer()}</div>
          <div className="flex-1 min-w-0">{renderTimelineViewer()}</div>
        </div>
      )}
    </div>
  );
};
