import type React from "react";
import { useEffect, useState } from "react";
import { SkipBack, Play, Pause, SkipForward, Repeat, Maximize, Minimize } from "lucide-react";

interface TransportControlsProps {
  isPlaying: boolean;
  onPlayPause: () => void;
  onStepBack?: () => void;
  onStepForward?: () => void;
  onToggleLoop?: () => void;
  isLooping?: boolean;
  /**
   * Element to put into fullscreen. Defaults to the document body, which makes
   * the whole editor fullscreen.
   */
  fullscreenTarget?: HTMLElement | null;
  /** Disable playback controls (e.g. the empty source viewer). */
  disabled?: boolean;
}

export const TransportControls: React.FC<TransportControlsProps> = ({
  isPlaying,
  onPlayPause,
  onStepBack,
  onStepForward,
  onToggleLoop,
  isLooping = false,
  fullscreenTarget,
  disabled = false,
}) => {
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Reflect browser-driven changes too (Esc, F11, system gestures).
  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement));
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      const target = fullscreenTarget ?? document.documentElement;
      await target.requestFullscreen();
    } catch (error) {
      // Fullscreen can be blocked by the browser or unsupported (e.g. in tests).
      console.error("Fullscreen toggle failed", error);
    }
  };

  return (
    <div className="flex items-center gap-4">
      <button
        type="button"
        disabled={disabled}
        onClick={onStepBack}
        className="text-[#aaa] hover:text-white transition disabled:opacity-30 disabled:cursor-not-allowed"
        title="Previous frame"
        aria-label="Previous frame"
      >
        <SkipBack size={18} />
      </button>

      <button
        type="button"
        disabled={disabled}
        onClick={onPlayPause}
        aria-label={isPlaying ? "Pause" : "Play"}
        className="px-2 py-1 rounded bg-white text-black flex items-center justify-center hover:scale-105 active:scale-95 transition disabled:opacity-40 disabled:hover:scale-100"
      >
        {isPlaying ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
      </button>

      <button
        type="button"
        disabled={disabled}
        onClick={onStepForward}
        className="text-[#aaa] hover:text-white transition"
        title="Next frame"
        aria-label="Next frame"
      >
        <SkipForward size={18} />
      </button>

      <button
        type="button"
        disabled={disabled}
        onClick={onToggleLoop}
        aria-pressed={isLooping}
        className={`transition ${isLooping ? "text-green-400" : "text-[#aaa] hover:text-white"}`}
        title="Loop playback"
        aria-label="Loop playback"
      >
        <Repeat size={16} />
      </button>

      <button
        type="button"
        data-testid="fullscreen-button"
        onClick={() => void toggleFullscreen()}
        className="text-[#aaa] hover:text-white transition"
        title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
        aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
      >
        {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
      </button>
    </div>
  );
};
