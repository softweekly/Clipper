import type React from "react";
import { Eye, EyeOff, Volume2, VolumeX, Headphones } from "lucide-react";
import { useProjectStore } from "../store/projectStore";

interface TrackHeaderProps {
  id: string;
  type: "video" | "audio" | "caption";
  height: number;
}

export const TrackHeader: React.FC<TrackHeaderProps> = ({ id, type, height }) => {
  const track = useProjectStore((state) =>
    state.timeline.tracks.find((t) => t.id === id),
  );
  const { setTrackLocked, setTrackVisible, setTrackMuted, setTrackSolo, removeTrack } =
    useProjectStore();

  const isAudio = type === "audio";
  const label = isAudio
    ? `Audio ${id.replace(/\D/g, "")}`
    : `Video ${id.replace(/\D/g, "")}`;

  const locked = track?.locked ?? false;
  const visible = track?.visible ?? true;
  const muted = track?.muted ?? false;
  const solo = track?.solo ?? false;
  const clipCount = track?.clips.length ?? 0;
  const isOnlyTrack = useProjectStore((state) => state.timeline.tracks.length) <= 1;

  return (
    <div
      data-testid={`track-header-${id}`}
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
              data-testid={`track-lock-${id}`}
              onClick={() => setTrackLocked(id, !locked)}
              className={`p-0.5 rounded ${
                locked ? "text-yellow-500" : "text-[#666] hover:text-[#aaa]"
              }`}
              title={locked ? "Unlock track" : "Lock track"}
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
                {locked ? (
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
              data-testid={`track-solo-${id}`}
              onClick={() => setTrackSolo(id, !solo)}
              className={`p-0.5 rounded text-[10px] font-bold ${
                solo ? "text-green-400" : "text-[#666] hover:text-[#aaa]"
              }`}
              title={solo ? "Un-solo track" : "Solo track"}
            >
              S
            </button>
            <button
              data-testid={`track-visible-${id}`}
              onClick={() =>
                isAudio ? setTrackMuted(id, !muted) : setTrackVisible(id, !visible)
              }
              className={`p-0.5 rounded ${
                (isAudio ? muted : !visible) ? "text-[#555]" : "text-[#aaa]"
              }`}
              title={
                isAudio
                  ? muted
                    ? "Unmute track"
                    : "Mute track"
                  : visible
                    ? "Hide track"
                    : "Show track"
              }
            >
              {isAudio ? (
                muted ? <VolumeX size={10} /> : <Volume2 size={10} />
              ) : visible ? (
                <Eye size={10} />
              ) : (
                <EyeOff size={10} />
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
          <button
            type="button"
            data-testid={`track-remove-${id}`}
            onClick={() => removeTrack(id)}
            disabled={isOnlyTrack}
            className={`ml-auto p-0.5 rounded ${
              isOnlyTrack ? "text-[#3a3a3a] cursor-not-allowed" : "text-[#666] hover:text-red-400"
            }`}
            title={
              isOnlyTrack
                ? "A project needs at least one track"
                : clipCount > 0
                  ? `Delete this track and its ${clipCount} clip${clipCount === 1 ? "" : "s"} — undo with Ctrl+Z`
                  : "Delete this empty track"
            }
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
              <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
};
