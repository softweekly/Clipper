import type React from "react";
import {
  SkipBack,
  Play,
  Pause,
  SkipForward,
  Repeat,
  Maximize,
} from "lucide-react";

interface TransportControlsProps {
  isPlaying: boolean;
  onPlayPause: () => void;
  onStepBack?: () => void;
  onStepForward?: () => void;
  onToggleLoop?: () => void;
  isLooping?: boolean;
}

export const TransportControls: React.FC<TransportControlsProps> = ({
  isPlaying,
  onPlayPause,
  onStepBack,
  onStepForward,
  onToggleLoop,
  isLooping = false,
}) => {
  return (
    <div className="flex items-center gap-4">
      <button
        onClick={onStepBack}
        className="text-[#aaa] hover:text-white transition"
        title="Previous frame"
      >
        <SkipBack size={18} />
      </button>

      <button
        onClick={onPlayPause}
        aria-label={isPlaying ? "Pause" : "Play"}
        className="px-2 py-1 rounded bg-white text-black flex items-center justify-center hover:scale-105 active:scale-95 transition"
      >
        {isPlaying ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
      </button>

      <button
        onClick={onStepForward}
        className="text-[#aaa] hover:text-white transition"
        title="Next frame"
      >
        <SkipForward size={18} />
      </button>

      <button
        onClick={onToggleLoop}
        className={`transition ${isLooping ? "text-green-400" : "text-[#aaa] hover:text-white"}`}
        title="Loop playback"
      >
        <Repeat size={16} />
      </button>

      <button
        className="text-[#aaa] hover:text-white transition"
        title="Fullscreen"
      >
        <Maximize size={16} />
      </button>
    </div>
  );
};
