import type React from "react";
import { useMemo, useState } from "react";
import { AlertTriangle, Check, Maximize2, Play, X } from "lucide-react";
import { executeTool } from "../services/toolRegistry";
import { useProjectStore, type ProjectStore } from "../store/projectStore";
import type { ProjectState } from "../types/project";
import type {
  ChatArtifact as ChatArtifactModel,
  ImageArtifact,
  ReviewArtifact,
  ReviewFinding,
  SvgArtifact,
  TableArtifact,
  TimelineMapArtifact,
  TimelineMapBlock,
  VideoArtifact,
} from "../types/chat";
import { timelineSignature } from "../lib/preview";
import { fileSrc } from "../utils/fileSrc";

const selectProjectState = (store: ProjectStore): ProjectState => ({
  id: store.id,
  name: store.name,
  resolution: store.resolution,
  timeline: store.timeline,
  mediaBin: store.mediaBin,
  referenceBank: store.referenceBank,
  captions: store.captions,
  transitions: store.transitions,
  masterVolume: store.masterVolume,
});

/** Colours per track kind so a plan reads at a glance. */
const BLOCK_COLORS: Record<string, string> = {
  video: "#3b82f6",
  overlay: "#a855f7",
  audio: "#22c55e",
  caption: "#f59e0b",
};

const formatClock = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
};

/**
 * Strip the obvious script vectors from model-authored SVG.
 *
 * Artifacts are app-authored, but a Director-triggered tool could echo text
 * through this path, so the markup is treated as untrusted before it is
 * injected into the DOM.
 */
function sanitizeSvg(markup: string): string {
  return markup
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son\w+\s*=\s*"[^"]*"/gi, "")
    .replace(/\son\w+\s*=\s*'[^']*'/gi, "")
    .replace(/\son\w+\s*=\s*[^\s>]+/gi, "")
    .replace(/javascript:/gi, "");
}

const ArtifactImage: React.FC<{ artifact: ImageArtifact }> = ({ artifact }) => {
  const [zoomed, setZoomed] = useState(false);
  const src = fileSrc(artifact.path);
  return (
    <figure className="space-y-1">
      <button
        type="button"
        onClick={() => setZoomed(true)}
        className="relative block w-full overflow-hidden rounded-lg border border-[#2a2a2a] bg-black group"
        title="Open full size"
      >
        {src ? (
          <img
            src={src}
            alt={artifact.caption ?? "Captured frame"}
            className="w-full max-h-64 object-contain"
            loading="lazy"
          />
        ) : (
          <span className="block p-4 text-[10px] text-[#666]">Image unavailable</span>
        )}
        <Maximize2
          size={12}
          className="absolute top-1.5 right-1.5 text-white/70 opacity-0 group-hover:opacity-100 transition"
        />
      </button>
      {artifact.caption && (
        <figcaption className="text-[10px] text-[#888]">{artifact.caption}</figcaption>
      )}
      {zoomed && src && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-6"
          role="dialog"
          onClick={() => setZoomed(false)}
        >
          <img
            src={src}
            alt={artifact.caption ?? "Captured frame"}
            className="max-w-full max-h-full object-contain"
          />
          <button
            type="button"
            onClick={() => setZoomed(false)}
            className="absolute top-4 right-4 text-white/80 hover:text-white"
            title="Close"
          >
            <X size={18} />
          </button>
        </div>
      )}
    </figure>
  );
};

const ArtifactVideo: React.FC<{ artifact: VideoArtifact }> = ({ artifact }) => {
  const projectState = useProjectStore(selectProjectState);
  const stale = useMemo(() => {
    if (!artifact.signature) return false;
    return timelineSignature(projectState) !== artifact.signature;
  }, [artifact.signature, projectState]);

  const src = fileSrc(artifact.path);
  return (
    <figure className="space-y-1">
      <div className="relative rounded-lg overflow-hidden border border-[#2a2a2a] bg-black">
        {src ? (
          <video
            src={src}
            controls
            preload="metadata"
            className="w-full max-h-64 bg-black"
          />
        ) : (
          <span className="block p-4 text-[10px] text-[#666]">Video unavailable</span>
        )}
        <span className="absolute top-1.5 left-1.5 flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-medium text-white/80 pointer-events-none">
          <Play size={9} />
          Draft
          {artifact.durationSec !== undefined && (
            <span className="text-white/50">· {formatClock(artifact.durationSec)}</span>
          )}
        </span>
        {stale && (
          <span
            className="absolute top-1.5 right-1.5 flex items-center gap-1 rounded bg-[#3a2a00]/90 px-1.5 py-0.5 text-[9px] font-medium text-[#ffaa33] pointer-events-none"
            title="The timeline changed after this draft was rendered"
          >
            <AlertTriangle size={9} />
            Stale
          </span>
        )}
      </div>
      {artifact.caption && (
        <figcaption className="text-[10px] text-[#888]">{artifact.caption}</figcaption>
      )}
    </figure>
  );
};

const ArtifactTable: React.FC<{ artifact: TableArtifact }> = ({ artifact }) => (
  <figure className="space-y-1 overflow-x-auto">
    <table className="min-w-full text-[10px] border-collapse">
      <thead>
        <tr>
          {artifact.columns.map((column) => (
            <th
              key={column}
              className="text-left font-semibold text-[#bbb] border-b border-[#2a2a2a] px-2 py-1 whitespace-nowrap"
            >
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {artifact.rows.map((row, rowIndex) => (
          <tr key={rowIndex} className="odd:bg-[#161616]">
            {row.map((cell, cellIndex) => (
              <td
                key={cellIndex}
                className="text-[#999] px-2 py-1 align-top whitespace-nowrap"
              >
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
    {artifact.caption && (
      <figcaption className="text-[10px] text-[#888]">{artifact.caption}</figcaption>
    )}
  </figure>
);

const ArtifactSvg: React.FC<{ artifact: SvgArtifact }> = ({ artifact }) => (
  <figure className="space-y-1">
    <div
      className="rounded-lg border border-[#2a2a2a] bg-[#0d0d0d] p-2 overflow-x-auto [&>svg]:max-w-full [&>svg]:h-auto"
      // SAFETY: sanitized above; the markup is app-authored, not user input.
      dangerouslySetInnerHTML={{ __html: sanitizeSvg(artifact.markup) }}
    />
    {artifact.caption && (
      <figcaption className="text-[10px] text-[#888]">{artifact.caption}</figcaption>
    )}
  </figure>
);

/** `t,v` pairs flipped into SVG space (0..1 → top-down). */
function toPolyline(points: Array<{ t: number; v: number }>): string {
  return points.map((point) => `${point.t},${1 - point.v}`).join(" ");
}

/**
 * Compact band chart of a timeline: one row per track, click to seek.
 *
 * Rendered as plain divs rather than SVG so blocks stay selectable and the
 * layout reflows with the panel width.
 */
const ArtifactTimelineMap: React.FC<{ artifact: TimelineMapArtifact }> = ({
  artifact,
}) => {
  const setPlayheadPosition = useProjectStore((store) => store.setPlayheadPosition);
  const [hovered, setHovered] = useState<TimelineMapBlock | null>(null);

  const rows = useMemo(() => {
    const byTrack = new Map<string, TimelineMapBlock[]>();
    for (const block of artifact.blocks) {
      const list = byTrack.get(block.track) ?? [];
      list.push(block);
      byTrack.set(block.track, list);
    }
    return Array.from(byTrack.entries());
  }, [artifact.blocks]);

  return (
    <figure className="space-y-1" data-testid="chat-timeline-map">
      <div className="rounded-lg border border-[#2a2a2a] bg-[#0d0d0d] p-2 space-y-1">
        {rows.map(([track, blocks]) => (
          <div key={track} className="flex items-center gap-1.5">
            <span className="w-10 shrink-0 text-[9px] font-mono text-[#666] uppercase">
              {track}
            </span>
            <div className="relative h-5 flex-1 rounded bg-[#161616] overflow-hidden">
              {blocks.map((block) => {
                const left = (block.start / artifact.durationSec) * 100;
                const width = Math.max(
                  0.6,
                  (block.duration / artifact.durationSec) * 100,
                );
                return (
                  <button
                    key={`${block.track}-${block.id}-${block.start}`}
                    type="button"
                    onClick={() => setPlayheadPosition(block.start)}
                    onMouseEnter={() => setHovered(block)}
                    onMouseLeave={() => setHovered(null)}
                    title={`${block.label} · ${formatClock(block.start)} (+${block.duration.toFixed(1)}s)`}
                    className="absolute top-0 h-full rounded-sm text-[8px] text-white/90 overflow-hidden text-left px-0.5 hover:brightness-125 focus:outline-none focus:ring-1 focus:ring-white/60"
                    style={{
                      left: `${left}%`,
                      width: `${width}%`,
                      backgroundColor:
                        BLOCK_COLORS[block.kind] ?? BLOCK_COLORS.video,
                      opacity: 0.85,
                    }}
                  >
                    <span className="truncate block">{block.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {(artifact.intensity ?? artifact.plannedIntensity) && (
          <div className="flex items-center gap-1.5 pl-11">
            <div className="relative h-6 flex-1 rounded bg-[#161616] overflow-hidden">
              <svg
                viewBox={`0 0 ${artifact.durationSec} 1`}
                preserveAspectRatio="none"
                className="absolute inset-0 h-full w-full"
                aria-label="Intensity over time"
              >
                {artifact.plannedIntensity && (
                  <polyline
                    points={toPolyline(artifact.plannedIntensity)}
                    fill="none"
                    stroke="#a855f7"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {artifact.intensity && (
                  <polyline
                    points={toPolyline(artifact.intensity)}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth={1.5}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </svg>
            </div>
          </div>
        )}
        <div className="flex justify-between text-[9px] font-mono text-[#555] pl-11">
          <span>0:00</span>
          <span>{formatClock(artifact.durationSec)}</span>
        </div>
      </div>
      <figcaption className="text-[10px] text-[#888]">
        {hovered
          ? `${hovered.label} — ${formatClock(hovered.start)}, ${hovered.duration.toFixed(1)}s`
          : (artifact.caption ?? "Click a block to jump the playhead")}
      </figcaption>
    </figure>
  );
};

/** Render one artifact; unknown kinds are ignored by the parser already. */
export const ChatArtifact: React.FC<{ artifact: ChatArtifactModel }> = ({ artifact }) => {
  switch (artifact.kind) {
    case "image":
      return <ArtifactImage artifact={artifact} />;
    case "video":
      return <ArtifactVideo artifact={artifact} />;
    case "table":
      return <ArtifactTable artifact={artifact} />;
    case "svg":
      return <ArtifactSvg artifact={artifact} />;
    case "timeline-map":
      return <ArtifactTimelineMap artifact={artifact} />;
    case "review":
      return <ArtifactReview artifact={artifact} />;
    default:
      return null;
  }
};

/** Colour per severity so a review reads at a glance. */
const SEVERITY_DOT: Record<string, string> = {
  high: "bg-red-500",
  medium: "bg-amber-500",
  low: "bg-sky-500",
};

/**
 * A self-review of the cut.
 *
 * Each finding carries executable tool calls, so "Apply" is a plain registry
 * call — no extra model turn — and the result is undoable like any other edit.
 */
const ArtifactReview: React.FC<{ artifact: ReviewArtifact }> = ({ artifact }) => {
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [applied, setApplied] = useState<Set<string>>(() => new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visible = artifact.findings.filter((finding) => !dismissed.has(finding.id));
  const applicable = visible.filter(
    (finding) => finding.suggestedToolCalls.length > 0 && !applied.has(finding.id),
  );

  const applyFinding = async (finding: ReviewFinding) => {
    setBusyId(finding.id);
    setError(null);
    try {
      for (const step of finding.suggestedToolCalls) {
        const outcome = await executeTool(step.tool, step.args, { actor: "director" });
        if (!outcome.ok) throw new Error(`${step.tool}: ${outcome.error}`);
      }
      setApplied((prev) => new Set(prev).add(finding.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyId(null);
    }
  };

  const applyAll = async () => {
    for (const finding of applicable) {
      // Sequential: later findings can depend on earlier fixes.
      // eslint-disable-next-line no-await-in-loop
      await applyFinding(finding);
    }
  };

  return (
    <figure className="space-y-1" data-testid="chat-review">
      <div className="rounded-lg border border-[#2a2a2a] bg-[#111] p-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[10px] font-semibold text-[#ccc]">
            <span className="rounded bg-[#1f1f1f] px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-[#999]">
              Review
            </span>
            {artifact.score !== undefined && (
              <span
                className={`text-[10px] font-bold ${
                  artifact.score >= 75
                    ? "text-emerald-400"
                    : artifact.score >= 50
                      ? "text-amber-400"
                      : "text-red-400"
                }`}
              >
                {Math.round(artifact.score)}/100
              </span>
            )}
            <span className="text-[10px] font-normal text-[#777]">
              {visible.length} finding{visible.length === 1 ? "" : "s"}
            </span>
          </span>
          {applicable.length > 0 && (
            <button
              type="button"
              data-testid="review-apply-all"
              onClick={() => void applyAll()}
              disabled={busyId !== null}
              className="rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 px-2 py-0.5 text-[10px] font-semibold text-black"
            >
              Apply all
            </button>
          )}
        </div>

        {artifact.summary && (
          <p className="text-[10px] leading-snug text-[#999]">{artifact.summary}</p>
        )}

        {visible.length === 0 && (
          <p className="text-[10px] text-emerald-400">Nothing to fix — the cut reads clean.</p>
        )}

        <ul className="space-y-1.5">
          {visible.map((finding) => (
            <li
              key={finding.id}
              data-testid="review-finding"
              className={`rounded border border-[#222] bg-[#161616] p-2 space-y-1 ${
                applied.has(finding.id) ? "opacity-60" : ""
              }`}
            >
              <div className="flex items-start gap-1.5">
                <span
                  className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${
                    SEVERITY_DOT[finding.severity] ?? SEVERITY_DOT.medium
                  }`}
                  title={finding.severity}
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] uppercase tracking-wide text-[#666]">
                      {finding.area}
                    </span>
                    {finding.at && (
                      <span className="font-mono text-[9px] text-[#555]">
                        {formatClock(finding.at.start)}–{formatClock(finding.at.end)}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] leading-snug text-[#bbb]">{finding.evidence}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {finding.suggestedToolCalls.length > 0 &&
                    (applied.has(finding.id) ? (
                      <span className="flex items-center gap-0.5 text-[9px] text-emerald-400">
                        <Check size={9} /> Applied
                      </span>
                    ) : (
                      <button
                        type="button"
                        data-testid="review-apply"
                        onClick={() => void applyFinding(finding)}
                        disabled={busyId !== null}
                        className="rounded border border-[#333] px-1.5 py-0.5 text-[9px] text-[#ddd] hover:bg-[#222] disabled:opacity-40"
                      >
                        {busyId === finding.id ? "…" : "Apply"}
                      </button>
                    ))}
                  <button
                    type="button"
                    data-testid="review-dismiss"
                    onClick={() =>
                      setDismissed((prev) => new Set(prev).add(finding.id))
                    }
                    className="text-[9px] text-[#666] hover:text-[#999]"
                    title="Dismiss this finding"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>

        {error && <p className="text-[10px] text-red-400">{error}</p>}
      </div>
    </figure>
  );
};
