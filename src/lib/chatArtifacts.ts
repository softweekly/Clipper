import type {
  ChatArtifact,
  ImageArtifact,
  ReviewArtifact,
  ReviewFinding,
  ReviewSuggestion,
  SvgArtifact,
  TableArtifact,
  TimelineMapArtifact,
  TimelineMapBlock,
  VideoArtifact,
} from "../types/chat";
import type { PacingPoint } from "../types/pacing";

/**
 * Pull artifacts out of a tool result.
 *
 * Tool results are plain JSON (`{ ok, result }` internally, `result.artifacts`
 * on the wire), so every field is validated here instead of trusted: an
 * external MCP client or an older build may send a partial shape.
 */
export function extractArtifacts(result: unknown): ChatArtifact[] {
  if (result === null || typeof result !== "object") return [];
  const raw = (result as { artifacts?: unknown }).artifacts;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const artifact = parseArtifact(entry);
    return artifact ? [artifact] : [];
  });
}

function parseArtifact(entry: unknown): ChatArtifact | null {
  if (entry === null || typeof entry !== "object") return null;
  const value = entry as Record<string, unknown>;
  switch (value.kind) {
    case "image":
      return parseImage(value);
    case "video":
      return parseVideo(value);
    case "table":
      return parseTable(value);
    case "svg":
      return parseSvg(value);
    case "timeline-map":
      return parseTimelineMap(value);
    case "review":
      return parseReview(value);
    default:
      return null;
  }
}

const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const optionalNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

function parseImage(value: Record<string, unknown>): ImageArtifact | null {
  const path = optionalString(value.path);
  if (!path) return null;
  return {
    kind: "image",
    path,
    caption: optionalString(value.caption),
    width: optionalNumber(value.width),
    height: optionalNumber(value.height),
  };
}

function parseVideo(value: Record<string, unknown>): VideoArtifact | null {
  const path = optionalString(value.path);
  if (!path) return null;
  return {
    kind: "video",
    path,
    caption: optionalString(value.caption),
    durationSec: optionalNumber(value.durationSec),
    startSec: optionalNumber(value.startSec),
    signature: optionalString(value.signature),
  };
}

function parseTable(value: Record<string, unknown>): TableArtifact | null {
  if (!Array.isArray(value.columns) || !Array.isArray(value.rows)) return null;
  const columns = value.columns.filter(
    (column): column is string => typeof column === "string",
  );
  if (columns.length === 0) return null;
  const rows = value.rows.flatMap((row) => {
    if (!Array.isArray(row)) return [];
    return [row.map((cell) => (cell === null || cell === undefined ? "" : String(cell)))];
  });
  return { kind: "table", caption: optionalString(value.caption), columns, rows };
}

function parseSvg(value: Record<string, unknown>): SvgArtifact | null {
  const markup = optionalString(value.markup);
  if (!markup) return null;
  return { kind: "svg", markup, caption: optionalString(value.caption) };
}

function parseTimelineMap(value: Record<string, unknown>): TimelineMapArtifact | null {
  const rawBlocks = value.blocks;
  const durationSec = optionalNumber(value.durationSec);
  if (!Array.isArray(rawBlocks) || durationSec === undefined || durationSec <= 0) {
    return null;
  }
  const blocks = rawBlocks.flatMap((entry): TimelineMapBlock[] => {
    if (entry === null || typeof entry !== "object") return [];
    const block = entry as Record<string, unknown>;
    const id = optionalString(block.id);
    const start = optionalNumber(block.start);
    const duration = optionalNumber(block.duration);
    if (!id || start === undefined || duration === undefined) return [];
    return [
      {
        id,
        track: optionalString(block.track) ?? "v1",
        kind: optionalString(block.kind) ?? "video",
        label: optionalString(block.label) ?? id,
        start,
        duration,
      },
    ];
  });
  if (blocks.length === 0) return null;
  const intensity = parseCurve(value.intensity);
  const plannedIntensity = parseCurve(value.plannedIntensity);
  return {
    kind: "timeline-map",
    blocks,
    durationSec,
    caption: optionalString(value.caption),
    ...(intensity ? { intensity } : {}),
    ...(plannedIntensity ? { plannedIntensity } : {}),
  };
}

/** Parse a `[{t, v}]` intensity curve, ignoring malformed points. */
function parseCurve(value: unknown): PacingPoint[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const points = value.flatMap((entry) => {
    if (entry === null || typeof entry !== "object") return [];
    const point = entry as Record<string, unknown>;
    const t = optionalNumber(point.t);
    const v = optionalNumber(point.v);
    return t === undefined || v === undefined ? [] : [{ t, v: Math.min(1, Math.max(0, v)) }];
  });
  return points.length > 0 ? points : undefined;
}

/** One suggested fix: a tool name plus a JSON object of arguments. */
function parseSuggestion(entry: unknown): ReviewSuggestion | null {
  if (entry === null || typeof entry !== "object") return null;
  const value = entry as Record<string, unknown>;
  const tool = optionalString(value.tool);
  if (!tool) return null;
  const rawArgs = value.args;
  const args =
    rawArgs !== null && typeof rawArgs === "object" && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {};
  return { tool, args, notes: optionalString(value.notes) };
}

function parseFinding(entry: unknown): ReviewFinding | null {
  if (entry === null || typeof entry !== "object") return null;
  const value = entry as Record<string, unknown>;
  const id = optionalString(value.id);
  const evidence = optionalString(value.evidence);
  if (!id || !evidence) return null;

  const start = optionalNumber((value.at as Record<string, unknown> | undefined)?.start);
  const end = optionalNumber((value.at as Record<string, unknown> | undefined)?.end);
  const at =
    start !== undefined && end !== undefined ? { start, end } : undefined;

  const clipIds = Array.isArray(value.clipIds)
    ? value.clipIds.filter((id): id is string => typeof id === "string")
    : [];
  const suggested = Array.isArray(value.suggestedToolCalls)
    ? value.suggestedToolCalls.flatMap((entry) => {
        const suggestion = parseSuggestion(entry);
        return suggestion ? [suggestion] : [];
      })
    : [];

  return {
    id,
    area: optionalString(value.area) ?? "picture",
    severity: optionalString(value.severity) ?? "medium",
    evidence,
    at,
    clipIds,
    suggestedToolCalls: suggested,
  };
}

function parseReview(value: Record<string, unknown>): ReviewArtifact | null {
  if (!Array.isArray(value.findings)) return null;
  const findings = value.findings.flatMap((entry) => {
    const finding = parseFinding(entry);
    return finding ? [finding] : [];
  });
  // A review with nothing to show is not worth a card.
  if (findings.length === 0 && value.summary === undefined) return null;

  return {
    kind: "review",
    score: optionalNumber(value.score),
    summary: optionalString(value.summary),
    findings: findings.slice(0, 8),
  };
}
