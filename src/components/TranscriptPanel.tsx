import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Subtitles, Loader2, Scissors, Search, Sparkles, Trash2, Wand2, GripVertical, Copy, RotateCcw, Check, FileText } from "lucide-react";
import { useProjectStore } from "../store/projectStore";
import { executeTool } from "../services/toolRegistry";
import { captionFiles } from "../services/captionFiles";
import {
  buildSourceWindows,
  findTranscriptMatches,
  type TranscriptMatch,
} from "../lib/transcriptSearch";
import { clipTimelineTimeForSource } from "../lib/speedCurve";
import type { TranscriptionSegment } from "../types/project";

const EMPTY_SEGMENTS: TranscriptionSegment[] = [];

interface TranscriptPanelProps {
  selectedAssetId: string | null;
}

function formatTimecode(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

export const TranscriptPanel: React.FC<TranscriptPanelProps> = ({ selectedAssetId }) => {
  const {
    mediaBin,
    timeline,
    playheadPosition,
    setPlayheadPosition,
    captions,
    addCaptions,
    clearCaptions,
  } = useProjectStore();

  const candidates = useMemo(
    () => mediaBin.filter((asset) => asset.type === "video" || asset.type === "audio"),
    [mediaBin],
  );

  const [assetId, setAssetId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [before, setBefore] = useState(0);
  const [after, setAfter] = useState(0);
  const [replaceTrack, setReplaceTrack] = useState(true);
  const [busy, setBusy] = useState<
    "transcribe" | "build" | "remove" | "captions" | "import" | "dub" | "reorder" | "apply" | null
  >(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const asset =
    candidates.find((candidate) => candidate.id === assetId) ??
    candidates.find((candidate) => candidate.id === selectedAssetId) ??
    candidates.find((candidate) => (candidate.transcript?.length ?? 0) > 0) ??
    candidates[0];

  useEffect(() => {
    if (asset && asset.id !== assetId) setAssetId(asset.id);
  }, [asset, assetId]);

  const transcript = asset?.transcript ?? EMPTY_SEGMENTS;

  const [sequenceOrder, setSequenceOrder] = useState<number[] | null>(null);

  const [view, setView] = useState<"search" | "document">("search");
  const [draft, setDraft] = useState<number[] | null>(null);

  // A different asset (or a re-transcribe) starts from source order again.
  useEffect(() => {
    setSequenceOrder(null);
    setDraft(null);
  }, [asset?.id, transcript.length]);

  const effectiveOrder =
    view === "document" ? (draft ?? sequenceOrder) : sequenceOrder;

  const orderedSegments = useMemo(() => {
    const source = transcript.map((segment, index) => ({ segment, index }));
    if (!effectiveOrder) return source;
    return effectiveOrder.flatMap((index) =>
      source[index] ? [source[index]] : [],
    );
  }, [transcript, effectiveOrder]);

  const draftSummary = useMemo(() => {
    if (!draft) return null;
    const unique = new Set(draft);
    const cut = transcript.length - unique.size;
    const duplicated = draft.length - unique.size;
    const reordered = draft.some((index, position) => index !== position);
    const duration = draft.reduce(
      (total, index) => total + Math.max(0, transcript[index].end - transcript[index].start),
      0,
    );
    const changes: string[] = [];
    if (cut > 0) changes.push(`${cut} cut`);
    if (duplicated > 0) changes.push(`${duplicated} duplicated`);
    if (reordered && cut === 0 && duplicated === 0) changes.push("reordered");
    if (changes.length === 0) return null;
    return {
      text: changes.join(" · "),
      duration,
      cut,
      duplicated,
      changed: cut > 0 || duplicated > 0 || reordered,
    };
  }, [draft, transcript]);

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
      // The clip may be ramped or speed-curved, so map source time through the
      // curve instead of dividing by a constant rate.
      setPlayheadPosition(
        Math.max(
          0,
          clip.startTime +
            clipTimelineTimeForSource(clip, sourceTime - clip.offset),
        ),
      );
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

  const handleExportCaptions = async (format: "srt" | "vtt") => {
    setError(null);
    try {
      const path = await captionFiles.exportToFile(captions, format);
      if (path) {
        setStatus(`Exported ${captions.length} cue(s) to ${path}.`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus(null);
    }
  };

  const handleImportCaptions = async () => {
    setBusy("import");
    setError(null);
    try {
      const imported = await captionFiles.importFromFile();
      if (!imported) return;
      if (imported.cues.length === 0) {
        throw new Error(`No cues found in ${imported.path}.`);
      }
      if (
        captions.length > 0 &&
        !window.confirm("Replace the current caption track with the imported file?")
      ) {
        return;
      }
      clearCaptions();
      addCaptions(
        imported.cues.map((cue) => ({
          start: cue.start,
          end: cue.end,
          text: cue.text,
        })),
      );
      setStatus(
        `Imported ${imported.cues.length} ${imported.format.toUpperCase()} cue(s).`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus(null);
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteSegment = async (segment: TranscriptionSegment) => {
    if (!asset) return;
    setBusy("remove");
    setError(null);
    try {
      const outcome = await executeTool("delete_transcript_range", {
        asset_id: asset.id,
        start: segment.start,
        end: segment.end,
        ripple: true,
      });
      if (!outcome.ok) throw new Error(outcome.error);
      const result = outcome.result as Record<string, unknown>;
      setStatus(
        `Deleted ${result.ranges_removed} range(s); ${result.splits} split(s) made.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus(null);
    } finally {
      setBusy(null);
    }
  };

  const handleReorder = async (from: number, to: number) => {
    if (!asset || from === to) return;
    if (from < 0 || to < 0 || from >= transcript.length || to >= transcript.length) return;

    // Work in display positions so a second drag composes with the first.
    const current = sequenceOrder ?? transcript.map((_, index) => index);
    const next = [...current];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setSequenceOrder(next);

    setBusy("reorder");
    setError(null);
    setStatus("Reordering the sequence…");
    try {
      const outcome = await executeTool("reorder_transcript_segments", {
        asset_id: asset.id,
        order: next,
      });
      if (!outcome.ok) throw new Error(outcome.error);
      const result = outcome.result as Record<string, unknown>;
      setStatus(
        `Reordered ${result.segments} sentence(s) on ${String(result.track_id).toUpperCase()}. ` +
          "Clips were rebuilt from the transcript.",
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus(null);
    } finally {
      setBusy(null);
    }
  };

  const handleDraftDrag = (from: number, to: number) => {
    if (from === to) return;
    const current = draft ?? transcript.map((_, index) => index);
    if (from < 0 || to < 0 || from >= current.length || to >= current.length) return;
    const next = [...current];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setDraft(next);
  };

  const handleDraftDelete = (position: number) => {
    const current = draft ?? transcript.map((_, index) => index);
    if (position < 0 || position >= current.length) return;
    setDraft(current.filter((_, index) => index !== position));
  };

  const handleDraftDuplicate = (position: number) => {
    const current = draft ?? transcript.map((_, index) => index);
    if (position < 0 || position >= current.length) return;
    const next = [...current];
    next.splice(position + 1, 0, current[position]);
    setDraft(next);
  };

  const handleApplyDraft = async () => {
    if (!asset || !draft || !draftSummary?.changed) return;
    setBusy("apply");
    setError(null);
    try {
      const outcome = await executeTool("apply_transcript_edit", {
        asset_id: asset.id,
        order: draft,
      });
      if (!outcome.ok) throw new Error(outcome.error);
      const result = outcome.result as Record<string, unknown>;
      setStatus(
        `Applied the text edit: ${result.segments} sentence(s) on ${String(
          result.track_id,
        ).toUpperCase()} (${result.dropped} cut, ${result.duplicated} duplicated).`,
      );
      // Keep showing the sequence that was just committed.
      setSequenceOrder(draft);
      setDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus(null);
    } finally {
      setBusy(null);
    }
  };

  const handleDub = async () => {
    if (!asset) return;
    const language = window.prompt(
      "Dub this video into which language?",
      "Spanish",
    );
    if (!language) return;
    setBusy("dub");
    setError(null);
    try {
      const outcome = await executeTool("dub_transcript", {
        asset_id: asset.id,
        target_language: language,
      });
      if (!outcome.ok) throw new Error(outcome.error);
      const result = outcome.result as Record<string, unknown>;
      setStatus(
        `Dubbed ${result.segments} line(s) into ${result.target_language}.`,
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
          <div className="flex gap-1 p-0.5 bg-black rounded border border-[#2a2a2a]" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={view === "search"}
              data-testid="transcript-mode-search"
              onClick={() => setView("search")}
              className={`flex-1 flex items-center justify-center gap-1 rounded py-1 text-[10px] font-medium transition ${
                view === "search"
                  ? "bg-[#2a2a2a] text-white"
                  : "text-[#777] hover:text-[#bbb]"
              }`}
            >
              <Search size={10} /> Search
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "document"}
              data-testid="transcript-mode-document"
              onClick={() => setView("document")}
              className={`flex-1 flex items-center justify-center gap-1 rounded py-1 text-[10px] font-medium transition ${
                view === "document"
                  ? "bg-[#2a2a2a] text-white"
                  : "text-[#777] hover:text-[#bbb]"
              }`}
            >
              <FileText size={10} /> Document
            </button>
          </div>

          {view === "search" && (
            <>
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
            </>
          )}

          {view === "document" && (
            <p className="text-[10px] text-[#777] leading-relaxed">
              Drag a line to move it, the trash to cut it, the copy icon to repeat
              it. Nothing touches the timeline until you apply.
            </p>
          )}
        </div>
      )}

      {view === "document" && transcript.length > 0 && (
        <div
          data-testid="transcript-draft-bar"
          className="px-3 py-2 border-b border-[#222] flex items-center justify-between gap-2 bg-[#161616]"
        >
          <span
            data-testid="transcript-draft-status"
            className={`text-[10px] ${draftSummary?.changed ? "text-emerald-400" : "text-[#777]"}`}
          >
            {draftSummary?.changed
              ? `${draftSummary.text} · ${formatTimecode(draftSummary.duration)}`
              : "No pending changes"}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid="transcript-draft-reset"
              onClick={() => setDraft(null)}
              disabled={busy !== null || !draft}
              className="flex items-center gap-1 rounded border border-[#333] px-2 py-1 text-[10px] text-[#bbb] hover:bg-[#222] disabled:opacity-40 transition"
              title="Discard the pending edits"
            >
              <RotateCcw size={10} /> Discard
            </button>
            <button
              type="button"
              data-testid="transcript-draft-apply"
              onClick={() => void handleApplyDraft()}
              disabled={busy !== null || !draftSummary?.changed}
              className="flex items-center gap-1 rounded bg-[#00c853] hover:bg-[#00e060] disabled:bg-[#232323] disabled:text-[#666] px-2 py-1 text-[10px] font-bold text-black transition"
            >
              {busy === "apply" ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />}
              Apply
            </button>
          </div>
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
          orderedSegments.map(({ segment, index }, position) => (
            <div
              key={`${position}-${index}-${segment.start}`}
              data-testid="transcript-segment"
              data-index={index}
              data-position={position}
              draggable={busy === null && transcript.length > 1}
              onDragStart={(event) => {
                setDragIndex(position);
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", String(position));
              }}
              onDragOver={(event) => {
                if (dragIndex === null) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (dropIndex !== position) setDropIndex(position);
              }}
              onDrop={(event) => {
                event.preventDefault();
                const from = dragIndex ?? Number(event.dataTransfer.getData("text/plain"));
                setDragIndex(null);
                setDropIndex(null);
                if (!Number.isInteger(from) || from === position) return;
                if (view === "document") handleDraftDrag(from, position);
                else void handleReorder(from, position);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setDropIndex(null);
              }}
              className={`group w-full flex items-center gap-1 px-2 py-1 rounded transition ${
                dropIndex === position && dragIndex !== position
                  ? "ring-1 ring-[#38bdf8]"
                  : ""
              } ${matchingSegments.has(index) ? "bg-[#1f3a2a]" : "hover:bg-[#1c1c1c]"} ${
                dragIndex === position ? "opacity-40" : ""
              }`}
            >
              <span
                title="Drag to reorder this sentence"
                className="flex-shrink-0 text-[#3a3a3a] group-hover:text-[#666] cursor-grab active:cursor-grabbing"
              >
                <GripVertical size={11} />
              </span>
              <button
                type="button"
                onClick={() => seekToSource(segment.start)}
                title="Jump the playhead here"
                className="flex-1 flex gap-2 text-left min-w-0"
              >
                <span className="text-[9px] font-mono text-[#666] flex-shrink-0 pt-0.5">
                  {formatTimecode(segment.start)}
                </span>
                <span className="text-[10px] leading-snug text-[#bbb]">
                  {segment.text}
                </span>
              </button>
              <button
                type="button"
                title="Delete this sentence from the timeline"
                data-testid="transcript-delete-segment"
                onClick={() =>
                  view === "document"
                    ? handleDraftDelete(position)
                    : void handleDeleteSegment(segment)
                }
                className={`flex-shrink-0 text-[#555] hover:text-red-400 transition ${
                  view === "document" ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                }`}
              >
                <Trash2 size={11} />
              </button>
              {view === "document" && (
                <button
                  type="button"
                  title="Repeat this sentence"
                  data-testid="transcript-duplicate-segment"
                  onClick={() => handleDraftDuplicate(position)}
                  className="flex-shrink-0 text-[#555] hover:text-[#38bdf8] transition"
                >
                  <Copy size={11} />
                </button>
              )}
            </div>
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

        <button
          type="button"
          onClick={() => void handleDub()}
          disabled={busy !== null || transcript.length === 0}
          className="w-full flex items-center justify-center gap-1.5 bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#3a3a3a] disabled:opacity-40 text-[#ddd] text-[10px] font-bold py-1.5 rounded transition"
        >
          {busy === "dub" ? "Dubbing…" : "Dub into another language"}
        </button>

        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => void handleImportCaptions()}
            disabled={busy !== null}
            className="flex-1 bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#3a3a3a] disabled:opacity-40 text-[#ddd] text-[10px] font-bold py-1.5 rounded transition"
          >
            {busy === "import" ? "Importing…" : "Import SRT/VTT"}
          </button>
          <button
            type="button"
            onClick={() => void handleExportCaptions("srt")}
            disabled={busy !== null || captions.length === 0}
            className="flex-1 bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#3a3a3a] disabled:opacity-40 text-[#ddd] text-[10px] font-bold py-1.5 rounded transition"
          >
            Export SRT
          </button>
          <button
            type="button"
            onClick={() => void handleExportCaptions("vtt")}
            disabled={busy !== null || captions.length === 0}
            className="flex-1 bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-[#3a3a3a] disabled:opacity-40 text-[#ddd] text-[10px] font-bold py-1.5 rounded transition"
          >
            Export VTT
          </button>
        </div>
        <p className="text-[9px] text-[#666]">
          {captions.length} caption cue{captions.length === 1 ? "" : "s"} in the project.
        </p>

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
