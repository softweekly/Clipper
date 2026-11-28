import type React from "react";
import { useState, useRef, useEffect } from "react";
import {
  beginHistoryTransaction,
  endHistoryTransaction,
  useProjectStore,
} from "../store/projectStore";
import type { Transition } from "../types/project";
import { TrackHeader } from "./TrackHeader";
import { rulerTicks } from "../lib/timelineRuler";
import { ClipFilmstrip } from "./ClipFilmstrip";
import { AudioWaveform } from "./AudioWaveform";
import { audioSourcePath } from "../services/audioProxies";
import { Wand2, Plus } from "lucide-react";
import { fileSrc } from "../utils/fileSrc";
import { DEFAULT_IMAGE_DURATION } from "../lib/timelinePlacement";
import { clearDraggedAssetId, getDraggedAssetId } from "../utils/mediaDrag";

interface FilmoraTimelineProps {
  onClipSelect: (clipId: string) => void;
  onPlayheadDrag?: (time: number) => void;
  snapEnabled?: boolean;
  gridEnabled?: boolean;
  zoom?: number;
}

export const FilmoraTimeline: React.FC<FilmoraTimelineProps> = ({
  onClipSelect,
  onPlayheadDrag,
  snapEnabled = true,
  gridEnabled = true,
  zoom = 1,
}) => {
  const {
    timeline,
    playheadPosition,
    moveClipToTrack,
    addTrack,
    setPlayheadPosition,
    addClipToTrack,
    mediaBin,
    moveClip,
    updateClipDuration,
    captions,
    transitions,
    addTransition,
    selectedClipIds,
    selectClip,
    clearSelection,
    updateClip,
    rippleTrimClip,
    rollTrimClips,
    slipClip,
    slideClip,
  } = useProjectStore();

  const BASE_PIXELS_PER_SECOND = 40;
  const PIXELS_PER_SECOND = BASE_PIXELS_PER_SECOND * zoom;
  const TRACK_HEADER_WIDTH = 72;

  const trackAreaRef = useRef<HTMLDivElement>(null);
  const trackRowsRef = useRef<HTMLDivElement>(null);
  const [draggingClip, setDraggingClip] = useState<{
    id: string;
    type:
      | "move"
      | "trim-start"
      | "trim-end"
      | "ripple-start"
      | "ripple-end"
      | "slip"
      | "slide"
      | "roll";
    edge: "start" | "end" | null;
    initialX: number;
    initialStartTime: number;
    initialDuration: number;
    initialOffset: number;
    initialSpeed: number;
  } | null>(null);
  const [lastSelectedClipId, setLastSelectedClipId] = useState<string | null>(null);
  const dragTransactionRef = useRef(false);

  const [draggingPlayhead, setDraggingPlayhead] = useState(false);
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const rulerRef = useRef<HTMLDivElement>(null);

  const handlePlayheadMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDraggingPlayhead(true);
  };

  const setPlayheadFromClientX = (clientX: number) => {
    const ref = rulerRef.current ?? trackAreaRef.current;
    if (!ref) return;
    const rect = ref.getBoundingClientRect();
    const isRuler = ref === rulerRef.current;
    const offset = isRuler ? TRACK_HEADER_WIDTH : 0;
    const scrollLeft = !isRuler && "scrollLeft" in ref ? (ref as HTMLDivElement).scrollLeft : 0;
    const x = clientX - rect.left - offset + scrollLeft;
    const time = Math.max(0, x / PIXELS_PER_SECOND);
    setPlayheadPosition(time);
    onPlayheadDrag?.(time);
  };

  const handleRulerMouseDown = (e: React.MouseEvent) => {
    if (draggingClip) return;
    handlePlayheadMouseDown(e);
    setPlayheadFromClientX(e.clientX);
  };

  const duration = Math.max(timeline.duration, 120);

  const SNAP_THRESHOLD_SECONDS = 0.25;

  const collectSnapTargets = (excludeClipId?: string) => {
    const targets = new Set<number>([0, playheadPosition]);
    for (const track of timeline.tracks) {
      for (const clip of track.clips) {
        if (clip.id === excludeClipId) continue;
        targets.add(clip.startTime);
        targets.add(Math.round((clip.startTime + clip.duration) * 1000) / 1000);
      }
    }
    return Array.from(targets);
  };

  const snapTime = (time: number, excludeClipId?: string): { time: number; line: number | null } => {
    if (!snapEnabled) {
      return { time: Math.max(0, time), line: null };
    }
    const targets = collectSnapTargets(excludeClipId);
    let bestDelta = Infinity;
    let snapTarget: number | null = null;
    for (const target of targets) {
      const delta = target - time;
      if (Math.abs(delta) < SNAP_THRESHOLD_SECONDS && Math.abs(delta) < Math.abs(bestDelta)) {
        bestDelta = delta;
        snapTarget = target;
      }
    }
    if (snapTarget !== null) {
      return { time: Math.max(0, time + bestDelta), line: snapTarget };
    }
    return { time: Math.max(0, time), line: null };
  };

  const handleRulerClick = (e: React.MouseEvent) => {
    if (draggingClip) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left - TRACK_HEADER_WIDTH;
    const time = Math.max(0, x / PIXELS_PER_SECOND);
    setPlayheadPosition(time);
    onPlayheadDrag?.(time);
  };

  const handleTrackAreaMouseDown = (e: React.MouseEvent) => {
    if (draggingClip) return;
    clearSelection();
    handlePlayheadMouseDown(e);
    setPlayheadFromClientX(e.clientX);
  };

  const findTrackForClip = (clipId: string) =>
    timeline.tracks.find((track) => track.clips.some((c) => c.id === clipId));

  const isTrackLocked = (clipId: string) => findTrackForClip(clipId)?.locked ?? false;

  const handleClipMouseDown = (
    e: React.MouseEvent,
    clipId: string,
    startTime: number,
    duration: number,
  ) => {
    e.stopPropagation();
    if (isTrackLocked(clipId)) return;

    const clip = timeline.tracks
      .flatMap((track) => track.clips)
      .find((c) => c.id === clipId);
    if (!clip) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const edgeThreshold = 8;

    let type:
      | "move"
      | "trim-start"
      | "trim-end"
      | "ripple-start"
      | "ripple-end"
      | "slip"
      | "slide"
      | "roll" = "move";
    let edge: "start" | "end" | null = null;
    if (x < edgeThreshold) {
      edge = "start";
      type = e.shiftKey ? "ripple-start" : e.altKey ? "roll" : "trim-start";
    } else if (x > rect.width - edgeThreshold) {
      edge = "end";
      type = e.shiftKey ? "ripple-end" : e.altKey ? "roll" : "trim-end";
    } else if (e.altKey) {
      type = "slip";
    } else if (e.ctrlKey || e.metaKey) {
      type = "slide";
    }

    beginHistoryTransaction(`drag:${clipId}`);
    dragTransactionRef.current = true;

    setDraggingClip({
      id: clipId,
      type,
      edge,
      initialX: e.clientX,
      initialStartTime: startTime,
      initialDuration: duration,
      initialOffset: clip.offset,
      initialSpeed: clip.speed ?? 1,
    });
  };

  const moveDraggedClip = (
    e: React.MouseEvent,
    drag: NonNullable<typeof draggingClip>,
    deltaTime: number,
  ) => {
    const rawTime = drag.initialStartTime + deltaTime;
    const { time: snappedTime, line } = snapTime(rawTime, drag.id);
    setSnapLine(line);

    // Dropping onto another track of the same kind moves the clip across.
    const rows = trackRowsRef.current?.getBoundingClientRect();
    const sourceTrack = timeline.tracks.find((track) =>
      track.clips.some((clip) => clip.id === drag.id),
    );
    if (rows && sourceTrack) {
      const offsetY = e.clientY - rows.top;
      let top = 0;
      for (const track of timeline.tracks) {
        const height = track.type === "audio" ? 60 : 72;
        const withinRow = offsetY >= top && offsetY < top + height;
        if (withinRow && track.id !== sourceTrack.id) {
          const sameKind = track.type === sourceTrack.type;
          if (sameKind && !track.locked && !sourceTrack.locked) {
            moveClipToTrack(drag.id, track.id, snappedTime);
            return;
          }
        }
        top += height;
      }
    }

    moveClip(drag.id, snappedTime);
  };

  const trimClipStart = (drag: NonNullable<typeof draggingClip>, deltaTime: number) => {
    const rawStart = Math.max(0, drag.initialStartTime + deltaTime);
    const { time: snappedStart, line } = snapTime(rawStart, drag.id);
    setSnapLine(line);
    const shift = snappedStart - drag.initialStartTime;
    const newDuration = Math.max(0.1, drag.initialDuration - shift);
    updateClip(drag.id, {
      startTime: snappedStart,
      offset: Math.max(0, drag.initialOffset + shift * drag.initialSpeed),
      duration: newDuration,
    });
  };

  const trimClipEnd = (drag: NonNullable<typeof draggingClip>, deltaTime: number) => {
    const rawEnd = drag.initialStartTime + drag.initialDuration + deltaTime;
    const { time: snappedEnd, line } = snapTime(rawEnd, drag.id);
    setSnapLine(line);
    updateClipDuration(
      drag.id,
      Math.max(0.1, snappedEnd - drag.initialStartTime),
    );
  };

  const rippleTrimStart = (drag: NonNullable<typeof draggingClip>, deltaTime: number) => {
    const rawStart = Math.max(0, drag.initialStartTime + deltaTime);
    const { time: snappedStart, line } = snapTime(rawStart, drag.id);
    setSnapLine(line);
    const shift = snappedStart - drag.initialStartTime;
    const newDuration = Math.max(0.1, drag.initialDuration - shift);
    rippleTrimClip(drag.id, "start", newDuration);
  };

  const rippleTrimEnd = (drag: NonNullable<typeof draggingClip>, deltaTime: number) => {
    const rawEnd = drag.initialStartTime + drag.initialDuration + deltaTime;
    const { time: snappedEnd, line } = snapTime(rawEnd, drag.id);
    setSnapLine(line);
    rippleTrimClip(
      drag.id,
      "end",
      Math.max(0.1, snappedEnd - drag.initialStartTime),
    );
  };

  const slideDraggedClip = (drag: NonNullable<typeof draggingClip>, deltaTime: number) => {
    const rawStart = Math.max(0, drag.initialStartTime + deltaTime);
    const { time: snappedStart, line } = snapTime(rawStart, drag.id);
    setSnapLine(line);
    slideClip(drag.id, snappedStart);
  };

  const rollTrimAtClip = (drag: NonNullable<typeof draggingClip>, deltaTime: number) => {
    const track = timeline.tracks.find((t) =>
      t.clips.some((c) => c.id === drag.id),
    );
    const clip = track?.clips.find((c) => c.id === drag.id);
    if (!track || !clip) return;
    const epsilon = 1e-3;
    const left =
      drag.edge === "end"
        ? clip
        : track.clips.find(
            (c) =>
              c.id !== clip.id &&
              Math.abs(c.startTime + c.duration - clip.startTime) < epsilon,
          );
    const right =
      drag.edge === "start"
        ? clip
        : track.clips.find(
            (c) =>
              c.id !== clip.id &&
              Math.abs(c.startTime - (clip.startTime + clip.duration)) < epsilon,
          );
    if (left && right && left.id !== right.id) {
      rollTrimClips(left.id, right.id, deltaTime);
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (draggingPlayhead) {
      setPlayheadFromClientX(e.clientX);
      return;
    }
    if (!draggingClip || isTrackLocked(draggingClip.id)) return;

    const deltaTime = (e.clientX - draggingClip.initialX) / PIXELS_PER_SECOND;
    switch (draggingClip.type) {
      case "move":
        moveDraggedClip(e, draggingClip, deltaTime);
        return;
      case "trim-start":
        trimClipStart(draggingClip, deltaTime);
        return;
      case "trim-end":
        trimClipEnd(draggingClip, deltaTime);
        return;
      case "ripple-start":
        rippleTrimStart(draggingClip, deltaTime);
        return;
      case "ripple-end":
        rippleTrimEnd(draggingClip, deltaTime);
        return;
      case "slip":
        slipClip(draggingClip.id, deltaTime * draggingClip.initialSpeed);
        return;
      case "slide":
        slideDraggedClip(draggingClip, deltaTime);
        return;
      case "roll":
        rollTrimAtClip(draggingClip, deltaTime);
        return;
    }
  };

  const handleMouseUp = () => {
    if (dragTransactionRef.current) {
      endHistoryTransaction();
      dragTransactionRef.current = false;
    }
    setDraggingClip(null);
    setDraggingPlayhead(false);
    setSnapLine(null);
  };

  const addAssetToTrack = (assetId: string, trackId: string, clientX: number) => {
    const targetTrack = timeline.tracks.find((track) => track.id === trackId);
    if (!targetTrack || targetTrack.locked) {
      clearDraggedAssetId();
      return;
    }

    const asset = mediaBin.find((a) => a.id === assetId);
    if (!asset || !trackAreaRef.current) {
      clearDraggedAssetId();
      return;
    }

    const audioAsset = asset.type === "audio";
    if (audioAsset !== (targetTrack.type === "audio")) {
      clearDraggedAssetId();
      return;
    }

    const rect = trackAreaRef.current.getBoundingClientRect();
    const x = clientX - rect.left + trackAreaRef.current.scrollLeft;
    const rawStartTime = Math.max(0, x / PIXELS_PER_SECOND);
    const { time: startTime } = snapTime(rawStartTime);

    addClipToTrack(trackId, {
      assetId: asset.id,
      startTime,
      duration:
        asset.duration > 0
          ? asset.duration
          : asset.type === "image" || asset.type === "text"
            ? DEFAULT_IMAGE_DURATION
            : 5,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      speed: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
    });
    clearDraggedAssetId();
  };

  useEffect(() => {
    const handlePointerUp = (event: PointerEvent) => {
      const assetId = getDraggedAssetId();
      const bounds = trackRowsRef.current?.getBoundingClientRect();
      if (!assetId || !bounds) {
        clearDraggedAssetId();
        return;
      }

      if (
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom
      ) {
        clearDraggedAssetId();
        return;
      }

      const trackAreaScrollTop = trackAreaRef.current?.scrollTop ?? 0;
      const y = event.clientY - bounds.top + trackAreaScrollTop;
      let top = 0;
      for (const track of timeline.tracks) {
        const height = track.type === "audio" ? 60 : 72;
        if (y >= top && y < top + height) {
          addAssetToTrack(assetId, track.id, event.clientX);
          return;
        }
        top += height;
      }
      clearDraggedAssetId();
    };

    const handlePointerCancel = () => clearDraggedAssetId();
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    return () => {
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
    };
  }, [timeline.tracks, mediaBin, playheadPosition, addClipToTrack]);

  const TRANSITION_TYPES: Transition["type"][] = [
    "dissolve",
    "fade_to_black",
    "fade_from_black",
    "wipe_right",
    "wipe_left",
    "wipe_up",
    "wipe_down",
    "slide_left",
    "slide_right",
    "slide_up",
    "slide_down",
    "zoom_in",
    "zoom_out",
    "blur",
    "pixelate",
    "circle_open",
    "circle_close",
    "diag_tl",
    "diag_tr",
    "diag_bl",
    "diag_br",
  ];

  const getTransition = (trackId: string, fromClipId: string, toClipId: string) =>
    transitions.find(
      (t) => t.trackId === trackId && t.fromClipId === fromClipId && t.toClipId === toClipId,
    );

  const cycleTransition = (trackId: string, fromClipId: string, toClipId: string) => {
    const existing = getTransition(trackId, fromClipId, toClipId);
    if (!existing) {
      addTransition({
        trackId,
        fromClipId,
        toClipId,
        type: "dissolve",
        duration: 0.5,
      });
      return;
    }
    const idx = TRANSITION_TYPES.indexOf(existing.type);
    const nextType = TRANSITION_TYPES[(idx + 1) % TRANSITION_TYPES.length];
    addTransition({
      trackId,
      fromClipId,
      toClipId,
      type: nextType,
      duration: existing.duration,
    });
  };


  const trackAreaWidth = Math.max(0, duration * PIXELS_PER_SECOND);

  return (
    <div
      data-testid="filmora-timeline"
      className="flex flex-col h-full bg-[#0f0f0f] text-white select-none"
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      {/* Ruler */}
      <div
        ref={rulerRef}
        data-testid="timeline-ruler"
        className="relative h-7 border-b border-[#2a2a2a] bg-[#121212] cursor-ew-resize overflow-hidden"
        onClick={handleRulerClick}
        onMouseDown={handleRulerMouseDown}
      >
        <div
          data-testid="add-track-controls"
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          className={`absolute top-0 left-0 h-full w-[${TRACK_HEADER_WIDTH}px] flex items-center justify-center gap-1 border-r border-[#2a2a2a] bg-[#121212] z-10`}
        >
          <button
            type="button"
            data-testid="add-video-track"
            onClick={() => addTrack("video")}
            title="Add a video track"
            aria-label="Add video track"
            className="text-[9px] leading-none px-1.5 py-1 rounded border border-[#2a2a2a] bg-[#1a1a1a] text-[#9aa] hover:bg-[#20364a] hover:text-white hover:border-[#3a7a9a] transition"
          >
            +V
          </button>
          <button
            type="button"
            data-testid="add-audio-track"
            onClick={() => addTrack("audio")}
            title="Add an audio track"
            aria-label="Add audio track"
            className="text-[9px] leading-none px-1.5 py-1 rounded border border-[#2a2a2a] bg-[#1a1a1a] text-[#9aa] hover:bg-[#20364a] hover:text-white hover:border-[#3a7a9a] transition"
          >
            +A
          </button>
        </div>
        <div
          className="absolute top-0 h-full"
          style={{ left: TRACK_HEADER_WIDTH, width: trackAreaWidth }}
        >
          {rulerTicks(duration, PIXELS_PER_SECOND).map((tick) => (
            <div
              key={tick.time}
              data-testid={tick.major ? "ruler-tick-major" : "ruler-tick-minor"}
              className={`absolute top-0 select-none border-l ${
                tick.major
                  ? "bottom-0 border-[#3a3a3a] text-[10px] text-[#888] pl-1"
                  : "bottom-2 border-[#2a2a2a]"
              }`}
              style={{ left: tick.time * PIXELS_PER_SECOND }}
            >
              {tick.label && <span className="block mt-0.5">{tick.label}</span>}
            </div>
          ))}
          <div
            className="absolute top-0 bottom-0 w-px bg-[#444]"
            style={{ left: duration * PIXELS_PER_SECOND }}
          />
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
      <div
        ref={trackRowsRef}
        data-testid="timeline-tracks-container"
        className="flex-1 flex overflow-hidden"
      >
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
          data-testid="tracks-area"
          ref={trackAreaRef}
          className="flex-1 overflow-auto relative bg-[#0d0d0d]"
          onMouseDown={handleTrackAreaMouseDown}
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }}
          onDrop={(event) => {
            event.preventDefault();
            const assetId = event.dataTransfer.getData("assetId") || getDraggedAssetId();
            if (!assetId || !trackAreaRef.current || !trackRowsRef.current) return;

            const trackBounds = trackRowsRef.current.getBoundingClientRect();
            const trackAreaScrollTop = trackAreaRef.current.scrollTop ?? 0;
            const y = event.clientY - trackBounds.top + trackAreaScrollTop;

            let top = 0;
            for (const track of timeline.tracks) {
              const height = track.type === "audio" ? 60 : 72;
              if (y >= top && y < top + height) {
                addAssetToTrack(assetId, track.id, event.clientX);
                return;
              }
              top += height;
            }
            clearDraggedAssetId();
          }}
        >
          <div
            className="relative min-w-full"
            style={{ width: trackAreaWidth }}
          >
            {/* Background grid lines */}
            {gridEnabled
              ? Array.from({ length: Math.ceil(duration / 5) + 1 }).map((_, i) => (
                  <div
                    key={`grid-${i}`}
                    className="absolute top-0 bottom-0 border-l border-[#1e1e1e] pointer-events-none"
                    style={{ left: i * 5 * PIXELS_PER_SECOND }}
                  />
                ))
              : null}

            {/* Magnetic snap indicator */}
            {snapLine !== null && (
              <div
                className="absolute top-0 bottom-0 z-30 pointer-events-none"
                style={{ left: snapLine * PIXELS_PER_SECOND }}
              >
                <div className="w-px h-full bg-[#1a7a4a]" />
              </div>
            )}

            {timeline.tracks.map((track) => (
              <div
                key={track.id}
                data-testid={`timeline-track-${track.id}-dropzone`}
                className={`relative border-b border-[#222] ${track.type === "audio" ? "h-[60px]" : "h-[72px]"}`}
              >
                {track.clips.map((clip) => {
                  const asset = mediaBin.find((a) => a.id === clip.assetId);
                  const clipWidth = Math.max(24, clip.duration * PIXELS_PER_SECOND);
                  const sortedClips = [...track.clips].sort((a, b) => a.startTime - b.startTime);
                  const sortedIndex = sortedClips.findIndex((c) => c.id === clip.id);
                  const nextClip = sortedClips[sortedIndex + 1];
                  const transition = nextClip
                    ? getTransition(track.id, clip.id, nextClip.id)
                    : undefined;
                  const isAdjacent =
                    nextClip && Math.abs(nextClip.startTime - (clip.startTime + clip.duration)) < 0.02;

                  return (
                    <div
                      key={clip.id}
                      data-testid="timeline-clip"
                      onMouseDown={(e) =>
                        handleClipMouseDown(e, clip.id, clip.startTime, clip.duration)
                      }
                      onClick={(e) => {
                        if (e.shiftKey && lastSelectedClipId) {
                          selectClip(clip.id, false, lastSelectedClipId);
                        } else {
                          selectClip(clip.id, e.ctrlKey || e.metaKey);
                        }
                        setLastSelectedClipId(clip.id);
                        onClipSelect(clip.id);
                      }}
                      className={`absolute top-1.5 h-[calc(100%-12px)] rounded-md overflow-hidden border cursor-move group shadow-sm hover:border-[#4a9aff] ${
                        selectedClipIds.includes(clip.id)
                          ? "border-yellow-400"
                          : clip.groupId
                            ? "border-[#1a7a4a]"
                            : "border-[#2a5a8a]"
                      } ${
                        selectedClipIds.includes(clip.id)
                          ? "bg-gradient-to-b from-[#5a4a1a] to-[#2f2f0f]"
                          : "bg-gradient-to-b from-[#1a4a7a] to-[#0f2f4f]"
                      }`}
                      style={{
                        left: clip.startTime * PIXELS_PER_SECOND,
                        width: clipWidth,
                      }}
                    >
                      {clip.groupId && (
                        <div className="absolute top-0 right-0 px-1 text-[8px] text-[#8fdf8f] bg-[#1a3a2a] rounded-bl">
                          G
                        </div>
                      )}
                      {asset && (asset.type === "video" || asset.type === "audio") && (
                        <div
                          className="absolute inset-x-0 bottom-0 pointer-events-none"
                          style={{ height: Math.max(18, Math.min(40, 72 * 0.34)) }}
                        >
                          <AudioWaveform
                            path={audioSourcePath(asset)}
                            width={clipWidth}
                            height={Math.max(18, Math.min(40, 72 * 0.34))}
                            offset={clip.offset}
                            duration={clip.duration}
                            sourceDuration={asset.duration}
                            speed={clip.speed ?? 1}
                            speedClip={clip}
                            muted={Boolean(track.muted)}
                          />
                        </div>
                      )}

                      {asset?.path && asset.type === "video" ? (
                        <ClipFilmstrip
                          path={asset.path}
                          duration={clip.duration}
                          width={clipWidth}
                        />
                      ) : asset?.path && asset.type === "image" ? (
                        <img
                          src={fileSrc(asset.path)}
                          alt=""
                          className="absolute inset-0 w-full h-full object-cover opacity-60 pointer-events-none"
                        />
                      ) : (
                        <div className="absolute inset-0 flex opacity-40 pointer-events-none">
                          {Array.from({ length: Math.max(1, Math.floor(clipWidth / 24)) }).map((_, idx) => (
                            <div
                              key={idx}
                              className="flex-shrink-0 w-6 h-full border-r border-[#0f2f4f]/50 bg-[#163a60]"
                            />
                          ))}
                        </div>
                      )}

                      <div className="absolute inset-0 flex items-center px-2 z-10">
                        <span className="text-[10px] font-medium text-white truncate drop-shadow">
                          {asset?.name || clip.assetId}
                        </span>
                      </div>

                      <div className="absolute left-0 top-0 bottom-0 w-2 cursor-w-resize bg-white/10 hover:bg-white/25 z-20" />
                      <div className="absolute right-0 top-0 bottom-0 w-2 cursor-e-resize bg-white/10 hover:bg-white/25 z-20" />

                      {isAdjacent && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            cycleTransition(track.id, clip.id, nextClip.id);
                          }}
                          className={`absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 z-30 p-0.5 rounded-full border border-[#333] shadow-sm transition ${
                            transition
                              ? "bg-purple-500 text-white hover:bg-purple-400"
                              : "bg-[#222] text-[#777] hover:bg-[#333] hover:text-white"
                          }`}
                          title={transition ? `${transition.type} ${transition.duration}s` : "Add transition"}
                        >
                          {transition ? <Wand2 size={10} /> : <Plus size={10} />}
                        </button>
                      )}
                    </div>
                  );
                })}

                {track.type === "caption" &&
                  captions.map((caption) => (
                    <div
                      key={caption.id}
                      className="absolute top-2 h-[calc(100%-16px)] rounded bg-yellow-500/20 border border-yellow-500/50 flex items-center px-2 overflow-hidden"
                      style={{
                        left: caption.startTime * PIXELS_PER_SECOND,
                        width: Math.max(24, (caption.endTime - caption.startTime) * PIXELS_PER_SECOND),
                      }}
                      title={caption.text}
                    >
                      <span className="text-[9px] text-yellow-200 truncate">{caption.text}</span>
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
