import type React from "react";
import { Eye, EyeOff, Volume2, VolumeX, Headphones } from "lucide-react";
import { useState } from "react";

interface TrackHeaderProps {
  id: string;
  type: "video" | "audio" | "caption";
  height: number;
}

export const TrackHeader: React.FC<TrackHeaderProps> = ({ id, type, height }) => {
  const [isVisible, setIsVisible] = useState(true);
  const [isLocked, setIsLocked] = useState(false);

  const isAudio = type === "audio";
  const label = isAudio ? `Audio ${id.replace(/\D/g, "")}` : `Video ${id.replace(/\D/g, "")}`;

  return (
    <div
      className={`flex items-center px-2 border-b border-[#222] bg-[#121212] ${
        height === 60 ? "h-[60px]" : "h-[72px]"
      }`}
    >
      <div className="flex flex-col gap-1 w-full">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold text-[#aaa] uppercase truncate">
            {label}
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setIsLocked(!isLocked)}
              className={`p-0.5 rounded ${isLocked ? "text-yellow-500" : "text-[#666] hover:text-[#aaa]"}`}
              title={isLocked ? "Unlock track" : "Lock track"}
            >
              <svg
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {isLocked ? (
                  <>
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </>
                ) : (
                  <>
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 9.9-1" />
                  </>
                )}
              </svg>
            </button>
            <button
              onClick={() => setIsVisible(!isVisible)}
              className={`p-0.5 rounded ${isVisible ? "text-[#aaa]" : "text-[#555]"}`}
              title={isVisible ? "Hide track" : "Show track"}
            >
              {isVisible ? (
                isAudio ? <Volume2 size={10} /> : <Eye size={10} />
              ) : (
                isAudio ? <VolumeX size={10} /> : <EyeOff size={10} />
              )}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[9px] text-[#666]">
          {isAudio ? (
            <Headphones size={10} className="text-[#777]" />
          ) : (
            <Eye size={10} className="text-[#777]" />
          )}
          <span className="truncate">{id.toUpperCase()}</span>
        </div>
      </div>
    </div>
  );
};
