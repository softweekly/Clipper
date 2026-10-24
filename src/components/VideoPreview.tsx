import { useEffect, useRef } from "react";
import { useProjectStore } from "../store/projectStore";
import { convertFileSrc } from "@tauri-apps/api/core";

interface VideoPreviewProps {
  isPlaying: boolean;
  onTimeUpdate?: (time: number) => void;
}

export const VideoPreview: React.FC<VideoPreviewProps> = ({
  isPlaying,
  onTimeUpdate,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const { timeline, playheadPosition, mediaBin, captions } = useProjectStore();

  const getCurrentClip = () => {
    for (const track of timeline.tracks) {
      const clip = track.clips.find(
        (c) =>
          playheadPosition >= c.startTime &&
          playheadPosition <= c.startTime + c.duration,
      );
      if (clip) return clip;
    }
    return null;
  };

  const currentClip = getCurrentClip();
  const currentAsset = currentClip
    ? mediaBin.find((a) => a.id === currentClip.assetId)
    : null;

  const getVideoSrc = () => {
    if (!currentAsset) return undefined;
    if (!currentAsset.path) return undefined;

    // In Tauri, convert absolute file paths to a webview-safe URL
    if (currentAsset.path.includes(":\\") || currentAsset.path.startsWith("/")) {
      try {
        return convertFileSrc(currentAsset.path);
      } catch {
        return currentAsset.path;
      }
    }

    return currentAsset.path;
  };

  const currentCaption = captions.find(
    (c) => playheadPosition >= c.startTime && playheadPosition <= c.endTime,
  );

  const videoSrc = getVideoSrc();

  const cssFilter = currentClip
    ? currentClip.effects
        .map((effect) => {
          const value = effect.params.value as number;
          switch (effect.id) {
            case "blur":
              return `blur(${value}px)`;
            case "brightness":
              return `brightness(${value}%)`;
            case "contrast":
              return `contrast(${value}%)`;
            case "saturate":
              return `saturate(${value}%)`;
            case "hue-rotate":
              return `hue-rotate(${value}deg)`;
            case "grayscale":
              return `grayscale(${value}%)`;
            case "sepia":
              return `sepia(${value}%)`;
            case "invert":
              return `invert(${value}%)`;
            default:
              return "";
          }
        })
        .filter(Boolean)
        .join(" ")
    : "";

  useEffect(() => {
    if (!videoRef.current || !currentClip) return;
    const relativeTime = playheadPosition - currentClip.startTime + currentClip.offset;
    if (Math.abs(videoRef.current.currentTime - relativeTime) > 0.05) {
      videoRef.current.currentTime = Math.max(0, relativeTime);
    }
  }, [playheadPosition, currentClip]);

  useEffect(() => {
    if (!videoRef.current || !currentClip) return;
    if (isPlaying) {
      videoRef.current.play().catch(() => {});
    } else {
      videoRef.current.pause();
    }
  }, [isPlaying, currentClip]);

  const handleTimeUpdate = () => {
    if (!videoRef.current || !currentClip || !onTimeUpdate) return;
    const absoluteTime =
      videoRef.current.currentTime - currentClip.offset + currentClip.startTime;
    onTimeUpdate(absoluteTime);
  };

  return (
    <div className="relative w-full h-full flex items-center justify-center bg-black overflow-hidden">
      {currentAsset && videoSrc ? (
        <>
          <video
            ref={videoRef}
            src={videoSrc}
            className="max-w-full max-h-full object-contain"
            style={{ filter: cssFilter }}
            onTimeUpdate={handleTimeUpdate}
            muted
            playsInline
          />
          {currentCaption && (
            <div className="absolute bottom-12 left-1/2 -translate-x-1/2 bg-black/70 text-white px-4 py-1.5 rounded text-sm font-medium max-w-[80%] text-center">
              {currentCaption.text}
            </div>
          )}
        </>
      ) : (
        <div className="text-[#555] text-sm flex flex-col items-center gap-3">
          <div className="w-16 h-16 rounded-full border-2 border-dashed border-[#444] flex items-center justify-center">
            <span className="text-2xl text-[#444]">▶</span>
          </div>
          <span>No media at current playhead</span>
        </div>
      )}
    </div>
  );
};
