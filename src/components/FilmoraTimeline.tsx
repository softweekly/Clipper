import type React from "react";
import { useState, useRef, useEffect } from "react";
import { useProjectStore } from "../store/projectStore";
import { TrackHeader } from "./TrackHeader";
import { TimelineToolbar } from "./TimelineToolbar";

interface FilmoraTimelineProps {
  onClipSelect: (clipId: string) => void;
  onPlayheadDrag?: (time: number) => void;
}

export const FilmoraTimeline: React.FC<FilmoraTimelineProps> = ({
  onClipSelect,
  onPlayheadDrag,
}) => {
  const {
    timeline,
    playheadPosition,
    setPlayheadPosition,
    addClipToTrack,
    mediaBin,
    moveClip,
    updateClipDuration,
  } = useProjectStore();

  const PIXELS_PER_SECOND = 40;
  const TRACK_HEADER_WIDTH = 72;

  const trackAreaRef = useRef<HTMLDivElement>(null);
  const [draggingClip, setDraggingClip] = useState<{
    id: string;
    type: "move" | "trim-start" | "trim-end";
    initialX: number;
    initialStartTime: number;
    initialDuration: number;
  } | null>(null);

  const duration = Math.max(timeline.duration, 120);

  const handleRulerClick = (e: React.MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left - TRACK_HEADER_WIDTH;
    const time = Math.max(0, x / PIXELS_PER_SECOND);
    setPlayheadPosition(time);
    onPlayheadDrag?.(time);
  };

  const handleTrackAreaClick = (e: React.MouseEvent) => {
    if (!trackAreaRef.current || draggingClip) return;
    const rect = trackAreaRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const time = Math.max(0, x / PIXELS_PER_SECOND);
    setPlayheadPosition(time);
    onPlayheadDrag?.(time);
  };

  const handleClipMouseDown = (
    e: React.MouseEvent,
    clipId: string,
    startTime: number,
    duration: number,
  ) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const edgeThreshold = 8;

    let type: "move" | "trim-start" | "trim-end" = "move";
    if (x < edgeThreshold) type = "trim-start";
    else if (x > rect.width - edgeThreshold) type = "trim-end";

    setDraggingClip({
      id: clipId,
      type,
      initialX: e.clientX,
      initialStartTime: startTime,
      initialDuration: duration,
    });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!draggingClip) return;

    const deltaX = e.clientX - draggingClip.initialX;
    const deltaTime = deltaX / PIXELS_PER_SECOND;

    if (draggingClip.type === "move") {
      moveClip(draggingClip.id, draggingClip.initialStartTime + deltaTime);
    } else if (draggingClip.type === "trim-start") {
      const newStartTime = Math.max(
        0,
        draggingClip.initialStartTime + deltaTime,
      );
      const durationDiff = draggingClip.initialStartTime - newStartTime;
      updateClipDuration(
        draggingClip.id,
        Math.max(0.1, draggingClip.initialDuration + durationDiff),
      );
      moveClip(draggingClip.id, newStartTime);
    } else if (draggingClip.type === "trim-end") {
      updateClipDuration(
        draggingClip.id,
        Math.max(0.1, draggingClip.initialDuration + deltaTime),
      );
    }
  };

  const handleMouseUp = () => {
    setDraggingClip(null);
  };

  const handleDrop = (e: React.DragEvent, trackId: string) => {
    e.preventDefault();
    const assetId = e.dataTransfer.getData("assetId");
    if (!assetId || !trackAreaRef.current) return;

    const asset = mediaBin.find((a) => a.id === assetId);
    if (!asset) return;

    const rect = trackAreaRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const startTime = Math.max(0, x / PIXELS_PER_SECOND);

    addClipToTrack(trackId, {
      assetId: asset.id,
      startTime,
      duration: asset.duration,
      offset: 0,
      layer: 0,
      effects: [],
    });
  };

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    const frames = Math.floor((seconds % 1) * 30);
    if (h > 0) {
      return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}:${frames.toString().padStart(2, "0")}`;
    }
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}:${frames.toString().padStart(2, "0")}`;
  };

  const trackAreaWidth = Math.max(0, duration * PIXELS_PER_SECOND);

  return (
    <div
      className="flex flex-col h-full bg-[#0f0f0f] text-white select-none"
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      <TimelineToolbar />

      {/* Ruler */}
      <div
        className="relative h-7 border-b border-[#2a2a2a] bg-[#121212] cursor-crosshair overflow-hidden"
        onClick={handleRulerClick}
      >
        <div className={`absolute top-0 left-0 h-full w-[${TRACK_HEADER_WIDTH}px]`} />
        <div
          className="absolute top-0 h-full"
          style={{ left: TRACK_HEADER_WIDTH, width: trackAreaWidth }}
        >
          {Array.from({ length: Math.ceil(duration / 5) + 1 }).map((_, i) => (
            <div
              key={i}
              className="absolute top-0 bottom-0 border-l border-[#3a3a3a] text-[10px] text-[#888] pl-1 select-none"
              style={{ left: i * 5 * PIXELS_PER_SECOND }}
            >
              <span className="block mt-0.5">{formatTime(i * 5)}</span>
            </div>
          ))}
        </div>

        {/* Playhead on ruler */}
        <div
          className="absolute top-0 bottom-0 z-20 pointer-events-none"
          style={{ left: TRACK_HEADER_WIDTH + playheadPosition * PIXELS_PER_SECOND }}
        >
          <div className="w-px h-full bg-red-500" />
          <div className="absolute -top-0.5 -translate-x-1/2 w-3 h-3 bg-red-500 rotate-45" />
        </div>
      </div>

      {/* Tracks + Headers */}
      <div className="flex-1 flex overflow-hidden">
        {/* Track headers */}
        <div className="flex-shrink-0 w-[72px] bg-[#121212] border-r border-[#2a2a2a]">
          {timeline.tracks.map((track) => (
            <TrackHeader
              key={track.id}
              id={track.id}
              type={track.type}
              height={track.type === "audio" ? 60 : 72}
            />
          ))}
        </div>

        {/* Tracks area */}
        <div
          ref={trackAreaRef}
          className="flex-1 overflow-auto relative bg-[#0d0d0d]"
          onDragOver={(e) => e.preventDefault()}
          onClick={handleTrackAreaClick}
        >
          <div
            className="relative min-w-full"
            style={{ width: trackAreaWidth }}
          >
            {/* Background grid lines */}
            {Array.from({ length: Math.ceil(duration / 5) + 1 }).map((_, i) => (
              <div
                key={`grid-${i}`}
                className="absolute top-0 bottom-0 border-l border-[#1e1e1e] pointer-events-none"
                style={{ left: i * 5 * PIXELS_PER_SECOND }}
              />
            ))}

            {timeline.tracks.map((track) => (
              <div
                key={track.id}
                className={`relative border-b border-[#222] ${track.type === "audio" ? "h-[60px]" : "h-[72px]"}`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => handleDrop(e, track.id)}
              >
                {track.clips.map((clip) => {
                  const asset = mediaBin.find((a) => a.id === clip.assetId);
                  const thumbCount = Math.max(
                    1,
                    Math.floor((clip.duration * PIXELS_PER_SECOND) / 24),
                  );
                  return (
                    <div
                      key={clip.id}
                      onMouseDown={(e) =>
                        handleClipMouseDown(e, clip.id, clip.startTime, clip.duration)
                      }
                      onClick={() => onClipSelect(clip.id)}
                      className="absolute top-1.5 h-[calc(100%-12px)] rounded-md overflow-hidden border border-[#2a5a8a] bg-gradient-to-b from-[#1a4a7a] to-[#0f2f4f] cursor-move group shadow-sm hover:border-[#4a9aff]"
                      style={{
                        left: clip.startTime * PIXELS_PER_SECOND,
                        width: Math.max(24, clip.duration * PIXELS_PER_SECOND),
                      }}
                    >
                      {/* Filmstrip thumbnails */}
                      <div className="absolute inset-0 flex opacity-40 pointer-events-none">
                        {Array.from({ length: thumbCount }).map((_, idx) => (
                          <div
                            key={idx}
                            className="flex-shrink-0 w-6 h-full border-r border-[#0f2f4f]/50 bg-[#163a60]"
                          />
                        ))}
                      </div>

                      {/* Clip label */}
                      <div className="absolute inset-0 flex items-center px-2 z-10">
                        <span className="text-[10px] font-medium text-white truncate drop-shadow">
                          {asset?.name || clip.assetId}
                        </span>
                      </div>

                      {/* Trim handles */}
                      <div className="absolute left-0 top-0 bottom-0 w-2 cursor-w-resize bg-white/10 hover:bg-white/25 z-20" />
                      <div className="absolute right-0 top-0 bottom-0 w-2 cursor-e-resize bg-white/10 hover:bg-white/25 z-20" />
                    </div>
                  );
                })}

                {/* Audio waveform placeholder */}
                {track.type === "audio" &&
                  track.clips.map((clip) => (
                    <div
                      key={`wave-${clip.id}`}
                      className="absolute top-1/2 -translate-y-1/2 pointer-events-none opacity-60"
                      style={{
                        left: clip.startTime * PIXELS_PER_SECOND,
                        width: clip.duration * PIXELS_PER_SECOND,
                      }}
                    >
                      <AudioWaveform />
                    </div>
                  ))}
              </div>
            ))}

            {/* Playhead line in tracks */}
            <div
              className="absolute top-0 bottom-0 w-px bg-red-500 z-30 pointer-events-none"
              style={{ left: playheadPosition * PIXELS_PER_SECOND }}
            >
              <div className="absolute -top-1 -translate-x-1/2 w-2.5 h-2.5 bg-red-500 rotate-45" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const AudioWaveform: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = canvas.offsetWidth || 120;
    const height = 36;
    canvas.width = width;
    canvas.height = height;

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "rgba(100, 200, 255, 0.7)";

    const barWidth = 2;
    const gap = 1;
    const bars = Math.floor(width / (barWidth + gap));
    const center = height / 2;

    for (let i = 0; i < bars; i++) {
      const amplitude = 4 + Math.random() * 12;
      const x = i * (barWidth + gap);
      ctx.fillRect(x, center - amplitude / 2, barWidth, amplitude);
    }
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-9"
      style={{ minWidth: "100%" }}
    />
  );
};
