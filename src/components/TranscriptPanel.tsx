import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Subtitles, Loader2, Scissors, Search, Sparkles, Wand2 } from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import { executeTool } from "../services/toolRegistry";
import {
  buildSourceWindows,
  findTranscriptMatches,
  type TranscriptMatch,
} from "../lib/transcriptSearch";
import type { TranscriptionSegment } from "../types/project";

/** Stable identity so memo dependencies do not churn. */
const EMPTY_SEGMENTS: TranscriptionSegment[] = [];

interface TranscriptPanelProps {
  /** Asset currently selected in the media bin, if any. */
  selectedAssetId: string | null;
}

function formatTimecode(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

/**
 * Edit by text.
 *
 * Show a transcript, search it, and turn matches into timeline edits: build a
 * cut with handles around each mention, or cut the mentions out. Both actions go
 * through the same tool registry the AI Director and MCP clients use.
 */
export const TranscriptPanel: React.FC<TranscriptPanelProps> = ({ selectedAssetId }) => {
  const { mediaBin, timeline, playheadPosition, setPlayheadPosition } = useProjectStore();

  const candidates = useMemo(
    () => mediaBin.filter((asset) => asset.type === "video" || asset.type === "audio"),
    [mediaBin],
  );

  const [assetId, setAssetId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [before, setBefore] = useState(0);
  const [after, setAfter] = useState(0);
  const [replaceTrack, setReplaceTrack] = useState(true);
  const [busy, setBusy] = useState<"transcribe" | "build" | "remove" | "captions" | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const asset =
    candidates.find((candidate) => candidate.id === assetId) ??
    candidates.find((candidate) => candidate.id === selectedAssetId) ??
    candidates.find((candidate) => (candidate.transcript?.length ?? 0) > 0) ??
    candidates[0];

  useEffect(() => {
    if (asset && asset.id !== assetId) setAssetId(asset.id);
  }, [asset, assetId]);

  const transcript = asset?.transcript ?? EMPTY_SEGMENTS;

  const matches = useMemo<TranscriptMatch[]>(() => {
    const trimmed = query.trim();
    if (!trimmed || transcript.length === 0) return [];
    return findTranscriptMatches(transcript, trimmed, { fuzzy: true, minScore: 0.8 });
  }, [query, transcript]);

  const windows = useMemo(
    () =>
      matches.length > 0
        ? buildSourceWindows(matches, before, after, asset?.duration || undefined)
        : [],
    [matches, before, after, asset?.duration],
  );

  const matchingSegments = useMemo(() => {
    const set = new Set<number>();
    for (const match of matches) {
      transcript.forEach((segment, index) => {
        if (segment.start < match.end && segment.end > match.start) set.add(index);
      });
    }
    return set;
  }, [matches, transcript]);

  /** Jump the playhead to the timeline position that shows this source time. */
  const seekToSource = useCallback(
    (sourceTime: number) => {
      if (!asset) return;
      const clip = timeline.tracks
        .flatMap((track) => track.clips)
        .filter((candidate) => candidate.assetId === asset.id)
        .sort((left, right) => left.startTime - right.startTime)[0];

      if (!clip) {
        setPlayheadPosition(Math.max(0, sourceTime));
        return;
      }
      const speed = clip.speed ?? 1;
      setPlayheadPosition(Math.max(0, clip.startTime + (sourceTime - clip.offset) / speed));
    },
    [asset, timeline, setPlayheadPosition],
  );

  const handleTranscribe = async () => {
    if (!asset) return;
    setBusy("transcribe");
    setError(null);
    setStatus(`Transcribing “${asset.name}”…`);
    try {
      const outcome = await executeTool("generate_captions", {
        asset_id: asset.id,
        add_to_project: false,
      });
      if (!outcome.ok) throw new Error(outcome.error);
      const result = outcome.result as Record<string, unknown>;
      setStatus(`Transcript ready (${result.segment_count ?? 0} segments).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus(null);
    } finally {
      setBusy(null);
    }
  };

  const handleBuildCut = async () => {
    if (!asset || !query.trim()) return;
    setBusy("build");
    setError(null);
    try {
      const outcome = await executeTool("build_cut_from_transcript", {
        asset_id: asset.id,
        query: query.trim(),
        before,
        after,
        replace_track: replaceTrack,
        start_time: playheadPosition,
      });
      if (!outcome.ok) throw new Error(outcome.error);
      const result = outcome.result as Record<string, unknown>;
      setStatus(
        `Added ${result.clips_added} clip(s) from ${result.match_count} mention(s) on ${String(
          result.track_id,
        ).toUpperCase()}.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus(null);
    } finally {
      setBusy(null);
    }
  };

  const handleRenderCaptions = async () => {
    if (!asset || transcript.length === 0) return;
    setBusy("captions");
    setError(null);
    setStatus(`Rendering ${transcript.length} caption line(s) with HyperFrames…`);
    try {
      const outcome = await executeTool("render_captions", {
        cues: transcript.map((segment) => ({
          start: segment.start,
          end: segment.end,
          text: segment.text,
        })),
        duration: Math.ceil(asset.duration || transcript[transcript.length - 1].end),
      });
      if (!outcome.ok) throw new Error(outcome.error);
      const result = outcome.result as Record<string, unknown>;
      setStatus(
        `Added styled captions (${result.cue_count} lines, ${String(result.blend_mode)} blend) to the overlay track.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus(null);
    } finally {
      setBusy(null);
    }
  };

  const handleRemove = async () => {
    if (!asset || !query.trim()) return;
    setBusy("remove");
    setError(null);
    try {
      const outcome = await executeTool("remove_transcript_segments", {
        asset_id: asset.id,
        query: query.trim(),
        before,
        after,
        ripple: true,
      });
      if (!outcome.ok) throw new Error(outcome.error);
      const result = outcome.result as Record<string, unknown>;
      setStatus(
        `Removed ${result.ranges_removed} spoken segment(s); ${result.splits} split(s) made.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus(null);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      data-testid="transcript-panel"
      className="flex flex-col h-full bg-[#121212] text-white overflow-hidden"
    >
      <div className="p-3 border-b border-[#222] space-y-2">
        <div className="flex items-center gap-2">
          <Subtitles size={14} className="text-purple-400" />
          <h2 className="text-sm font-bold text-[#ddd]">Edit by Text</h2>
        </div>

        <select
          data-testid="transcript-asset"
          value={asset?.id ?? ""}
          onChange={(event) => setAssetId(event.target.value)}
          className="w-full bg-black border border-[#2a2a2a] rounded px-2 py-1.5 text-[11px] text-white focus:outline-none focus:border-[#3a7a9a]"
        >
          {candidates.length === 0 && <option value="">Import media first</option>}
          {candidates.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.name}
              {candidate.transcript?.length ? " (transcript)" : ""}
            </option>
          ))}
        </select>

        {asset && transcript.length === 0 && (
          <button
            type="button"
            data-testid="transcript-generate"
            onClick={() => void handleTranscribe()}
            disabled={busy !== null}
            className="w-full flex items-center justify-center gap-1.5 bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#333] rounded py-1.5 text-[11px] text-[#ccc] disabled:opacity-50 transition"
          >
            {busy === "transcribe" ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Wand2 size={12} />
            )}
            {busy === "transcribe" ? "Transcribing…" : "Generate transcript (Whisper)"}
          </button>
        )}
      </div>

      {transcript.length > 0 && (
        <div className="p-3 border-b border-[#222] space-y-2">
          <div className="relative">
            <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-[#666]" />
            <input
              data-testid="transcript-query"
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder='Phrase, e.g. "It’s bad"'
              className="w-full bg-black border border-[#2a2a2a] rounded pl-7 pr-2 py-1.5 text-[11px] text-white placeholder:text-[#555] focus:outline-none focus:border-[#3a7a9a]"
            />
          </div>

          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1 text-[10px] text-[#777]">
              Before
              <input
                type="number"
                min={0}
                step={0.5}
                value={before}
                onChange={(event) => setBefore(Math.max(0, Number(event.target.value) || 0))}
                className="w-12 bg-black border border-[#2a2a2a] rounded px-1 py-0.5 text-[10px] text-white focus:outline-none focus:border-[#3a7a9a]"
              />
              s
            </label>
            <label className="flex items-center gap-1 text-[10px] text-[#777]">
              After
              <input
                type="number"
                min={0}
                step={0.5}
                value={after}
                onChange={(event) => setAfter(Math.max(0, Number(event.target.value) || 0))}
                className="w-12 bg-black border border-[#2a2a2a] rounded px-1 py-0.5 text-[10px] text-white focus:outline-none focus:border-[#3a7a9a]"
              />
              s
            </label>
            <span className="text-[10px] text-[#888] ml-auto" data-testid="transcript-match-count">
              {query.trim()
                ? `${matches.length} mention${matches.length === 1 ? "" : "s"} · ${windows.length} clip${windows.length === 1 ? "" : "s"}`
                : "Search the transcript"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="transcript-build-cut"
              onClick={() => void handleBuildCut()}
              disabled={busy !== null || matches.length === 0}
              className="flex-1 flex items-center justify-center gap-1 bg-[#00c853] hover:bg-[#00e060] disabled:bg-[#232323] disabled:text-[#666] text-black text-[10px] font-bold py-1.5 rounded transition"
            >
              {busy === "build" ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
              Build cut
            </button>
            <button
              type="button"
              data-testid="transcript-remove"
              onClick={() => void handleRemove()}
              disabled={busy !== null || matches.length === 0}
              className="flex-1 flex items-center justify-center gap-1 bg-[#1f1f1f] hover:bg-[#2f2f2f] border border-[#3a3a3a] disabled:opacity-40 text-[#ddd] text-[10px] font-bold py-1.5 rounded transition"
            >
              {busy === "remove" ? <Loader2 size={11} className="animate-spin" /> : <Scissors size={11} />}
              Remove
            </button>
          </div>

          <label className="flex items-center gap-1.5 text-[10px] text-[#777] cursor-pointer">
            <input
              type="checkbox"
              checked={replaceTrack}
              onChange={(event) => setReplaceTrack(event.target.checked)}
              className="accent-[#1a7a4a]"
            />
            Replace the target track when building a cut
          </label>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2 space-y-0.5 min-h-0">
        {transcript.length === 0 ? (
          <p className="text-[11px] text-[#666] leading-relaxed p-2">
            {asset
              ? "No transcript yet. Generate one with Whisper, then search for a phrase to cut around it — for example “It’s bad” with 10 seconds before and after."
              : "Import a video to get started."}
          </p>
        ) : (
          transcript.map((segment, index) => (
            <button
              key={`${segment.start}-${index}`}
              type="button"
              onClick={() => seekToSource(segment.start)}
              title="Jump the playhead here"
              className={`w-full flex gap-2 text-left px-2 py-1 rounded transition ${
                matchingSegments.has(index)
                  ? "bg-[#1f3a2a] hover:bg-[#264a34]"
                  : "hover:bg-[#1c1c1c]"
              }`}
            >
              <span className="text-[9px] font-mono text-[#666] flex-shrink-0 pt-0.5">
                {formatTimecode(segment.start)}
              </span>
              <span className="text-[10px] leading-snug text-[#bbb]">{segment.text}</span>
            </button>
          ))
        )}
      </div>

      <div className="p-3 border-t border-[#222] space-y-1">
        <p className="text-[9px] text-[#666]">
          Matches tolerate punctuation, case, and “it’s / it is” variants.
        </p>
        <button
          type="button"
          data-testid="transcript-render-captions"
          onClick={() => void handleRenderCaptions()}
          disabled={busy !== null || transcript.length === 0}
          className="w-full flex items-center justify-center gap-1.5 bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#3a3a3a] disabled:opacity-40 text-[#ddd] text-[10px] font-bold py-1.5 rounded transition"
        >
          {busy === "captions" ? <Loader2 size={11} className="animate-spin" /> : <Subtitles size={11} />}
          {busy === "captions" ? "Rendering captions…" : "Render styled captions"}
        </button>

        {error && (
          <p role="alert" data-testid="transcript-error" className="text-[10px] text-red-400">
            {error}
          </p>
        )}
        {status && !error && (
          <p data-testid="transcript-status" className="text-[10px] text-emerald-400">
            {status}
          </p>
        )}
      </div>
    </div>
  );
};
