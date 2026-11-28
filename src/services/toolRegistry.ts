import {
  beginHistoryTransaction,
  currentGestureKey,
  endHistoryTransaction,
  useProjectStore,
} from "../store/projectStore";
import { api } from "./api";
import { importMediaPath, createMediaAsset } from "./mediaImport";
import {
  isValidUpscaleFactor,
  maxUpscaleFactor,
  upscaleAssetKind,
  upscaleOutputPath,
  type UpscaleEngineName,
} from "../lib/upscale";
import { projectService } from "./projectService";
import { insertImageOverlay, pickOverlayTrackId } from "../lib/timelinePlacement";
import { applyTemplate } from "./libraryActions";
import { TEMPLATE_CATALOG, findTemplate } from "../lib/templatesCatalog";
import { buildAudioMixClips, buildRenderSegments } from "../lib/renderSegments";
import { colorSampleTime } from "../lib/colorMatch";
import {
  clipSourceTimeAt,
  clipTimelineTimeForSource,
  trimClipHead,
} from "../lib/speedCurve";
import {
  buildSourceWindows,
  findTranscriptMatches,
  intersectWindows,
} from "../lib/transcriptSearch";
import {
  EmptyPreviewError,
  buildPreviewPlan,
  type PreviewPlan,
} from "../lib/preview";
import {
  computeIntensity,
  downsampleCurve,
  pacingDeviations,
} from "../lib/pacing";
import {
  planBeatMatch,
  solveBeatGrid,
  type BeatAction,
} from "../lib/beatMatch";
import {
  isKnownTool,
  findTool,
  toolNames,
  validateToolArguments,
  type ToolArgumentValue,
  type ToolArguments,
} from "../lib/toolSchema";
import {
  recordEdit,
  runWithActorAsync,
  type EditActor,
} from "./editTelemetry";
import type {
  Clip,
  TranscriptionSegment,
  Effect,
  Keyframe,
  KeyframeInterpolation,
  MediaAsset,
  ProjectState,
  SpeedPoint,
  Track,
  Transition,
} from "../types/project";

class ToolFailure extends Error {}

function fail(message: string): never {
  throw new ToolFailure(message);
}

export interface FalToolSettings {
  enabled: boolean;
  videoModel: string;
  imageModel: string;
  imageToVideoModel: string;
  defaultDuration: number;
  enhancePrompt: boolean;
}

export interface ToolContext {
  /** Clip the user has selected, used for "this clip" style commands. */
  selectedClipId?: string | null;
  /** fal.ai configuration from Settings, when available. */
  fal?: FalToolSettings;
  /**
   * Who is driving the call, for edit telemetry. The Director chat and MCP
   * clients set `director`; anything coming from a panel or a shortcut is the
   * user's.
   */
  actor?: EditActor;
  /**
   * Confirmation hook for paid or destructive actions. MCP clients are explicit
   * so this defaults to allowing the call; the AI Director passes a dialog.
   */
  confirm?: (message: string) => boolean | Promise<boolean>;
}

export type ToolOutcome =
  | { ok: true; result: ToolArgumentValue }
  | { ok: false; error: string };

export type ToolHandler = (
  args: ToolArguments,
  context: ToolContext,
) => ToolArgumentValue | Promise<ToolArgumentValue>;

// ---------------------------------------------------------------------------
// Argument + state helpers
// ---------------------------------------------------------------------------

const str = (args: ToolArguments, key: string): string | undefined => {
  const value = args[key];
  return typeof value === "string" ? value : undefined;
};

const num = (args: ToolArguments, key: string): number | undefined => {
  const value = args[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
};

const bool = (args: ToolArguments, key: string): boolean | undefined => {
  const value = args[key];
  return typeof value === "boolean" ? value : undefined;
};

/**
 * Read a `speed_curve` argument into typed points.
 *
 * The manifest already validated shapes, bounds and the interpolation enum, so
 * this only converts and defends against a malformed payload (the validator is
 * shared with the MCP server, which can be driven by hand).
 */
function speedPointsArg(
  value: ToolArgumentValue | undefined,
): SpeedPoint[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const points: SpeedPoint[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      fail("speed_curve entries must be objects with 'time' and 'speed'");
    }
    const record = entry as Record<string, ToolArgumentValue>;
    const time = record.time;
    const speed = record.speed;
    if (typeof time !== "number" || !Number.isFinite(time)) {
      fail("speed_curve entries need a numeric 'time'");
    }
    if (typeof speed !== "number" || !Number.isFinite(speed)) {
      fail("speed_curve entries need a numeric 'speed'");
    }
    const interpolation =
      typeof record.interpolation === "string"
        ? (record.interpolation as KeyframeInterpolation)
        : "linear";
    const rawBezier = record.bezier;
    const bezier =
      Array.isArray(rawBezier) && rawBezier.length === 4
        ? (rawBezier.map(Number) as [number, number, number, number])
        : undefined;
    points.push({ time: time as number, speed: speed as number, interpolation, bezier });
  }
  return points;
}

const store = () => useProjectStore.getState();

/**
 * Tools that change something but not the clips, so telemetry would only add
 * noise (and snapshotting would be wasted work).
 */
const NON_EDITING_TOOLS = new Set([
  "undo",
  "redo",
  "save_project",
  "export_timeline",
  "cancel_export",
  "set_playhead",
  "render_preview",
  "generate_captions",
]);

/** JSON of every clip on the timeline, used to detect what a tool touched. */
function snapshotClips(): Map<string, string> {
  const snapshot = new Map<string, string>();
  for (const track of store().timeline.tracks) {
    for (const clip of track.clips) snapshot.set(clip.id, JSON.stringify(clip));
  }
  return snapshot;
}

/** Record a telemetry event when a tool actually changed clips. */
function recordIfChanged(
  tool: string,
  args: ToolArguments,
  before: Map<string, string>,
  actor: EditActor,
): void {
  const after = snapshotClips();
  const changed: string[] = [];
  for (const [id, json] of after) {
    if (before.get(id) !== json) changed.push(id);
  }
  for (const id of before.keys()) {
    if (!after.has(id)) changed.push(id);
  }
  if (changed.length === 0) return;

  recordEdit({
    projectId: store().id,
    tool,
    args,
    actor,
    affectedClipIds: changed,
    gestureId: currentGestureKey(),
  });
}

function allClips(): { track: Track; clip: Clip }[] {
  return store().timeline.tracks.flatMap((track) =>
    track.clips.map((clip) => ({ track, clip })),
  );
}

function findClip(clipId: string | undefined): { track: Track; clip: Clip } | undefined {
  if (!clipId) return undefined;
  return allClips().find((entry) => entry.clip.id === clipId);
}

function requireClip(clipId: string | undefined, label = "clip_id"): { track: Track; clip: Clip } {
  if (!clipId) fail(`missing '${label}'`);
  const found = findClip(clipId);
  if (!found) fail(`clip '${clipId}' was not found on the timeline`);
  return found;
}

function requireAsset(assetId: string | undefined): MediaAsset {
  if (!assetId) fail("missing 'asset_id'");
  const asset = store().mediaBin.find((candidate) => candidate.id === assetId);
  if (!asset) {
    fail(
      `asset '${assetId}' is not in the media bin. Call list_assets to see available ids.`,
    );
  }
  return asset;
}

function assetName(assetId: string): string {
  return store().mediaBin.find((asset) => asset.id === assetId)?.name ?? assetId;
}

function sourceDuration(clip: Clip): number {
  const asset = store().mediaBin.find((candidate) => candidate.id === clip.assetId);
  if (!asset || asset.duration <= 0) return Number.POSITIVE_INFINITY;
  // How long the clip may run before it exhausts its source — through the rate
  // curve, since a curved clip covers a different span than `duration × speed`.
  return Math.max(0.05, clipTimelineTimeForSource(clip, asset.duration - clip.offset));
}

function defaultTrackId(asset: MediaAsset): string {
  const tracks = store().timeline.tracks;
  if (asset.type === "audio") {
    return tracks.find((track) => track.type === "audio")?.id ?? "a1";
  }
  return tracks.find((track) => track.type === "video")?.id ?? "v1";
}

function overlayTrackId(): string {
  const trackId = pickOverlayTrackId(store().timeline.tracks);
  if (!trackId) fail("add a video track before placing overlays");
  return trackId;
}

function currentProjectState(): ProjectState {
  const state = store();
  return {
    id: "project-1",
    name: state.name,
    resolution: state.resolution,
    timeline: state.timeline,
    mediaBin: state.mediaBin,
    referenceBank: state.referenceBank,
    captions: state.captions,
    transitions: state.transitions,
    masterVolume: state.masterVolume,
  };
}

async function resolvePath(args: ToolArguments): Promise<{ path: string; asset?: MediaAsset }> {
  const path = str(args, "path");
  if (path) return { path };
  const asset = requireAsset(str(args, "asset_id"));
  if (!asset.path) fail(`asset '${asset.name}' has no file on disk`);
  return { path: asset.path, asset };
}

function clipSummary(track: Track, clip: Clip): ToolArguments {
  return {
    id: clip.id,
    track_id: track.id,
    asset_id: clip.assetId,
    name: assetName(clip.assetId),
    start_time: round(clip.startTime),
    duration: round(clip.duration),
    offset: round(clip.offset),
    speed: clip.speed ?? 1,
    opacity: round(clip.opacity),
    volume: round(clip.volume),
  };
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Convert a backend payload into a tool result value.
 *
 * Tool results must be JSON-serialisable (they cross the MCP bridge), so this
 * runs the value through JSON once instead of sprinkling casts through handlers.
 */
function toJsonValue(value: unknown): ToolArgumentValue {
  try {
    const serialized = JSON.stringify(value ?? null);
    return (serialized === undefined ? null : JSON.parse(serialized)) as ToolArgumentValue;
  } catch {
    // Non-serialisable payloads (functions, cycles) collapse to null rather than
    // failing the whole tool call.
    return null;
  }
}

function makeEffect(id: string, type: Effect["type"], params: Record<string, unknown>): Effect {
  return { id, type, params, enabled: true };
}

/**
 * Build a prompt suffix from referenced assets so generation tools keep the
 * look, character, or style consistent across scenes.
 */
function referenceContextFor(raw: ToolArgumentValue | undefined): string {
  const ids = Array.isArray(raw) ? raw : undefined;
  if (!ids || ids.length === 0) return "";
  const state = store();
  const descriptions: string[] = [];
  for (const id of ids) {
    if (typeof id !== "string") continue;
    const ref = state.referenceBank.find((r) => r.id === id);
    if (ref) {
      descriptions.push(`${ref.name ?? ref.id} (${ref.kind}): ${ref.description}`);
    }
  }
  if (descriptions.length === 0) return "";
  return "\n\nKeep these references in mind:\n" + descriptions.join("\n");
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

const getProjectState: ToolHandler = (args) => {
  const state = store();
  const includeAssets = bool(args, "include_assets") ?? true;
  const includeClips = bool(args, "include_clips") ?? true;

  const result: ToolArguments = {
    name: state.name,
    resolution: { ...state.resolution },
    playhead: round(state.playheadPosition),
    duration: round(state.timeline.duration),
    tracks: state.timeline.tracks.map((track) => ({
      id: track.id,
      type: track.type,
      visible: track.visible !== false,
      locked: track.locked === true,
      muted: track.muted === true,
      solo: track.solo === true,
      volume: track.volume,
      clip_count: track.clips.length,
    })),
    transitions: state.transitions.map((transition) => ({
      id: transition.id,
      track_id: transition.trackId,
      from_clip_id: transition.fromClipId,
      to_clip_id: transition.toClipId,
      type: transition.type,
      duration: transition.duration,
    })),
    selection: [...state.selectedClipIds],
    history: { can_undo: state.canUndo, can_redo: state.canRedo },
  };

  if (includeAssets) {
    result.assets = state.mediaBin.map((asset) => ({
      id: asset.id,
      name: asset.name,
      type: asset.type,
      duration: round(asset.duration),
      width: asset.resolution?.width ?? 0,
      height: asset.resolution?.height ?? 0,
      has_proxy: Boolean(asset.proxyPath),
      has_transcript: Boolean(asset.transcript?.length),
    }));
  }

  if (includeClips) {
    result.clips = allClips().map(({ track, clip }) => clipSummary(track, clip));
  }

  return result;
};

const getTimelineSummary: ToolHandler = () => {
  const state = store();
  return {
    duration: round(state.timeline.duration),
    playhead: round(state.playheadPosition),
    tracks: state.timeline.tracks.map((track) => ({
      id: track.id,
      type: track.type,
      clip_count: track.clips.length,
      clips: [...track.clips]
        .sort((a, b) => a.startTime - b.startTime)
        .map(
          (clip) =>
            `[${clip.id}] ${assetName(clip.assetId)} ${round(clip.startTime, 2)}s → ${round(
              clip.startTime + clip.duration,
              2,
            )}s`,
        ),
    })),
    transitions: state.transitions.length,
  };
};

const listAssets: ToolHandler = (args) => {
  const typeFilter = str(args, "type");
  const nameFilter = str(args, "name_contains")?.toLowerCase();
  const assets = store().mediaBin.filter((asset) => {
    if (typeFilter && asset.type !== typeFilter) return false;
    if (nameFilter && !asset.name.toLowerCase().includes(nameFilter)) return false;
    return true;
  });

  return {
    count: assets.length,
    assets: assets.map((asset) => ({
      id: asset.id,
      name: asset.name,
      type: asset.type,
      duration: round(asset.duration),
      width: asset.resolution?.width ?? 0,
      height: asset.resolution?.height ?? 0,
      has_proxy: Boolean(asset.proxyPath),
      has_transcript: Boolean(asset.transcript?.length),
    })),
  };
};

const listReferences: ToolHandler = (args) => {
  const kindFilter = str(args, "kind");
  const refs = store().referenceBank.filter((ref) => {
    if (kindFilter && ref.kind !== kindFilter) return false;
    return true;
  });

  return {
    count: refs.length,
    references: refs.map((ref) => ({
      id: ref.id,
      name: ref.name ?? null,
      kind: ref.kind,
      description: ref.description,
      has_file: Boolean(ref.path),
    })),
  };
};

const getMediaMetadata: ToolHandler = async (args) => {
  const path = str(args, "path");
  if (!path) fail("missing 'path'");
  const metadata = await api.getMetadata(path);
  return metadata as ToolArgumentValue;
};

const getEnvironmentStatus: ToolHandler = async () => {
  const status = await api.getEnvironmentStatus();
  return toJsonValue(status);
};

const listTemplates: ToolHandler = () => ({
  count: TEMPLATE_CATALOG.length,
  templates: TEMPLATE_CATALOG.map((template) => ({
    id: template.id,
    label: template.label,
    category: template.category,
    duration: template.duration,
    layers: template.layers.map((layer) => ({
      id: layer.id,
      label: layer.label,
      default_text: layer.defaultText,
      start: layer.start,
      duration: layer.duration,
    })),
  })),
});

const listStickers: ToolHandler = async () => {
  const stickers = await api.listStickers();
  const list = Array.isArray(stickers) ? stickers : [];
  return {
    count: list.length,
    stickers: list.map((sticker) => ({
      id: sticker.id,
      name: sticker.name,
      kind: sticker.kind,
      shape: sticker.shape ?? null,
      path: sticker.path,
    })),
  };
};

const listVoices: ToolHandler = async (args) => {
  const voices = await api.listElevenLabsVoices(bool(args, "refresh") ?? false);
  const list = Array.isArray(voices) ? voices : [];
  return {
    count: list.length,
    voices: list.map((voice) => ({
      id: voice.voiceId,
      name: voice.name,
      category: voice.category ?? "",
      // What the user would type to pick this voice.
      call_name: voice.name.split(" - ")[0],
    })),
    ...(list.length === 0
      ? { hint: "Add an ElevenLabs API key in Settings → Voiceover to enable voiceovers." }
      : {}),
  };
};

const generateVoiceover: ToolHandler = async (args) => {
  const text = str(args, "text");
  if (!text) fail("missing 'text'");

  const result = await api.generateVoiceover({
    text,
    voice: str(args, "voice"),
    modelId: str(args, "model_id"),
    stability: num(args, "stability"),
    similarityBoost: num(args, "similarity_boost"),
    useVoiceSettings: (bool(args, "use_voice_settings") ?? true),
    style: num(args, "style"),
  });

  const asset = await importMediaPath(result.path);
  store().addAsset(asset);

  let clip: ToolArgumentValue = null;
  if (bool(args, "add_to_timeline") ?? true) {
    const trackId = defaultTrackId(asset);
    const startTime = num(args, "start_time") ?? store().playheadPosition;
    const duration = asset.duration > 0 ? asset.duration : 3;
    store().addClipToTrack(trackId, {
      assetId: asset.id,
      startTime,
      duration,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    clip = {
      track_id: trackId,
      start_time: round(startTime),
      duration: round(duration),
    };
  }

  return {
    path: result.path,
    asset_id: asset.id,
    voice_name: result.voiceName,
    voice_id: result.voiceId,
    model_id: result.modelId,
    clip,
  };
};

/** Resolve which asset a transcript tool should look at. */
function resolveTranscriptAsset(args: ToolArguments): MediaAsset {
  const explicit = str(args, "asset_id");
  if (explicit) return requireAsset(explicit);

  // Prefer the clip under the playhead.
  const playhead = store().playheadPosition;
  const under = allClips().find(
    ({ clip }) => playhead >= clip.startTime && playhead <= clip.startTime + clip.duration,
  );
  if (under) {
    const asset = store().mediaBin.find((candidate) => candidate.id === under.clip.assetId);
    if (asset) return asset;
  }

  const withTranscript = store().mediaBin.filter(
    (asset) => (asset.transcript?.length ?? 0) > 0,
  );
  if (withTranscript.length === 1) return withTranscript[0];
  if (withTranscript.length === 0) {
    fail("no asset has a transcript yet. Run generate_captions on a video first.");
  }
  fail(
    `several assets have transcripts (${withTranscript
      .map((asset) => asset.name)
      .join(", ")}); pass 'asset_id' to choose one.`,
  );
}

function requireTranscript(asset: MediaAsset): TranscriptionSegment[] {
  const transcript = asset.transcript ?? [];
  if (transcript.length === 0) {
    fail(`"${asset.name}" has no transcript yet. Run generate_captions on it first.`);
  }
  return transcript;
}

function transcriptSearchOptions(args: ToolArguments) {
  return {
    fuzzy: bool(args, "fuzzy") ?? true,
    minScore: num(args, "min_score") ?? 0.8,
    limit: num(args, "limit") ?? 500,
  };
}

const getAppDirs: ToolHandler = async () => {
  const dirs = await api.getAppDirs();
  return {
    media_pool: dirs.mediaPool,
    exports: dirs.exports,
    hint: "Put music, b-roll and logos in the media pool; exports default to the exports folder.",
  };
};

const listMediaPool: ToolHandler = async (args) => {
  const entries = await api.listMediaPool();
  const kind = str(args, "kind");
  const nameContains = str(args, "name_contains")?.toLowerCase();

  const files = (Array.isArray(entries) ? entries : []).filter((entry) => {
    if (kind && entry.kind !== kind) return false;
    if (nameContains && !entry.name.toLowerCase().includes(nameContains)) return false;
    return true;
  });

  return {
    count: files.length,
    files: files.map((entry) => ({
      name: entry.name,
      path: entry.path,
      kind: entry.kind,
      megabytes: Math.round((entry.bytes / (1024 * 1024)) * 10) / 10,
    })),
    ...(files.length === 0
      ? {
          hint: "The media pool is empty. Call get_app_dirs for the folder path and put files there.",
        }
      : {}),
  };
};

/** Coerce a tool argument object into the string map the templates expect. */
function stringMap(value: ToolArgumentValue | undefined): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") out[key] = entry;
    else if (typeof entry === "number" || typeof entry === "boolean") out[key] = String(entry);
  }
  return out;
}

/** Read `args.cues` into validated caption lines. */
function parseCaptionCues(value: ToolArgumentValue | undefined): { start: number; end: number; text: string }[] {
  if (!Array.isArray(value)) return [];
  const cues: { start: number; end: number; text: string }[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const start = entry.start;
    const end = entry.end;
    const text = entry.text;
    if (typeof start !== "number" || typeof end !== "number" || typeof text !== "string") continue;
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (!text.trim() || end <= start) continue;
    cues.push({ start, end: end, text });
  }
  return cues;
}

const renderComposition: ToolHandler = async (args) => {
  const html = str(args, "html");
  if (!html || html.trim().length === 0) {
    fail("'html' is required: pass a self-contained composition (data-composition-id + window.__timelines).");
  }

  const assets: string[] = [];
  const rawAssets = args.assets;
  if (Array.isArray(rawAssets)) {
    for (const entry of rawAssets) {
      if (typeof entry === "string" && entry.trim()) assets.push(entry.trim());
    }
  }

  const state = store();
  const result = await api.renderComposition({
    html,
    assets,
    duration: num(args, "duration") ?? 10,
    width: num(args, "width") ?? state.resolution.width,
    height: num(args, "height") ?? state.resolution.height,
    quality: (str(args, "quality") as "draft" | "high" | undefined) ?? "draft",
  });

  const asset = await importMediaPath(result.path);
  store().addAsset(asset);

  let clip: ToolArgumentValue = null;
  if (bool(args, "add_to_timeline") ?? false) {
    const trackId = str(args, "track_id") ?? overlayTrackId();
    const startTime = num(args, "start_time") ?? store().playheadPosition;
    store().addClipToTrack(trackId, {
      assetId: asset.id,
      startTime,
      duration: result.duration,
      offset: 0,
      layer: 1,
      effects: [],
      opacity: 1,
      volume: 0,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    clip = { track_id: trackId, start_time: round(startTime), duration: result.duration };
  }

  return {
    path: result.path,
    asset_id: asset.id,
    duration: result.duration,
    assets: result.assets,
    added_to_timeline: clip !== null,
    clip,
  };
};

const renderCaptions: ToolHandler = async (args) => {
  const state = store();
  let cues = parseCaptionCues(args.cues);
  const fromProject = cues.length === 0;

  if (fromProject) {
    cues = state.captions.map((caption) => ({
      start: caption.startTime,
      end: caption.endTime,
      text: caption.text,
    }));
  }

  if (cues.length === 0) {
    fail("there are no captions to render. Run generate_captions first, or pass 'cues'.");
  }

  const duration = num(args, "duration") ?? Math.ceil(Math.max(...cues.map((cue) => cue.end)) * 10) / 10;
  const result = await api.renderCaptions({
    cues,
    duration,
    width: state.resolution.width,
    height: state.resolution.height,
    background: str(args, "background"),
    position: (str(args, "position") as "bottom" | "center" | "top" | undefined) ?? "bottom",
    fontSize: num(args, "font_size"),
    quality: (str(args, "quality") as "draft" | "high" | undefined) ?? "draft",
  });

  const asset = await importMediaPath(result.path);
  store().addAsset(asset);

  const keyTheGreen = (result.background ?? "").trim().toLowerCase().startsWith("#00ff00");
  let clip: ToolArgumentValue = null;
  if (bool(args, "add_to_timeline") ?? true) {
    const trackId = str(args, "track_id") ?? overlayTrackId();
    const startTime = num(args, "start_time") ?? store().playheadPosition;
    store().addClipToTrack(trackId, {
      assetId: asset.id,
      startTime,
      duration: result.duration,
      offset: 0,
      layer: 1,
      effects: keyTheGreen
        ? [makeEffect("chroma-key", "color", { color: "#00ff00", similarity: 0.3, blend: 0.1 })]
        : [makeEffect("blend-mode", "transform", { value: result.blendMode ?? "screen" })],
      opacity: 1,
      volume: 0,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    clip = { track_id: trackId, start_time: round(startTime), duration: result.duration };
  }

  // The styled overlay replaces the plain burn-in, so drop the SRT captions.
  const clearedBurnIn = (bool(args, "clear_burn_in") ?? true) && fromProject && state.captions.length > 0;
  if (clearedBurnIn) store().clearCaptions();

  return {
    path: result.path,
    asset_id: asset.id,
    cue_count: cues.length,
    duration: result.duration,
    background: result.background,
    blend_mode: result.blendMode,
    keyed: keyTheGreen,
    cleared_burn_in: clearedBurnIn,
    clip,
  };
};

const listMotionGraphics: ToolHandler = async () => {
  const templates = await api.listMotionGraphics();
  const list = Array.isArray(templates) ? templates : [];

  return {
    count: list.length,
    templates: list.map((template) => ({
      id: template.id,
      label: template.label,
      description: template.description,
      default_duration: template.defaultDuration,
      variables: template.variables.map((variable) => ({
        name: variable.name,
        label: variable.label,
        default: variable.defaultValue,
        kind: variable.kind,
      })),
    })),
    ...(list.length === 0
      ? { hint: "Motion graphics are unavailable in this build." }
      : {}),
  };
};

const renderMotionGraphic: ToolHandler = async (args) => {
  const templateId = str(args, "template_id");
  if (!templateId) fail("missing 'template_id'");
  const background = str(args, "background") ?? "#00ff00";

  const result = await api.renderMotionGraphic({
    templateId,
    variables: stringMap(args.variables),
    duration: num(args, "duration"),
    width: num(args, "width"),
    height: num(args, "height"),
    background: background === "#00ff00" && args.background === undefined ? undefined : background,
    quality: (str(args, "quality") as "draft" | "high" | undefined) ?? "draft",
  });

  const asset = await importMediaPath(result.path);
  store().addAsset(asset);

  // The backend reports the backdrop it actually used: green means the graphic
  // should be keyed out, anything else uses the template's blend mode
  // (screen for grain, multiply for a vignette).
  const renderedBackground = (result.background ?? "#00ff00").trim().toLowerCase();
  const keyTheGreen = renderedBackground === "#00ff00" || renderedBackground === "#0f0";
  const blendMode = result.blendMode ?? "normal";
  let clip: ToolArgumentValue = null;

  if (bool(args, "add_to_timeline") ?? true) {
    const trackId = str(args, "track_id") ?? overlayTrackId();
    const startTime = num(args, "start_time") ?? store().playheadPosition;
    store().addClipToTrack(trackId, {
      assetId: asset.id,
      startTime,
      duration: result.duration,
      offset: 0,
      layer: 1,
      effects: keyTheGreen
        ? [makeEffect("chroma-key", "color", { color: "#00ff00", similarity: 0.3, blend: 0.1 })]
        : blendMode === "normal"
          ? []
          : [makeEffect("blend-mode", "transform", { value: blendMode })],
      opacity: 1,
      volume: 0,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    clip = { track_id: trackId, start_time: round(startTime), duration: result.duration };
  }

  return {
    path: result.path,
    asset_id: asset.id,
    template_id: templateId,
    width: result.width,
    height: result.height,
    duration: result.duration,
    keyed: keyTheGreen,
    background: renderedBackground,
    blend_mode: blendMode,
    clip,
  };
};

const searchTranscripts: ToolHandler = (args) => {
  const query = str(args, "query");
  if (!query) fail("missing 'query'");
  const limit = num(args, "limit") ?? 25;
  const assetFilter = str(args, "asset_id");
  const options = transcriptSearchOptions(args);

  const results: ToolArgumentValue[] = [];
  const state = store();

  // Captions live on the timeline; transcripts live on assets.
  if (!assetFilter && state.captions.length > 0) {
    const segments: TranscriptionSegment[] = state.captions.map((caption) => ({
      start: caption.startTime,
      end: caption.endTime,
      text: caption.text,
    }));
    for (const match of findTranscriptMatches(segments, query, options)) {
      results.push({
        source: "caption",
        start: round(match.start),
        end: round(match.end),
        text: match.text,
        score: round(match.score, 2),
      });
    }
  }

  for (const asset of state.mediaBin) {
    if (assetFilter && asset.id !== assetFilter) continue;
    if ((asset.transcript?.length ?? 0) === 0) continue;

    for (const match of findTranscriptMatches(asset.transcript ?? [], query, options)) {
      results.push({
        source: "asset_transcript",
        asset_id: asset.id,
        asset_name: asset.name,
        start: round(match.start),
        end: round(match.end),
        text: match.text,
        score: round(match.score, 2),
      });
    }
  }

  results.sort((a, b) => {
    const left = (a as ToolArguments).start as number;
    const right = (b as ToolArguments).start as number;
    return left - right;
  });

  return {
    query,
    fuzzy: options.fuzzy,
    match_count: results.length,
    matches: results.slice(0, limit),
    truncated: results.length > limit,
    ...(results.length === 0
      ? {
          hint: "No transcript matches. Run generate_captions on an asset first, or use a longer phrase / lower min_score.",
        }
      : {}),
  };
};

const getTranscript: ToolHandler = (args) => {
  const asset = resolveTranscriptAsset(args);
  const transcript = requireTranscript(asset);
  const maxSegments = num(args, "max_segments") ?? 500;
  const segments = transcript.slice(0, maxSegments).map((segment) => ({
    start: round(segment.start),
    end: round(segment.end),
    text: segment.text,
  }));

  return {
    asset_id: asset.id,
    asset_name: asset.name,
    duration: round(asset.duration),
    segment_count: transcript.length,
    returned: segments.length,
    segments,
    ...(transcript.length > segments.length ? { truncated: true } : {}),
  };
};

interface LayoutWindow {
  start: number;
  end: number;
  matchCount?: number;
}

/**
 * Lay source windows out back-to-back on a track as new clips.
 *
 * Shared by the transcript tools so "build a cut from a phrase" and "reorder the
 * spoken sentences" produce identical clip shapes. The caller decides which
 * clips to clear, because replacing a whole track and replacing one asset's
 * clips are both legitimate.
 */
function layoutSourceWindows(options: {
  asset: MediaAsset;
  trackId: string;
  windows: LayoutWindow[];
  startTime: number;
  clearClipIds: string[];
}): { clips: ToolArgumentValue[]; endTime: number } {
  const { asset, trackId, windows, startTime, clearClipIds } = options;

  for (const clipId of clearClipIds) {
    store().removeClip(clipId);
  }

  const added: ToolArgumentValue[] = [];
  let cursor = startTime;
  for (const window of windows) {
    const duration = window.end - window.start;
    if (duration <= 0) continue;
    store().addClipToTrack(trackId, {
      assetId: asset.id,
      startTime: cursor,
      duration,
      offset: window.start,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    added.push({
      start_time: round(cursor),
      duration: round(duration),
      source_start: round(window.start),
      ...(window.matchCount === undefined ? {} : { matches: window.matchCount }),
    });
    cursor += duration;
  }

  return { clips: added, endTime: cursor };
}

const buildCutFromTranscript: ToolHandler = (args) => {
  const query = str(args, "query");
  if (!query) fail("missing 'query'");

  const asset = resolveTranscriptAsset(args);
  const transcript = requireTranscript(asset);
  const before = num(args, "before") ?? 0;
  const after = num(args, "after") ?? 0;
  const limit = num(args, "limit") ?? 100;
  const replaceTrack = bool(args, "replace_track") ?? false;

  const matches = findTranscriptMatches(transcript, query, transcriptSearchOptions(args));
  if (matches.length === 0) {
    fail(
      `"${query}" does not appear in the transcript of "${asset.name}". ` +
        "Try a shorter phrase or a lower min_score.",
    );
  }

  const windows = buildSourceWindows(
    matches.slice(0, limit),
    before,
    after,
    asset.duration > 0 ? asset.duration : undefined,
  );
  if (windows.length === 0) fail("the matched moments had no usable duration");

  const tracks = store().timeline.tracks;
  const trackId = str(args, "track_id") ?? tracks.find((track) => track.type === "video")?.id;
  if (!trackId) fail("no video track is available");
  const track = tracks.find((candidate) => candidate.id === trackId);
  if (!track) fail(`track '${trackId}' does not exist`);
  if (track.locked) fail(`track '${trackId}' is locked`);

  const sorted = [...track.clips].sort((a, b) => a.startTime - b.startTime);
  const afterExisting =
    sorted.length > 0
      ? sorted[sorted.length - 1].startTime + sorted[sorted.length - 1].duration
      : 0;
  const startTime =
    num(args, "start_time") ?? (replaceTrack ? store().playheadPosition : afterExisting);

  beginHistoryTransaction("transcript:build-cut");
  try {
    const laidOut = layoutSourceWindows({
      asset,
      trackId,
      windows,
      startTime,
      clearClipIds: replaceTrack ? track.clips.map((clip) => clip.id) : [],
    });
    const added = laidOut.clips;
    const cursor = laidOut.endTime;

    return {
      asset_id: asset.id,
      asset_name: asset.name,
      query,
      match_count: matches.length,
      windows: windows.length,
      clips_added: added.length,
      track_id: trackId,
      start_time: round(startTime),
      end_time: round(cursor),
      replaced_track: replaceTrack,
      clips: added,
    };
  } finally {
    endHistoryTransaction();
  }
};

/**
 * Reorder the spoken sentences of a transcript.
 *
 * `order` must be a permutation of every segment index: a partial list would
 * silently drop speech, which is a delete, not a reorder. The asset's clips on
 * the target track are rebuilt in the new order, back to back.
 */
const reorderTranscriptSegments: ToolHandler = (args) => {
  const asset = resolveTranscriptAsset(args);
  const transcript = requireTranscript(asset);

  const rawOrder = args.order;
  if (!Array.isArray(rawOrder)) {
    fail("'order' must be an array of segment indices");
  }
  const order = rawOrder.map((entry) => {
    const value = Number(entry);
    if (!Number.isInteger(value)) fail("'order' must contain whole numbers");
    return value;
  });

  if (order.length !== transcript.length) {
    fail(
      `'order' must list all ${transcript.length} segments (got ${order.length}); ` +
        "use remove_transcript_segments to drop speech instead",
    );
  }
  const seen = new Set<number>();
  for (const index of order) {
    if (index < 0 || index >= transcript.length) {
      fail(`'order' contains ${index}, outside 0..${transcript.length - 1}`);
    }
    if (seen.has(index)) fail(`'order' repeats segment ${index}`);
    seen.add(index);
  }

  const windows = order.map((index) => ({
    start: transcript[index].start,
    end: transcript[index].end,
  }));

  // Where the asset's clips already live decides where the new order lands.
  const existing = allClips().filter(({ clip }) => clip.assetId === asset.id);
  const trackId =
    str(args, "track_id") ??
    existing[0]?.track.id ??
    store().timeline.tracks.find((track) => track.type === "video")?.id;
  if (!trackId) fail("no video track is available");
  const track = store().timeline.tracks.find((candidate) => candidate.id === trackId);
  if (!track) fail(`track '${trackId}' does not exist`);
  if (track.locked) fail(`track '${trackId}' is locked`);

  const onTrack = existing.filter(({ track: owner }) => owner.id === trackId);
  const startTime =
    num(args, "start_time") ??
    (onTrack.length > 0
      ? Math.min(...onTrack.map(({ clip }) => clip.startTime))
      : store().playheadPosition);

  beginHistoryTransaction("transcript:reorder");
  try {
    const laidOut = layoutSourceWindows({
      asset,
      trackId,
      windows,
      startTime,
      clearClipIds: onTrack.map(({ clip }) => clip.id),
    });
    return {
      asset_id: asset.id,
      asset_name: asset.name,
      track_id: trackId,
      segments: order.length,
      start_time: round(startTime),
      end_time: round(laidOut.endTime),
      order,
      clips: laidOut.clips,
    };
  } finally {
    endHistoryTransaction();
  }
};

/**
 * Apply a whole text edit to a transcript in one undoable change.
 *
 * `order` is the playback sequence of segment indices. Indices left out are
 * dropped and repeated indices are duplicated, so a document-style edit (cut a
 * sentence, move a paragraph, say a line twice) is one call and one undo step
 * instead of a chain of split/delete/move operations.
 */
const applyTranscriptEdit: ToolHandler = (args) => {
  const asset = resolveTranscriptAsset(args);
  const transcript = requireTranscript(asset);

  const rawOrder = args.order;
  if (!Array.isArray(rawOrder) || rawOrder.length === 0) {
    fail("'order' must be a non-empty array of transcript segment indices");
  }
  const order = rawOrder.map((entry) => {
    const value = Number(entry);
    if (!Number.isInteger(value)) fail("'order' must contain whole numbers");
    if (value < 0 || value >= transcript.length) {
      fail(`'order' contains ${value}, outside 0..${transcript.length - 1}`);
    }
    return value;
  });

  const unique = new Set(order);
  const dropped = transcript.length - unique.size;
  const duplicated = order.length - unique.size;
  if (dropped === 0 && duplicated === 0) {
    fail(
      "'order' keeps every segment once, in the same order — there is nothing to change",
    );
  }

  const windows = order.map((index) => ({
    start: transcript[index].start,
    end: transcript[index].end,
  }));

  const existing = allClips().filter(({ clip }) => clip.assetId === asset.id);
  const trackId =
    str(args, "track_id") ??
    existing[0]?.track.id ??
    store().timeline.tracks.find((track) => track.type === "video")?.id;
  if (!trackId) fail("no video track is available");
  const track = store().timeline.tracks.find((candidate) => candidate.id === trackId);
  if (!track) fail(`track '${trackId}' does not exist`);
  if (track.locked) fail(`track '${trackId}' is locked`);

  const onTrack = existing.filter(({ track: owner }) => owner.id === trackId);
  const startTime =
    num(args, "start_time") ??
    (onTrack.length > 0
      ? Math.min(...onTrack.map(({ clip }) => clip.startTime))
      : store().playheadPosition);

  beginHistoryTransaction("transcript:apply-edit");
  try {
    const laidOut = layoutSourceWindows({
      asset,
      trackId,
      windows,
      startTime,
      clearClipIds: onTrack.map(({ clip }) => clip.id),
    });
    return {
      asset_id: asset.id,
      asset_name: asset.name,
      track_id: trackId,
      segments: order.length,
      dropped,
      duplicated,
      start_time: round(startTime),
      end_time: round(laidOut.endTime),
      order,
      clips: laidOut.clips,
    };
  } finally {
    endHistoryTransaction();
  }
};

interface SourceRemovalResult {
  rangesRemoved: number;
  clipsRemoved: number;
  splits: number;
  trackIds: string[];
}

/**
 * Delete source-time windows from every unlocked timeline clip that uses
 * `asset`, optionally rippling the gaps closed. Shared by the transcript tools.
 */
function removeSourceWindows(
  asset: MediaAsset,
  windows: Array<{ start: number; end: number; matchCount?: number }>,
  ripple: boolean,
  transactionKey: string,
): SourceRemovalResult {
  const affected = allClips().filter(
    ({ track, clip }) => clip.assetId === asset.id && !track.locked,
  );
  if (affected.length === 0) {
    fail(`no unlocked timeline clips use "${asset.name}", so there is nothing to cut.`);
  }

  const trackIds = [...new Set(affected.map((entry) => entry.track.id))];
  const normalizedWindows = windows.map((window) => ({
    ...window,
    matchCount: window.matchCount ?? 1,
  }));
  let clipsRemoved = 0;
  let splits = 0;
  let rangesRemoved = 0;

  beginHistoryTransaction(transactionKey);
  try {
    for (const entry of affected) {
      const { clip } = entry;

      const ranges = intersectWindows(
        normalizedWindows,
        clip.offset,
        clipSourceTimeAt(clip, clip.duration),
      )
        .map((window) => ({
          start:
            clip.startTime +
            clipTimelineTimeForSource(clip, window.start - clip.offset),
          end:
            clip.startTime +
            clipTimelineTimeForSource(clip, window.end - clip.offset),
        }))
        .filter(
          (range) =>
            range.end > clip.startTime + 0.02 &&
            range.start < clip.startTime + clip.duration - 0.02,
        )
        .map((range) => ({
          start: Math.max(range.start, clip.startTime),
          end: Math.min(range.end, clip.startTime + clip.duration),
        }))
        // Cut from the end so earlier ranges stay inside the remaining left part.
        .sort((a, b) => b.start - a.start);

      for (const range of ranges) {
        const current = findClip(clip.id);
        if (!current) break; // the whole clip was consumed
        const currentStart = current.clip.startTime;
        const currentEnd = currentStart + current.clip.duration;

        if (range.start <= currentStart + 0.02 && range.end >= currentEnd - 0.02) {
          store().removeClip(clip.id);
          clipsRemoved += 1;
          rangesRemoved += 1;
          break;
        }

        if (range.end < currentEnd - 0.02) {
          store().splitClip(clip.id, range.end);
          splits += 1;
        }
        if (range.start > currentStart + 0.02) {
          store().splitClip(clip.id, range.start);
          splits += 1;
        }

        // After splitting, the piece to drop is the one starting at range.start.
        const piece = allClips().find(
          (candidate) =>
            candidate.track.id === current.track.id &&
            candidate.clip.id !== clip.id &&
            candidate.clip.assetId === asset.id &&
            Math.abs(candidate.clip.startTime - range.start) < 0.05,
        );
        if (piece) {
          store().removeClip(piece.clip.id);
          clipsRemoved += 1;
          rangesRemoved += 1;
        }
      }
    }

    // Close the holes left behind, keeping the first clip where it is.
    if (ripple) {
      for (const trackId of trackIds) {
        const track = store().timeline.tracks.find((candidate) => candidate.id === trackId);
        if (!track) continue;
        const sorted = [...track.clips].sort((a, b) => a.startTime - b.startTime);
        let cursor: number | null = null;
        for (const clip of sorted) {
          if (cursor === null) {
            cursor = clip.startTime + clip.duration;
            continue;
          }
          if (clip.startTime > cursor + 0.01) {
            store().moveClip(clip.id, cursor);
            cursor += clip.duration;
          } else {
            cursor = Math.max(cursor, clip.startTime + clip.duration);
          }
        }
      }
    }
  } finally {
    endHistoryTransaction();
  }

  return { rangesRemoved, clipsRemoved, splits, trackIds };
}

const removeTranscriptSegments: ToolHandler = (args) => {
  const query = str(args, "query");
  if (!query) fail("missing 'query'");

  const asset = resolveTranscriptAsset(args);
  const transcript = requireTranscript(asset);
  const before = num(args, "before") ?? 0;
  const after = num(args, "after") ?? 0;
  const ripple = bool(args, "ripple") ?? true;

  const matches = findTranscriptMatches(transcript, query, transcriptSearchOptions(args));
  if (matches.length === 0) {
    fail(
      `"${query}" does not appear in the transcript of "${asset.name}". ` +
        "Try a shorter phrase or a lower min_score.",
    );
  }

  const windows = buildSourceWindows(
    matches,
    before,
    after,
    asset.duration > 0 ? asset.duration : undefined,
  );

  const result = removeSourceWindows(asset, windows, ripple, "transcript:remove");

  return {
    asset_id: asset.id,
    asset_name: asset.name,
    query,
    match_count: matches.length,
    windows: windows.length,
    ranges_removed: result.rangesRemoved,
    clips_removed: result.clipsRemoved,
    splits: result.splits,
    tracks: result.trackIds,
    rippled: ripple,
    ...(result.rangesRemoved === 0
      ? {
          hint: "Matches were found but none fell inside a timeline clip. Add the asset to the timeline first.",
        }
      : {}),
  };
};

/**
 * Delete one exact source range (for example one transcript sentence) from the
 * timeline without searching. This is what the transcript panel's per-line
 * Delete button calls.
 */
const deleteTranscriptRange: ToolHandler = (args) => {
  const asset = resolveTranscriptAsset(args);
  const start = num(args, "start");
  const end = num(args, "end");
  if (start === undefined || end === undefined) {
    fail("missing 'start' and 'end' (source seconds)");
  }
  if (end <= start) fail("'end' must be greater than 'start'");
  const ripple = bool(args, "ripple") ?? true;

  const result = removeSourceWindows(
    asset,
    [{ start: Math.max(0, start), end }],
    ripple,
    "transcript:delete-range",
  );

  return {
    asset_id: asset.id,
    asset_name: asset.name,
    start,
    end,
    ranges_removed: result.rangesRemoved,
    clips_removed: result.clipsRemoved,
    splits: result.splits,
    tracks: result.trackIds,
    rippled: ripple,
  };
};

/**
 * Translate the transcript, synthesize each line with ElevenLabs, and lay the
 * dubbed audio onto a dedicated track. Optionally mutes the original clips.
 */
const dubTranscript: ToolHandler = async (args) => {
  const asset = resolveTranscriptAsset(args);
  const transcript = requireTranscript(asset);
  const targetLanguage = str(args, "target_language");
  if (!targetLanguage) fail("missing 'target_language'");
  const voice = str(args, "voice");
  const modelId = str(args, "model_id");
  const muteOriginal = bool(args, "mute_original") ?? true;

  const translated = await api.translateSegments(
    transcript.map((segment) => ({
      start: segment.start,
      end: segment.end,
      text: segment.text,
    })),
    targetLanguage,
  );
  if (!Array.isArray(translated) || translated.length === 0) {
    fail("the translation returned no segments");
  }

  const originalClips = allClips().filter(
    ({ track, clip }) => clip.assetId === asset.id && !track.locked,
  );
  if (originalClips.length === 0) {
    fail(`add "${asset.name}" to the timeline before dubbing it.`);
  }
  const anchor = originalClips[0].clip;

  if (muteOriginal) {
    for (const { clip } of originalClips) {
      store().updateClipVolume(clip.id, 0);
    }
  }

  const before = new Set(store().timeline.tracks.map((track) => track.id));
  store().addTrack("audio");
  const dubTrack = store().timeline.tracks.find((track) => !before.has(track.id));
  if (!dubTrack) fail("could not create the dub track");

  const added: ToolArgumentValue[] = [];
  for (const segment of translated) {
    if (!segment.text.trim()) continue;
    const result = await api.generateVoiceover({
      text: segment.text,
      voice,
      modelId,
    });
    const dubbedAsset = await importMediaPath(result.path);
    store().addAsset(dubbedAsset);

    const startTime = Math.max(
      0,
      anchor.startTime +
        clipTimelineTimeForSource(anchor, segment.start - anchor.offset),
    );
    const duration = dubbedAsset.duration > 0 ? dubbedAsset.duration : 3;
    store().addClipToTrack(dubTrack.id, {
      assetId: dubbedAsset.id,
      startTime,
      duration,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    added.push({
      start: round(segment.start),
      end: round(segment.end),
      text: segment.text,
      asset_id: dubbedAsset.id,
      track_id: dubTrack.id,
      start_time: round(startTime),
    });
  }

  return {
    asset_id: asset.id,
    asset_name: asset.name,
    target_language: targetLanguage,
    voice: voice ?? "account default",
    segments: added.length,
    muted_original: muteOriginal,
    track_id: dubTrack.id,
    clips: added.slice(0, 100),
  };
};

const generateCaptions: ToolHandler = async (args) => {
  const { path, asset } = await resolvePath(args);
  const segments = await api.generateCaptions(path);
  if (!Array.isArray(segments)) {
    fail("the speech-to-text engine returned no segments");
  }
  const addToProject = bool(args, "add_to_project") ?? true;

  if (asset) {
    store().updateAsset(asset.id, { transcript: segments });
  }
  if (addToProject) {
    store().addCaptions(segments);
  }

  return {
    path,
    asset_id: asset?.id ?? null,
    segment_count: segments.length,
    added_to_project: addToProject,
    segments: segments.slice(0, 200).map((segment) => ({
      start: round(segment.start),
      end: round(segment.end),
      text: segment.text,
    })),
  };
};

const suggestCuts: ToolHandler = async (args) => {
  const { path, asset } = await resolvePath(args);
  const threshold = num(args, "threshold") ?? 0.35;
  const minSceneLength = num(args, "min_scene_length") ?? 1;
  const apply = bool(args, "apply") ?? false;

  const cuts = await api.detectSceneCuts(path, threshold, minSceneLength);

  let applied = 0;
  if (apply && asset) {
    const clips = allClips().filter((entry) => entry.clip.assetId === asset.id);
    for (const { clip } of clips) {
      // Map source times to timeline positions inside this clip through the rate
      // curve, so a ramped or curved clip is cut where the phrase actually is.
      const times = cuts
        .map(
          (cut) =>
            clip.startTime +
            clipTimelineTimeForSource(clip, cut.time - clip.offset),
        )
        .filter(
          (time) => time > clip.startTime + 0.05 && time < clip.startTime + clip.duration - 0.05,
        )
        // Split from the end so the left-hand remainder keeps the original id.
        .sort((a, b) => b - a);
      for (const time of times) {
        store().splitClip(clip.id, time);
        applied += 1;
      }
    }
  }

  return {
    path,
    asset_id: asset?.id ?? null,
    threshold,
    min_scene_length: minSceneLength,
    cut_count: cuts.length,
    cuts: cuts.map((cut) => ({ time: round(cut.time), score: round(cut.score, 1) })),
    applied_splits: applied,
  };
};

const analyzeColor: ToolHandler = async (args) => {
  const { path, asset } = await resolvePath(args);
  const at = num(args, "at") ?? 0;
  const stats = await api.analyzeMediaColor(path, at);
  return {
    path,
    asset_id: asset?.id ?? null,
    at,
    stats: toJsonValue(stats),
  };
};

const detectBeats: ToolHandler = async (args) => {
  const { path, asset } = await resolvePath(args);
  const sensitivity = num(args, "sensitivity") ?? 0.5;
  const minInterval = num(args, "min_interval") ?? 0.3;
  const result = await api.detectBeats(path, sensitivity, minInterval);
  return {
    path,
    asset_id: asset?.id ?? null,
    bpm: result.bpm,
    beat_count: result.beats.length,
    beats: result.beats.map((beat) => ({
      time: round(beat.time),
      strength: round(beat.strength, 2),
    })),
  };
};

const analyzeScenes: ToolHandler = async (args) => {
  const { path, asset } = await resolvePath(args);
  const threshold = num(args, "threshold") ?? 0.35;
  const minSceneLength = num(args, "min_scene_length") ?? 0.5;
  const result = await api.analyzeScenes(path, threshold, minSceneLength);
  return {
    path,
    asset_id: asset?.id ?? null,
    cut_count: result.cutCount,
    scene_count: result.scenes.length,
    scenes: result.scenes.map((scene) => ({
      start: round(scene.start),
      end: round(scene.end),
      duration: round(scene.end - scene.start),
    })),
  };
};

function buildColorEffects(stats: {
  brightnessEffect: number;
  contrastEffect: number;
  saturationEffect: number;
}): Effect[] {
  const effects: Effect[] = [];
  if (Math.abs(stats.brightnessEffect - 100) >= 1) {
    effects.push(makeEffect("brightness", "color", { value: stats.brightnessEffect }));
  }
  if (Math.abs(stats.contrastEffect - 100) >= 1) {
    effects.push(makeEffect("contrast", "color", { value: stats.contrastEffect }));
  }
  if (Math.abs(stats.saturationEffect - 100) >= 1) {
    effects.push(makeEffect("saturate", "color", { value: stats.saturationEffect }));
  }
  return effects;
}

const autoColor: ToolHandler = async (args, context) => {
  const clipId = str(args, "clip_id");
  const assetId = str(args, "asset_id");
  const allOfAsset = bool(args, "all_clips") ?? false;

  let targets: { track: Track; clip: Clip }[];
  if (clipId) {
    targets = [requireClip(clipId)];
  } else if (assetId) {
    targets = allClips().filter((entry) => entry.clip.assetId === assetId);
    if (targets.length === 0) fail(`no timeline clips use asset '${assetId}'`);
    if (!allOfAsset) targets = targets.slice(0, 1);
  } else {
    const selectedId = context.selectedClipId ?? undefined;
    if (!selectedId) {
      fail("provide 'clip_id' or 'asset_id', or select a clip in the timeline");
    }
    targets = [requireClip(selectedId, "selected clip")];
  }

  const results: ToolArgumentValue[] = [];
  for (const { track, clip } of targets) {
    const asset = store().mediaBin.find((candidate) => candidate.id === clip.assetId);
    if (!asset?.path) continue;
    const stats = await api.analyzeMediaColor(asset.path, clip.offset);
    const effects = buildColorEffects({
      brightnessEffect: stats.brightnessEffect,
      contrastEffect: stats.contrastEffect,
      saturationEffect: stats.saturationEffect,
    });
    for (const effect of effects) {
      store().updateClipEffects(clip.id, effect);
    }
    results.push({
      clip_id: clip.id,
      track_id: track.id,
      asset_name: asset.name,
      applied: effects.map((effect) => ({
        id: effect.id,
        value: effect.params.value as number,
      })),
      diagnosis: stats.diagnosis,
    });
  }

  if (results.length === 0) fail("no analyzable clips were found");
  return { updated: results.length, clips: results };
};

const matchColor: ToolHandler = async (args, context) => {
  const clipId = str(args, "clip_id") ?? context.selectedClipId ?? undefined;
  const { track, clip } = requireClip(clipId, "clip_id");

  const asset = store().mediaBin.find((candidate) => candidate.id === clip.assetId);
  if (!asset?.path) fail(`clip '${clip.id}' has no source file`);

  // A reference can be a Reference Bank entry, another bin asset, or a bare path.
  const directPath = str(args, "reference_path");
  const referenceId = str(args, "reference_id");
  const referenceAssetId = str(args, "asset_id");

  let referencePath = directPath;
  let referenceDuration = 0;
  let referenceLabel = directPath ?? "reference";

  if (!referencePath && referenceId) {
    const reference = store().referenceBank.find((entry) => entry.id === referenceId);
    if (!reference?.path) fail(`reference '${referenceId}' has no file on disk`);
    referencePath = reference.path;
    referenceLabel = reference.name?.trim() || referenceId;
  }
  if (!referencePath && referenceAssetId) {
    const candidate = store().mediaBin.find((entry) => entry.id === referenceAssetId);
    if (!candidate?.path) fail(`asset '${referenceAssetId}' has no file on disk`);
    referencePath = candidate.path;
    referenceDuration = candidate.duration ?? 0;
    referenceLabel = candidate.name;
  }
  if (!referencePath) {
    fail("provide 'reference_id', 'asset_id' or 'reference_path'");
  }

  // Grade the frame the clip is showing at the playhead, through its rate curve.
  const localTime = Math.max(
    0,
    Math.min(clip.duration, store().playheadPosition - clip.startTime),
  );
  const targetAt =
    num(args, "target_time") ?? clip.offset + clipSourceTimeAt(clip, localTime);
  const referenceAt = num(args, "reference_time") ?? colorSampleTime(referenceDuration);

  const match = await api.matchColorToReference(
    asset.path,
    Math.max(0, targetAt),
    referencePath,
    referenceAt,
  );

  const effects = buildColorEffects(match);
  for (const effect of effects) {
    store().updateClipEffects(clip.id, effect);
  }

  return {
    clip_id: clip.id,
    track_id: track.id,
    asset_name: asset.name,
    reference: referenceLabel,
    target_time: round(targetAt),
    reference_time: round(referenceAt),
    difference: round(match.difference),
    diagnosis: match.diagnosis,
    applied: effects.map((effect) => ({
      id: effect.id,
      value: effect.params.value as number,
    })),
  };
};

const upscaleAsset: ToolHandler = async (args) => {
  const asset = requireAsset(str(args, "asset_id"));
  if (!asset.path) fail(`asset '${asset.id}' has no file on disk`);

  const engineArg = str(args, "engine") ?? "local";
  if (engineArg !== "local" && engineArg !== "neural") {
    fail("engine must be 'local' or 'neural'");
  }
  const engine = engineArg as UpscaleEngineName;

  const factor = num(args, "factor") ?? 2;
  // The manifest allows up to 8×; the local encoder stops at 4×.
  if (!isValidUpscaleFactor(engine, factor)) {
    fail(
      `factor must be between 1.05 and ${maxUpscaleFactor(engine)} for the ${engine} engine`,
    );
  }

  const outputPath = upscaleOutputPath(asset.path, engine);
  const used = await api.upscaleMedia(asset.path, outputPath, factor, {
    engine,
    model: str(args, "model"),
  });

  // Import the result so the Director can immediately use it as a source.
  const metadata = (await api.fetchMediaMetadata(outputPath)) as {
    format?: { duration?: number };
    streams?: { width?: number; height?: number }[];
  };
  const newAsset = createMediaAsset(outputPath, metadata ?? {}, {
    type: upscaleAssetKind(asset),
  });
  store().addAsset(newAsset);

  return {
    asset_id: asset.id,
    new_asset_id: newAsset.id,
    engine: used,
    factor: round(factor),
    path: outputPath,
  };
};

const smartBroll: ToolHandler = (args) => {
  const topic = str(args, "topic");
  if (!topic) fail("missing 'topic'");
  const wantedDuration = num(args, "duration") ?? 3;
  const limit = num(args, "limit") ?? 5;
  const exclude = str(args, "exclude_asset_id");
  const insert = bool(args, "insert") ?? false;

  const tokens = topic
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2);

  const usedAssetIds = new Set(allClips().map((entry) => entry.clip.assetId));

  const ranked = store()
    .mediaBin.filter((asset) => asset.id !== exclude && (asset.type === "video" || asset.type === "image"))
    .map((asset) => {
      const haystack = asset.name.toLowerCase().replace(/[_-]+/g, " ");
      const matches = tokens.filter((token) => haystack.includes(token));
      let score = matches.length * 3;
      const reasons: string[] = [];

      if (matches.length > 0) reasons.push(`name matches ${matches.join(", ")}`);
      if (asset.type === "video") score += 1;
      const assetLength = asset.type === "image" ? wantedDuration : asset.duration;
      if (assetLength >= wantedDuration) {
        score += 2;
        reasons.push("long enough for the requested duration");
      } else {
        score -= 1;
        reasons.push("shorter than the requested duration");
      }
      if (!usedAssetIds.has(asset.id)) {
        score += 1;
        reasons.push("not used on the timeline yet");
      }
      if (asset.duration > wantedDuration * 4) {
        score -= 1;
        reasons.push("much longer than needed");
      }

      return { asset, score, reasons };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  const candidates: ToolArgumentValue[] = ranked.map(({ asset, score, reasons }) => ({
    asset_id: asset.id,
    name: asset.name,
    type: asset.type,
    duration: round(asset.duration),
    score,
    reasons: reasons.join("; "),
  }));

  let inserted: ToolArgumentValue | null = null;
  if (insert && ranked.length > 0) {
    const best = ranked[0].asset;
    const trackId = overlayTrackId();
    const startTime = num(args, "start_time") ?? store().playheadPosition;
    const duration =
      best.type === "image" ? wantedDuration : Math.min(wantedDuration, best.duration);
    store().addClipToTrack(trackId, {
      assetId: best.id,
      startTime,
      duration,
      offset: 0,
      layer: 1,
      effects: [],
      opacity: 1,
      volume: best.type === "image" ? 0 : 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    inserted = { asset_id: best.id, name: best.name, track_id: trackId, start_time: round(startTime) };
  }

  return {
    topic,
    match_count: candidates.length,
    candidates,
    inserted,
    ...(candidates.length === 0
      ? { hint: "Import more B-roll footage, or try a broader topic." }
      : {}),
  };
};

const addAsset: ToolHandler = async (args) => {
  const path = str(args, "path");
  if (!path) fail("missing 'path'");
  const asset = await importMediaPath(path);
  store().addAsset(asset);
  return {
    asset_id: asset.id,
    name: asset.name,
    type: asset.type,
    duration: round(asset.duration),
    width: asset.resolution?.width ?? 0,
    height: asset.resolution?.height ?? 0,
  };
};

const addClip: ToolHandler = (args) => {
  const asset = requireAsset(str(args, "asset_id"));
  const trackId = str(args, "track_id") ?? defaultTrackId(asset);
  const startTime = num(args, "start_time") ?? store().playheadPosition;
  const duration =
    num(args, "duration") ??
    (asset.duration > 0 ? asset.duration : asset.type === "image" ? 5 : 5);

  store().addClipToTrack(trackId, {
    assetId: asset.id,
    startTime,
    duration,
    offset: num(args, "offset") ?? 0,
    layer: 0,
    effects: [],
    opacity: num(args, "opacity") ?? 1,
    volume: num(args, "volume") ?? 1,
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    keyframes: {},
    speed: 1,
  });

  return {
    track_id: trackId,
    asset_id: asset.id,
    asset_name: asset.name,
    start_time: round(startTime),
    duration: round(duration),
  };
};

const addTextClip: ToolHandler = (args) => {
  const text = str(args, "text");
  if (!text) fail("missing 'text'");
  const position = (str(args, "position") ?? "center") as "center" | "lower_third" | "top";
  const style = {
    fontSize: num(args, "font_size") ?? 48,
    fontWeight: "bold",
    color: str(args, "color") ?? "#ffffff",
    background: str(args, "background") ?? "transparent",
    position,
  };
  const duration = num(args, "duration") ?? 4;
  const startTime = num(args, "start_time") ?? store().playheadPosition;
  const trackId = overlayTrackId();
  const assetId = `text-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  store().addAsset({
    id: assetId,
    path: "",
    name: text,
    duration,
    type: "text",
    resolution: { width: 1920, height: 1080 },
  });
  store().addClipToTrack(trackId, {
    assetId,
    startTime,
    duration,
    offset: 0,
    layer: 1,
    effects: [makeEffect("text-overlay", "transform", { text, style })],
    opacity: 1,
    volume: 0,
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    keyframes: {},
    speed: 1,
  });

  return {
    asset_id: assetId,
    track_id: trackId,
    start_time: round(startTime),
    duration,
    text,
    position,
  };
};

const addSticker: ToolHandler = async (args) => {
  const shape = str(args, "shape");
  const explicitPath = str(args, "path");
  if (!shape && !explicitPath) fail("provide either 'shape' (built-in) or 'path' (image file)");

  const path = explicitPath
    ? explicitPath
    : await api.generateSticker({
        shape: shape as string,
        color: str(args, "color") ?? "#ffd23f",
        size: num(args, "size") ?? 512,
      });
  if (!path) fail("sticker generation returned no path");

  const result = insertImageOverlay(
    {
      timelineTracks: store().timeline.tracks,
      playheadPosition: store().playheadPosition,
      addAsset: store().addAsset,
      addClipToTrack: store().addClipToTrack,
    },
    {
      path,
      name: `${shape ?? "Custom"} Sticker`,
      scale: num(args, "scale") ?? 0.35,
      startTime: num(args, "start_time") ?? store().playheadPosition,
      duration: num(args, "duration") ?? 3,
      offsetY: -120,
    },
  );

  if ("error" in result) fail(result.error);
  return {
    path,
    asset_id: result.assetId,
    track_id: result.trackId,
    shape: shape ?? null,
  };
};

const applyTemplateTool: ToolHandler = (args) => {
  const templateId = str(args, "template_id");
  if (!templateId) fail("missing 'template_id'");
  const template = findTemplate(templateId);
  if (!template) {
    fail(
      `unknown template '${templateId}'. Available: ${TEMPLATE_CATALOG.map((t) => t.id).join(", ")}`,
    );
  }

  const rawTexts = args.texts;
  const texts: Record<string, string> = {};
  if (rawTexts && typeof rawTexts === "object" && !Array.isArray(rawTexts)) {
    for (const [key, value] of Object.entries(rawTexts)) {
      if (typeof value === "string") texts[key] = value;
    }
  }

  const result = applyTemplate(
    {
      timelineTracks: store().timeline.tracks,
      playheadPosition: store().playheadPosition,
      addAsset: store().addAsset,
      addClipToTrack: store().addClipToTrack,
    },
    template,
    texts,
    num(args, "start_time"),
  );

  if ("error" in result) fail(result.error);
  return {
    template_id: template.id,
    layers_added: result.added,
    track_id: result.trackId,
    start_time: round(result.startTime),
  };
};

const moveClip: ToolHandler = (args) => {
  const clipId = str(args, "clip_id");
  const { track, clip } = requireClip(clipId);
  const startTime = num(args, "start_time");
  if (startTime === undefined) fail("missing 'start_time'");
  const targetTrack = str(args, "track_id");

  if (targetTrack && targetTrack !== track.id) {
    store().moveClipToTrack(clip.id, targetTrack, startTime);
    return { clip_id: clip.id, track_id: targetTrack, start_time: round(startTime) };
  }

  store().moveClip(clip.id, startTime);
  return { clip_id: clip.id, track_id: track.id, start_time: round(startTime) };
};

const trimClip: ToolHandler = (args) => {
  const clipId = str(args, "clip_id");
  const { clip } = requireClip(clipId);
  const seconds = num(args, "seconds");
  if (seconds === undefined) fail("missing 'seconds'");
  const edge = (str(args, "edge") ?? "end") as "start" | "end";
  const maxSource = sourceDuration(clip);
  const MIN = 0.1;

  if (edge === "end") {
    // Positive shortens, negative extends.
    const nextDuration = Math.min(
      Math.max(MIN, clip.duration - seconds),
      clip.startTime + maxSource - clip.startTime,
    );
    store().updateClipDuration(clip.id, nextDuration);
    return {
      clip_id: clip.id,
      start_time: round(clip.startTime),
      offset: round(clip.offset),
      duration: round(nextDuration),
      edge,
    };
  }

  const shift = Math.min(seconds, clip.duration - MIN);
  const newStart = Math.max(0, clip.startTime + shift);
  const actualShift = newStart - clip.startTime;
  // A head trim moves the in-point through the rate curve and re-anchors the
  // automation, so the remaining frames keep their motion.
  const head = trimClipHead(clip, actualShift);
  const newOffset = Math.max(0, head.offset);
  const newDuration = Math.max(MIN, clip.duration - actualShift);

  store().moveClip(clip.id, newStart);
  store().updateClip(clip.id, {
    offset: newOffset,
    duration: newDuration,
    speed: head.speed,
    speedRamp: head.speedRamp,
    speedCurve: head.speedCurve,
  });
  return {
    clip_id: clip.id,
    start_time: round(newStart),
    offset: round(newOffset),
    duration: round(newDuration),
    edge,
  };
};

const splitClipTool: ToolHandler = (args) => {
  const atTime = num(args, "at_time");
  let clipId = str(args, "clip_id");

  if (!clipId) {
    const time = atTime ?? store().playheadPosition;
    const under = allClips().find(
      ({ clip }) => time > clip.startTime && time < clip.startTime + clip.duration,
    );
    if (!under) fail("no clip under the playhead to split");
    clipId = under.clip.id;
  }

  const { clip } = requireClip(clipId);
  const time = atTime ?? store().playheadPosition;
  if (time <= clip.startTime || time >= clip.startTime + clip.duration) {
    fail(
      `split time ${round(time)} is outside clip ${clip.id} (${round(clip.startTime)} → ${round(
        clip.startTime + clip.duration,
      )})`,
    );
  }

  store().splitClip(clip.id, time);
  return { split_clip_id: clip.id, at_time: round(time) };
};

const duplicateClip: ToolHandler = (args) => {
  const { track, clip } = requireClip(str(args, "clip_id"));
  const { id: _sourceId, ...rest } = clip;
  void _sourceId;
  store().addClipToTrack(track.id, {
    ...rest,
    startTime: clip.startTime + clip.duration,
  });
  return {
    source_clip_id: clip.id,
    track_id: track.id,
    start_time: round(clip.startTime + clip.duration),
    duration: round(clip.duration),
  };
};

const removeClipTool: ToolHandler = (args) => {
  let clipId = str(args, "clip_id");
  if (!clipId) {
    const time = store().playheadPosition;
    const under = allClips().find(
      ({ clip }) => time >= clip.startTime && time <= clip.startTime + clip.duration,
    );
    if (!under) fail("no clip under the playhead to remove");
    clipId = under.clip.id;
  }
  const { clip } = requireClip(clipId);
  store().removeClip(clip.id);
  return { removed_clip_id: clip.id };
};

const setClipProperties: ToolHandler = (args) => {
  const { clip } = requireClip(str(args, "clip_id"));
  const applied: string[] = [];

  const volume = num(args, "volume");
  if (volume !== undefined) {
    store().updateClipVolume(clip.id, volume);
    applied.push("volume");
  }
  const opacity = num(args, "opacity");
  if (opacity !== undefined) {
    store().updateClipOpacity(clip.id, opacity);
    applied.push("opacity");
  }
  const speed = num(args, "speed");
  if (speed !== undefined) {
    store().updateClipSpeed(clip.id, speed);
    applied.push("speed");
  }

  // Freeform speed curve: an array of {time, speed, interpolation} points.
  // It overrides `speed`/`speedRamp` in the renderer, so clearing is explicit.
  const clearCurve = bool(args, "clear_speed_curve") ?? false;
  const curvePoints = speedPointsArg(args.speed_curve);
  if (clearCurve) {
    store().setClipSpeedCurve(clip.id, null);
    store().setClipSpeedRamp(clip.id, null);
    applied.push("speed_curve:cleared");
  } else if (curvePoints) {
    if (curvePoints.length < 2) {
      fail("speed_curve needs at least two points");
    }
    store().setClipSpeedCurve(clip.id, { points: curvePoints });
    applied.push("speed_curve");
  }

  const blendMode = str(args, "blend_mode");
  if (blendMode) {
    store().updateClipEffects(
      clip.id,
      makeEffect("blend-mode", "transform", { value: blendMode }),
    );
    applied.push("blend_mode");
  }

  const transform: Record<string, number> = {};
  const x = num(args, "x");
  if (x !== undefined) transform.x = x;
  const y = num(args, "y");
  if (y !== undefined) transform.y = y;
  const scaleX = num(args, "scale_x");
  if (scaleX !== undefined) transform.scaleX = scaleX;
  const scaleY = num(args, "scale_y");
  if (scaleY !== undefined) transform.scaleY = scaleY;
  const rotation = num(args, "rotation");
  if (rotation !== undefined) transform.rotation = rotation;
  if (Object.keys(transform).length > 0) {
    store().updateClipTransform(clip.id, transform);
    applied.push("transform");
  }

  if (applied.length === 0) fail("no properties were provided to update");
  const updated = findClip(clip.id)?.clip ?? clip;
  return {
    clip_id: clip.id,
    applied,
    clip: {
      volume: round(updated.volume),
      opacity: round(updated.opacity),
      speed: updated.speed ?? 1,
      speed_curve_points: updated.speedCurve?.points.length ?? 0,
      transform: { ...updated.transform },
    },
  };
};

const adjustSelectedClip: ToolHandler = (args, context) => {
  const clipId = str(args, "clip_id") ?? context.selectedClipId ?? undefined;
  const { clip } = requireClip(clipId, "clip_id (or select a clip)");
  const action = str(args, "action");
  if (!action) fail("missing 'action'");
  const value = num(args, "value");

  switch (action) {
    case "shorten_start":
    case "lengthen_start":
    case "shorten_end":
    case "lengthen_end": {
      const amount = value ?? 1;
      const shorten = action.startsWith("shorten");
      const edge = action.endsWith("start") ? "start" : "end";
      const signed = shorten ? amount : -amount;
      return trimClip({ clip_id: clip.id, edge, seconds: signed }, {} as ToolContext);
    }
    case "set_volume":
      store().updateClipVolume(clip.id, value ?? 0.5);
      return { clip_id: clip.id, volume: value ?? 0.5 };
    case "set_opacity":
      store().updateClipOpacity(clip.id, value ?? 1);
      return { clip_id: clip.id, opacity: value ?? 1 };
    case "set_scale": {
      const scale = value ?? 1;
      store().updateClipTransform(clip.id, { scaleX: scale, scaleY: scale });
      return { clip_id: clip.id, scale };
    }
    case "set_rotation":
      store().updateClipTransform(clip.id, { rotation: value ?? 0 });
      return { clip_id: clip.id, rotation: value ?? 0 };
    case "set_x":
      store().updateClipTransform(clip.id, { x: value ?? 0 });
      return { clip_id: clip.id, x: value ?? 0 };
    case "set_y":
      store().updateClipTransform(clip.id, { y: value ?? 0 });
      return { clip_id: clip.id, y: value ?? 0 };
    case "set_speed":
      store().updateClipSpeed(clip.id, value ?? 1);
      return { clip_id: clip.id, speed: value ?? 1 };
    case "add_zoom": {
      const target = value ?? 1.2;
      const keyframes: Keyframe[] = [
        { time: 0, value: 1, interpolation: "linear" },
        { time: Math.max(0.1, clip.duration), value: target, interpolation: "linear" },
      ];
      store().setClipKeyframe(clip.id, "transform.scaleX", keyframes[0]);
      store().setClipKeyframe(clip.id, "transform.scaleX", keyframes[1]);
      store().setClipKeyframe(clip.id, "transform.scaleY", keyframes[0]);
      store().setClipKeyframe(clip.id, "transform.scaleY", keyframes[1]);
      return { clip_id: clip.id, zoom_to: target };
    }
    case "fade_volume_in":
      store().applyClipAudioPreset(clip.id, "fadeIn");
      return { clip_id: clip.id, preset: "fadeIn" };
    case "fade_volume_out":
      store().applyClipAudioPreset(clip.id, "fadeOut");
      return { clip_id: clip.id, preset: "fadeOut" };
    case "add_effect": {
      const effectId = str(args, "effect_id");
      if (!effectId) fail("'add_effect' requires 'effect_id'");
      store().updateClipEffects(clip.id, makeEffect(effectId, "color", { value: value ?? 100 }));
      return { clip_id: clip.id, effect_id: effectId };
    }
    default:
      fail(
        `unsupported action '${action}'. Use one of: shorten_start, shorten_end, lengthen_start, lengthen_end, set_volume, set_opacity, set_scale, set_rotation, set_x, set_y, set_speed, add_zoom, fade_volume_in, fade_volume_out, add_effect`,
      );
  }
};



const addKeyframe: ToolHandler = (args, context) => {
  const clipId = str(args, "clip_id") ?? context.selectedClipId ?? undefined;
  const { clip } = requireClip(clipId, "clip_id (or select a clip)");
  const property = str(args, "property");
  const time = num(args, "time");
  const value = num(args, "value");
  if (!property || time === undefined || value === undefined) {
    fail("'property', 'time', and 'value' are required");
  }
  const interpolation = (str(args, "interpolation") ?? "linear") as "linear" | "hold";
  store().setClipKeyframe(clip.id, property, { time, value, interpolation });
  return { clip_id: clip.id, property, time, value, interpolation };
};

const removeKeyframe: ToolHandler = (args) => {
  const { clip } = requireClip(str(args, "clip_id"));
  const property = str(args, "property");
  const time = num(args, "time");
  if (!property || time === undefined) fail("'property' and 'time' are required");
  store().removeClipKeyframe(clip.id, property, time);
  return { clip_id: clip.id, property, time };
};

const addTransition: ToolHandler = (args) => {
  const type = str(args, "type") ?? "dissolve";
  const duration = num(args, "duration") ?? 0.5;

  let fromClip: Clip | undefined;
  let toClip: Clip | undefined;
  let trackId: string | undefined;

  if (bool(args, "at_playhead")) {
    const playhead = store().playheadPosition;
    for (const track of store().timeline.tracks) {
      if (track.type !== "video") continue;
      const sorted = [...track.clips].sort((a, b) => a.startTime - b.startTime);
      for (let index = 0; index < sorted.length - 1; index += 1) {
        const current = sorted[index];
        const next = sorted[index + 1];
        const boundary = current.startTime + current.duration;
        if (Math.abs(boundary - next.startTime) < 0.05 && Math.abs(playhead - boundary) < 1.5) {
          fromClip = current;
          toClip = next;
          trackId = track.id;
          break;
        }
      }
      if (fromClip) break;
    }
    if (!fromClip || !toClip || !trackId) {
      fail("no adjacent clip pair found near the playhead");
    }
  } else {
    const from = requireClip(str(args, "from_clip_id"), "from_clip_id");
    const to = requireClip(str(args, "to_clip_id"), "to_clip_id");
    if (from.track.id !== to.track.id) fail("both clips must be on the same track");
    const boundary = from.clip.startTime + from.clip.duration;
    if (Math.abs(boundary - to.clip.startTime) > 0.05) {
      fail("clips must be adjacent (the first must end where the second starts)");
    }
    fromClip = from.clip;
    toClip = to.clip;
    trackId = from.track.id;
  }

  store().addTransition({
    trackId: trackId as string,
    fromClipId: (fromClip as Clip).id,
    toClipId: (toClip as Clip).id,
    type: type as Transition["type"],
    duration,
  });

  return {
    track_id: trackId,
    from_clip_id: (fromClip as Clip).id,
    to_clip_id: (toClip as Clip).id,
    type,
    duration,
  };
};

const setTrackState: ToolHandler = (args) => {
  const trackId = str(args, "track_id");
  if (!trackId) fail("missing 'track_id'");
  const track = store().timeline.tracks.find((candidate) => candidate.id === trackId);
  if (!track) fail(`track '${trackId}' does not exist`);

  const applied: string[] = [];
  const locked = bool(args, "locked");
  if (locked !== undefined) {
    store().setTrackLocked(trackId, locked);
    applied.push("locked");
  }
  const muted = bool(args, "muted");
  if (muted !== undefined) {
    store().setTrackMuted(trackId, muted);
    applied.push("muted");
  }
  const solo = bool(args, "solo");
  if (solo !== undefined) {
    store().setTrackSolo(trackId, solo);
    applied.push("solo");
  }
  const visible = bool(args, "visible");
  if (visible !== undefined) {
    store().setTrackVisible(trackId, visible);
    applied.push("visible");
  }
  const volume = num(args, "volume");
  if (volume !== undefined) {
    store().updateTrackVolume(trackId, volume);
    applied.push("volume");
  }

  if (applied.length === 0) fail("no track state was provided to update");
  return { track_id: trackId, applied };
};

const setPlayhead: ToolHandler = (args) => {
  const time = num(args, "time");
  if (time === undefined) fail("missing 'time'");
  store().setPlayheadPosition(time);
  return { playhead: time };
};

const setProjectSettings: ToolHandler = (args) => {
  const name = str(args, "name");
  const width = num(args, "width");
  const height = num(args, "height");
  const fps = num(args, "fps");
  if (name === undefined && width === undefined && height === undefined && fps === undefined) {
    fail("provide at least one of: name, width, height, fps");
  }
  store().setProjectSettings({ name, width, height, fps });
  return {
    name: store().name,
    resolution: { ...store().resolution },
  };
};

const saveProject: ToolHandler = async (args) => {
  const path = str(args, "path");
  await projectService.saveProject(currentProjectState(), path);
  return { saved: true, path: path ?? projectService.getAutosavePath() };
};

const exportTimeline: ToolHandler = async (args) => {
  const state = store();
  let outputPath = str(args, "output_path");

  if (!outputPath) {
    // Default into Clipper's exports folder, named after the project.
    const dirs = await api.getAppDirs();
    const slug =
      state.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "clipper-export";
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
    outputPath = `${dirs.exports}/${slug}-${stamp}.mp4`;
  }

  const segments = buildRenderSegments(state.timeline.tracks, state.mediaBin, state.transitions);
  if (segments.length === 0) fail("the timeline has no renderable clips");

  await api.exportTimeline(segments, {
    outputPath,
    resolution: state.resolution,
    codec: str(args, "codec"),
    bitrate: str(args, "bitrate"),
    captions: state.captions,
    // Music beds and voiceovers live on audio tracks, which are not part of the
    // video segmentation, so they are handed to the renderer separately.
    audioClips: buildAudioMixClips(state.timeline.tracks, state.mediaBin),
  });

  return {
    output_path: outputPath,
    segments: segments.length,
    resolution: state.resolution,
  };
};

/** `0:03.5` — short stamp used in frame captions. */
function stamp(seconds: number): string {
  const total = Math.max(0, seconds);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${(total % 60).toFixed(1).padStart(4, "0")}`;
}

/**
 * Map the timeline into blocks the chat can draw.
 *
 * The chat renders this as a clickable band chart, so blocks carry the clip id
 * the Director (and the user) can act on rather than just a label.
 */
const getTimelineMap: ToolHandler = (args) => {
  const includeTransitions = bool(args, "include_transitions") ?? true;
  const includeIntensity = bool(args, "include_intensity") ?? true;
  const maxBlocks = num(args, "max_blocks") ?? 200;
  const state = store();
  // Measured from the cut itself; the plan (when one exists) is intent only.
  const intensity = includeIntensity
    ? computeIntensity(state.timeline, state.transitions)
    : [];
  const plannedIntensity = includeIntensity ? (state.pacingPlan?.curve ?? []) : [];

  const blocks: ToolArguments[] = [];
  const rows: ToolArguments[] = [];
  const populated = state.timeline.tracks.filter((track) => track.clips.length > 0);

  populated.forEach((track, index) => {
    const kind =
      track.type === "audio"
        ? "audio"
        : track.type === "caption"
          ? "caption"
          : index > 0
            ? "overlay"
            : "video";
    const clips = [...track.clips].sort((a, b) => a.startTime - b.startTime);
    let emitted = 0;
    for (const clip of clips) {
      if (blocks.length >= maxBlocks) break;
      blocks.push({
        id: clip.id,
        track: track.id,
        kind,
        label: assetName(clip.assetId),
        start: round(clip.startTime),
        duration: round(clip.duration),
      });
      emitted += 1;
    }
    rows.push({
      id: track.id,
      type: track.type,
      kind,
      clip_count: clips.length,
      blocks_shown: emitted,
      muted: track.muted === true,
      locked: track.locked === true,
    });
  });

  return {
    duration_sec: round(state.timeline.duration),
    track_count: populated.length,
    clip_count: blocks.length,
    truncated: blocks.length >= maxBlocks,
    tracks: rows,
    transitions: includeTransitions
      ? state.transitions.map((transition) => ({
          from_clip_id: transition.fromClipId,
          to_clip_id: transition.toClipId,
          type: transition.type,
          duration: round(transition.duration),
        }))
      : [],
    pacing_plan_arc: state.pacingPlan?.arc ?? null,
    artifacts: [
      {
        kind: "timeline-map",
        durationSec: Math.max(
          state.timeline.duration,
          ...blocks.map((block) => Number(block.start) + Number(block.duration)),
          1,
        ),
        blocks,
        // Spread into fresh literals: the artifact payload is plain JSON.
        ...(intensity.length > 0
          ? { intensity: intensity.map(({ t, v }) => ({ t, v })) }
          : {}),
        ...(plannedIntensity.length > 0
          ? { plannedIntensity: plannedIntensity.map(({ t, v }) => ({ t, v })) }
          : {}),
        caption: `${populated.length} track(s) · ${blocks.length} clip(s)${blocks.length >= maxBlocks ? " · truncated" : ""}${state.pacingPlan ? ` · arc: ${state.pacingPlan.arc}` : ""}`,
      },
    ],
  };
};

/** Capture one still and hand it to the chat (and the model, when it can see). */
const captureFrameTool: ToolHandler = async (args) => {
  const { path, asset } = await resolvePath(args);
  const at = num(args, "at") ?? 0;
  const width = num(args, "width") ?? 640;
  const frame = await api.captureFrame(path, at, width);
  const name = asset?.name ?? path.split(/[\\/]/).pop() ?? path;
  return {
    path: frame.path,
    source: name,
    time: round(frame.time),
    width: frame.width,
    height: frame.height,
    artifacts: [
      {
        kind: "image",
        path: frame.path,
        caption: `${name} @ ${stamp(frame.time)}`,
        width: frame.width,
        height: frame.height,
      },
    ],
  };
};

/** Sample a source range into one numbered grid. */
const contactSheetTool: ToolHandler = async (args) => {
  const { path, asset } = await resolvePath(args);
  const start = num(args, "start") ?? 0;
  const end = num(args, "end") ?? (asset && asset.duration > 0 ? asset.duration : undefined);
  const count = num(args, "count") ?? 9;
  const cols = num(args, "cols") ?? 3;
  const width = num(args, "width") ?? 480;

  const sheet = await api.contactSheet(path, { start, end, count, cols, width });
  const name = asset?.name ?? path.split(/[\\/]/).pop() ?? path;
  return {
    path: sheet.path,
    source: name,
    start: round(sheet.start),
    end: round(sheet.end),
    cols: sheet.cols,
    rows: sheet.rows,
    cell_width: sheet.cellWidth,
    cell_height: sheet.cellHeight,
    frames: sheet.frames.map((frame) => ({
      index: frame.index,
      time: round(frame.time),
      col: frame.col,
      row: frame.row,
    })),
    artifacts: [
      {
        kind: "image",
        path: sheet.path,
        caption: `${name} · ${sheet.frames.length} frames from ${stamp(sheet.start)} to ${stamp(sheet.end)} (cells left-to-right, top-to-bottom)`,
      },
    ],
  };
};

/** Contact sheet over a clip's trimmed source range, honouring offset/speed. */
const probeClipFrames: ToolHandler = async (args) => {
  let clipEntry = findClip(str(args, "clip_id"));
  if (!clipEntry && !str(args, "clip_id")) {
    const playhead = store().playheadPosition;
    clipEntry = allClips().find(
      ({ clip }) =>
        playhead >= clip.startTime && playhead <= clip.startTime + clip.duration,
    );
  }
  const found = clipEntry ?? (str(args, "clip_id") ? requireClip(str(args, "clip_id")) : undefined);
  if (!found) fail("no clip under the playhead; pass 'clip_id' to choose one");

  const asset = requireAsset(found.clip.assetId);
  if (!asset.path) fail(`asset '${asset.name}' has no file on disk`);

  const sourceStart = found.clip.offset;
  // Where the clip ends in the source, through its rate curve.
  const sourceEnd = sourceStart + clipSourceTimeAt(found.clip, found.clip.duration);
  const count = num(args, "count") ?? 9;
  const cols = num(args, "cols") ?? 3;
  const width = num(args, "width") ?? 480;

  const sheet = await api.contactSheet(asset.path, {
    start: sourceStart,
    end: sourceEnd,
    count,
    cols,
    width,
  });

  return {
    clip_id: found.clip.id,
    track_id: found.track.id,
    path: sheet.path,
    source: asset.name,
    source_start: round(sourceStart),
    source_end: round(sourceEnd),
    cols: sheet.cols,
    rows: sheet.rows,
    frames: sheet.frames.map((frame) => ({
      index: frame.index,
      time: round(frame.time),
      col: frame.col,
      row: frame.row,
    })),
    artifacts: [
      {
        kind: "image",
        path: sheet.path,
        caption: `${asset.name} · clip ${found.clip.id} (${stamp(sourceStart)}–${stamp(sourceEnd)}), cells left-to-right, top-to-bottom`,
      },
    ],
  };
};

/**
 * Plan the emotional arc and store it on the project.
 *
 * The plan is intent only; the measured curve always comes from
 * `computeIntensity`, so the two can be compared without another model call.
 */
const generatePacingPlanTool: ToolHandler = async (args) => {
  const brief = str(args, "brief");
  if (!brief) fail("missing 'brief'");

  const state = store();
  const duration =
    num(args, "duration") ?? (state.timeline.duration > 0 ? state.timeline.duration : undefined);

  const plan = await api.generatePacingPlan({
    brief,
    projectContext: buildCritiqueContext(),
    model: str(args, "model"),
    duration,
  });

  store().setPacingPlan(plan);

  return {
    arc: plan.arc,
    points: plan.curve.length,
    scenes: plan.scenes.length,
    artifacts: [
      {
        kind: "table",
        caption: `Planned arc: ${plan.arc}`,
        columns: ["Scene", "Intent", "Target intensity", "Target length"],
        rows: plan.scenes.map((scene, index) => [
          String(scene.index ?? index),
          scene.intent,
          scene.targetIntensity.toFixed(2),
          `${scene.targetDurationSec.toFixed(1)}s`,
        ]),
      },
    ],
  };
};

/** Compact, model-readable snapshot of the cut for a self-review. */
function buildCritiqueContext(): string {
  const state = store();
  const round2 = (value: number): number => Math.round(value * 100) / 100;
  const sorted = (clips: Clip[]) => [...clips].sort((a, b) => a.startTime - b.startTime);
  // Measured pacing, and the mismatches worth a finding — computed once.
  const measuredPacing = state.pacingPlan
    ? computeIntensity(state.timeline, state.transitions)
    : [];

  return JSON.stringify({
    name: state.name,
    duration: round2(state.timeline.duration),
    resolution: state.resolution,
    master_volume: state.masterVolume,
    playhead: round2(state.playheadPosition),
    tracks: state.timeline.tracks.map((track) => ({
      id: track.id,
      type: track.type,
      muted: track.muted === true,
      solo: track.solo === true,
      volume: track.volume,
      clips: sorted(track.clips).map((clip) => ({
        id: clip.id,
        asset: assetName(clip.assetId),
        start: round2(clip.startTime),
        duration: round2(clip.duration),
        offset: round2(clip.offset),
        volume: clip.volume,
        opacity: clip.opacity,
        speed: clip.speed ?? 1,
        effects: clip.effects.map((effect) => effect.id),
      })),
    })),
    transitions: state.transitions.map((transition) => ({
      from: transition.fromClipId,
      to: transition.toClipId,
      type: transition.type,
      duration: round2(transition.duration),
    })),
    captions: {
      count: state.captions.length,
      first: state.captions.length ? round2(Math.min(...state.captions.map((c) => c.startTime))) : null,
      last: state.captions.length ? round2(Math.max(...state.captions.map((c) => c.endTime))) : null,
      longest_sec: state.captions.length
        ? round2(Math.max(...state.captions.map((c) => c.endTime - c.startTime)))
        : null,
    },
    assets: state.mediaBin.map((asset) => ({
      id: asset.id,
      name: asset.name,
      type: asset.type,
      duration: round2(asset.duration),
      has_transcript: Boolean(asset.transcript?.length),
    })),
    // The planned arc, so a review can say whether the cut landed it.
    pacing_plan: state.pacingPlan
      ? {
          arc: state.pacingPlan.arc,
          curve: state.pacingPlan.curve.map(({ t, v }) => ({ t, v })),
          scenes: state.pacingPlan.scenes,
        }
      : null,
    // The curve actually measured, sampled so the payload stays small.
    pacing_measured:
      measuredPacing.length > 0
        ? downsampleCurve(measuredPacing).map(({ t, v }) => ({ t, v }))
        : null,
    // The handful of planned-vs-measured mismatches that deserve a finding.
    pacing_deviation: state.pacingPlan
      ? pacingDeviations(state.pacingPlan, measuredPacing).map(({ t, planned, actual, delta }) => ({
          t,
          planned,
          actual,
          delta,
        }))
      : null,
  });
}

/** One row of the beat-match proposal table. */
function beatRow(action: BeatAction, clips: Clip[]): string[] {
  const clip = clips.find((candidate) => candidate.id === action.clipId);
  const cutAt = clip ? clip.startTime + clip.duration : 0;
  return [
    action.clipId,
    stamp(cutAt),
    stamp(action.targetStart + action.targetDuration),
    `${action.shift >= 0 ? "+" : ""}${action.shift.toFixed(3)}s`,
    action.reason ? `${action.kind} — ${action.reason}` : action.kind,
  ];
}

/**
 * Align a track's cuts to a music track's beat grid.
 *
 * Proposal by default; `apply` performs the trims as one undoable change. The
 * plan is computed for the whole track first, so applying it never fights the
 * cursor (each action carries its final start and duration).
 */
const beatMatchTool: ToolHandler = async (args) => {
  const { path } = await resolvePath(args);
  const state = store();
  const trackId =
    str(args, "track_id") ??
    state.timeline.tracks.find((track) => track.type === "video" && track.clips.length > 0)?.id;
  if (!trackId) fail("no video track has clips to align");
  const track = state.timeline.tracks.find((candidate) => candidate.id === trackId);
  if (!track) fail(`track '${trackId}' does not exist`);
  if (track.locked) fail(`track '${trackId}' is locked`);

  const clips = [...track.clips].sort((a, b) => a.startTime - b.startTime);
  if (clips.length < 2) fail("beat matching needs at least two clips on the track");

  const maxShift = num(args, "max_shift") ?? 0.35;
  const alignedSeconds = num(args, "aligned_seconds") ?? 1 / 30;
  const applyChanges = bool(args, "apply") ?? false;

  const detected = await api.detectBeats(
    path,
    num(args, "sensitivity") ?? 0.5,
    num(args, "min_interval") ?? 0.3,
  );
  if (detected.beats.length === 0) {
    fail("no beats were detected; try a different file or raise sensitivity");
  }

  const boundaries = clips.map((clip) => ({
    time: clip.startTime + clip.duration,
    // A short clip may only move a little; a long one gets the full budget.
    tolerance: Math.min(maxShift, Math.max(0.05, clip.duration * 0.2)),
  }));

  const solution = solveBeatGrid(boundaries, detected.beats);
  const plan = planBeatMatch(clips, solution, {
    alignedSeconds,
    sourceDuration: (assetId) =>
      state.mediaBin.find((asset) => asset.id === assetId)?.duration,
  });

  const artifacts = [
    {
      kind: "table",
      caption: `Beat match · ${detected.bpm ? `${Math.round(detected.bpm)} BPM` : "no BPM"} · ${detected.beats.length} beats · ${plan.aligned} aligned, ${plan.trimmable} movable, ${plan.blocked} blocked`,
      columns: ["Clip", "Cut at", "Lands at", "Shift", "Action"],
      rows: plan.actions.map((action) => beatRow(action, clips)),
    },
  ];

  const summary = {
    bpm: detected.bpm ? round(detected.bpm) : null,
    beats: detected.beats.length,
    aligned: plan.aligned,
    movable: plan.trimmable,
    blocked: plan.blocked,
    average_shift: solution.averageShift,
    max_shift: solution.maxShift,
    unmatched: solution.unmatched.map((entry) => ({
      cut: round(entry.time),
      reason: entry.reason,
    })),
  };

  if (!applyChanges) {
    return { applied: false, ...summary, artifacts };
  }

  beginHistoryTransaction("beat:match");
  let applied = 0;
  const failures: string[] = [];
  try {
    for (const action of plan.actions) {
      if (action.kind === "manual") continue;
      try {
        if (action.trimSeconds !== 0) {
          await Promise.resolve(
            trimClip(
              { clip_id: action.clipId, edge: "end", seconds: action.trimSeconds },
              {} as ToolContext,
            ),
          );
        }
        const current = allClips().find(({ clip }) => clip.id === action.clipId);
        if (current && Math.abs(current.clip.startTime - action.targetStart) > 0.001) {
          store().moveClip(action.clipId, action.targetStart);
        }
        applied += 1;
      } catch (error) {
        failures.push(
          `${action.clipId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  } finally {
    endHistoryTransaction();
  }

  return {
    applied: true,
    ...summary,
    moved: applied,
    failures,
    artifacts,
  };
};

/**
 * Contact sheets for a few clips spread across the cut.
 *
 * Used when a review asks for frames without naming any: three sheets (head,
 * middle, tail) is enough to judge exposure, framing and continuity, and it
 * costs one image each instead of a frame per tool call. Unreadable media is
 * skipped rather than failing the review.
 */
async function captureReviewFrames(): Promise<string[]> {
  const state = store();
  const clips = state.timeline.tracks
    .filter((track) => track.type === "video" && track.visible !== false)
    .flatMap((track) => track.clips)
    .sort((a, b) => a.startTime - b.startTime);
  if (clips.length === 0) return [];

  const picks =
    clips.length <= 3
      ? clips
      : [clips[0], clips[Math.floor(clips.length / 2)], clips[clips.length - 1]];

  const paths: string[] = [];
  for (const clip of picks) {
    const asset = state.mediaBin.find((candidate) => candidate.id === clip.assetId);
    if (!asset?.path) continue;
    try {
      const end = clip.offset + clipSourceTimeAt(clip, clip.duration);
      const sheet = await api.contactSheet(asset.path, {
        start: clip.offset,
        end,
        count: 4,
        cols: 2,
        width: 320,
      });
      paths.push(sheet.path);
    } catch {
      // A missing or undecodable source should not fail the review.
    }
  }
  return paths;
}

/**
 * Review the cut against the brief.
 *
 * Findings come back with executable steps, so the chat's Apply button is a
 * plain tool call rather than another model round-trip.
 */
const critiqueCut: ToolHandler = async (args) => {
  const brief = str(args, "brief");
  if (!brief) fail("missing 'brief'");

  const includeFrames = bool(args, "include_frames") ?? false;
  let imagePaths = Array.isArray(args.image_paths)
    ? (args.image_paths.filter((path) => typeof path === "string") as string[])
    : [];

  // A review that asks for frames without naming any captures its own.
  if (includeFrames && imagePaths.length === 0) {
    imagePaths = await captureReviewFrames();
  }

  const report = await api.critiqueCut({
    brief,
    projectContext: buildCritiqueContext(),
    model: str(args, "model"),
    includeFrames,
    imagePaths: imagePaths.length > 0 ? imagePaths : undefined,
  });

  return {
    score: report.score,
    summary: report.summary,
    finding_count: report.findings.length,
    findings: report.findings.map((finding) => ({
      id: finding.id,
      area: finding.area,
      severity: finding.severity,
      evidence: finding.evidence,
      clip_ids: finding.clipIds,
      at: finding.at ? { start: finding.at.start, end: finding.at.end } : null,
      suggested_tool_calls: finding.suggestedToolCalls.map((step) => ({
        tool: step.tool,
        args: step.args as ToolArguments,
      })),
    })),
    artifacts: [
      {
        kind: "review",
        score: report.score,
        summary: report.summary,
        findings: report.findings.map((finding) => ({
          id: finding.id,
          area: finding.area,
          severity: finding.severity,
          evidence: finding.evidence,
          clipIds: finding.clipIds,
          ...(finding.at ? { at: { start: finding.at.start, end: finding.at.end } } : {}),
          suggestedToolCalls: finding.suggestedToolCalls.map((step) => ({
            tool: step.tool,
            args: step.args as ToolArguments,
          })),
        })),
      },
      // Show the stills the reviewer actually looked at.
      ...imagePaths.map((path, index) => ({
        kind: "image",
        path,
        caption: `Review frame ${index + 1} of ${imagePaths.length}`,
      })),
    ],
  };
};

/** Draft previews already rendered this session, keyed by render signature. */
const previewCache = new Map<
  string,
  { path: string; duration: number; timelineSignature: string }
>();

/**
 * Render a fast, low-resolution draft for review.
 *
 * The plan comes from the same segmentation helpers the real export uses, so a
 * preview never disagrees with the export about speed, keyframes, or levels. An
 * unchanged cut is served from the in-session cache instead of re-rendering.
 */
const renderPreview: ToolHandler = async (args) => {
  const project = currentProjectState();
  const quality = (str(args, "quality") ?? "draft") as "draft" | "high";
  const maxWidth = num(args, "max_width") ?? 640;
  const start = num(args, "start");
  const end = num(args, "end");
  if (start !== undefined && end !== undefined && end <= start) {
    fail("'end' must be greater than 'start'");
  }

  let plan: PreviewPlan;
  try {
    plan = buildPreviewPlan(project, {
      start,
      end,
      maxWidth,
      quality,
      includeAudio: bool(args, "include_audio") ?? true,
    });
  } catch (error) {
    if (error instanceof EmptyPreviewError) fail(error.message);
    throw error;
  }

  const cachedPath = previewCache.get(plan.signature)?.path;
  const cachedDuration = previewCache.get(plan.signature)?.duration;
  const began = Date.now();
  let outputPath = cachedPath;
  let duration = cachedDuration;

  if (!outputPath || duration === undefined) {
    const dirs = await api.getAppDirs();
    outputPath = `${dirs.previews}/preview-${plan.signature}.mp4`;
    await api.exportTimeline(plan.segments, {
      outputPath,
      resolution: { width: plan.width, height: plan.height, fps: plan.fps },
      codec: "h264",
      bitrate: quality === "draft" ? "2M" : "6M",
      captions: plan.captions,
      audioClips: plan.audioClips,
    });
    duration = plan.duration;
    previewCache.set(plan.signature, {
      path: outputPath,
      duration,
      timelineSignature: plan.timelineSignature,
    });
  }

  // A single return shape keeps the result inside the manifest's JSON value
  // union (an optional number would widen to `undefined`).
  return {
    output_path: outputPath,
    cached: cachedPath !== undefined,
    duration_sec: round(duration),
    wall_clock_sec: round((Date.now() - began) / 1000),
    width: plan.width,
    height: plan.height,
    range: { start: round(plan.range.start), end: round(plan.range.end) },
    segments: plan.segments.length,
    artifacts: [
      {
        kind: "video",
        path: outputPath,
        caption: previewCaption(plan),
        durationSec: round(duration),
        startSec: round(plan.range.start),
        signature: plan.timelineSignature,
      },
    ],
  };
};

function previewCaption(plan: PreviewPlan): string {
  const from = plan.range.start > 0 ? ` from ${plan.range.start.toFixed(1)}s` : "";
  const size = `${plan.width}×${plan.height}`;
  return `Draft preview${from} · ${plan.duration.toFixed(1)}s · ${size}`;
}

const undo: ToolHandler = () => {
  if (!store().canUndo) fail("nothing to undo");
  store().undo();
  return { undone: true, can_undo: store().canUndo, can_redo: store().canRedo };
};

const redo: ToolHandler = () => {
  if (!store().canRedo) fail("nothing to redo");
  store().redo();
  return { redone: true, can_undo: store().canUndo, can_redo: store().canRedo };
};

async function confirmPaidAction(context: ToolContext, message: string): Promise<void> {
  if (!context.confirm) return;
  const approved = await context.confirm(message);
  if (!approved) fail("cancelled by the user");
}

const generateVideoWithFal: ToolHandler = async (args, context) => {
  const fal = context.fal;
  if (!fal?.enabled) fail("fal.ai generation is disabled. Enable it in Settings.");
  const prompt = str(args, "prompt");
  if (!prompt) fail("missing 'prompt'");
  const enhancedPrompt = prompt + referenceContextFor(args.reference_asset_ids);

  const mode = (str(args, "mode") ?? "text_to_video") as "text_to_video" | "image_to_video";
  let imagePath = str(args, "image_path");
  if (!imagePath && mode === "image_to_video") {
    const asset = requireAsset(str(args, "image_asset_id"));
    imagePath = asset.path;
  }
  if (mode === "image_to_video" && !imagePath) {
    fail("image_to_video requires 'image_path' or 'image_asset_id'");
  }

  const duration = num(args, "duration") ?? fal.defaultDuration;
  await confirmPaidAction(
    context,
    `Generate a ${duration}s video with fal.ai? This consumes fal.ai credits.`,
  );

  const outputPath = await api.generateFalVideo({
    prompt: enhancedPrompt,
    mode,
    duration,
    aspectRatio: str(args, "aspect_ratio"),
    imagePath,
    enhancePrompt: bool(args, "enhance_prompt") ?? fal.enhancePrompt,
    model: str(args, "model") ?? fal.videoModel,
  });

  const asset = await importMediaPath(outputPath);
  store().addAsset(asset);

  let clip: ToolArgumentValue = null;
  if (bool(args, "add_to_timeline")) {
    const trackId = defaultTrackId(asset);
    store().addClipToTrack(trackId, {
      assetId: asset.id,
      startTime: store().playheadPosition,
      duration: asset.duration,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
    });
    clip = { track_id: trackId, start_time: round(store().playheadPosition) };
  }

  return {
    path: outputPath,
    asset_id: asset.id,
    name: asset.name,
    model: str(args, "model") ?? fal.videoModel,
    clip,
  };
};

const generateImageWithFal: ToolHandler = async (args, context) => {
  const fal = context.fal;
  if (!fal?.enabled) fail("fal.ai generation is disabled. Enable it in Settings.");
  const prompt = str(args, "prompt");
  if (!prompt) fail("missing 'prompt'");
  const enhancedPrompt = prompt + referenceContextFor(args.reference_asset_ids);

  await confirmPaidAction(context, "Generate an image with fal.ai? This consumes fal.ai credits.");

  const outputPath = await api.generateFalImage({
    prompt: enhancedPrompt,
    aspectRatio: str(args, "aspect_ratio"),
    enhancePrompt: bool(args, "enhance_prompt") ?? fal.enhancePrompt,
    model: str(args, "model") ?? fal.imageModel,
  });

  const asset = await importMediaPath(outputPath);
  store().addAsset(asset);
  return { path: outputPath, asset_id: asset.id, name: asset.name };
};

// ---------------------------------------------------------------------------
// Voice cloning + replacement, captions, mix, references, tracks, grouping
// ---------------------------------------------------------------------------

const cloneVoice: ToolHandler = async (args) => {
  const name = str(args, "name");
  if (!name) fail("missing 'name'");
  const raw = args.sample_paths;
  const samplePaths = Array.isArray(raw)
    ? raw.filter((value): value is string => typeof value === "string" && value.length > 0)
    : [];
  if (samplePaths.length === 0) {
    fail("provide at least one audio sample path in 'sample_paths'");
  }

  const voice = await api.cloneElevenLabsVoice({
    name,
    description: str(args, "description"),
    samplePaths,
  });
  return {
    voice_id: voice.voiceId,
    name: voice.name,
    category: voice.category ?? "cloned",
    hint: "Use this voice with generate_voiceover or replace_clip_voice.",
  };
};

const deleteVoice: ToolHandler = async (args) => {
  const voiceId = str(args, "voice_id");
  if (!voiceId) fail("missing 'voice_id'");
  await api.deleteElevenLabsVoice(voiceId);
  return { deleted_voice_id: voiceId };
};

const replaceClipVoice: ToolHandler = async (args) => {
  const { clip, track } = requireClip(str(args, "clip_id"));
  const asset = requireAsset(clip.assetId);
  if (!asset.path) fail(`asset '${asset.name}' has no file on disk`);
  if (asset.type === "image" || asset.type === "text") {
    fail(`clip '${clip.id}' has no audio to replace`);
  }

  const result = await api.replaceClipVoice({
    sourcePath: asset.path,
    offset: clip.offset,
    duration: clip.duration,
    voice: str(args, "voice"),
    modelId: str(args, "model_id"),
    stability: num(args, "stability"),
    similarityBoost: num(args, "similarity_boost"),
    style: num(args, "style"),
    useVoiceSettings: bool(args, "use_voice_settings") ?? true,
    removeBackgroundNoise: bool(args, "remove_background_noise") ?? true,
  });

  const replacementAsset = await importMediaPath(result.path);
  store().addAsset(replacementAsset);
  store().replaceClipVoice(clip.id, {
    assetId: replacementAsset.id,
    voiceId: result.voiceId,
    voiceName: result.voiceName,
    duration: result.duration,
  });

  const updated = findClip(clip.id)?.clip;
  return {
    source_clip_id: clip.id,
    source_track_id: track.id,
    replacement_asset_id: replacementAsset.id,
    replacement_audio_clip_id: updated?.voiceReplacement?.audioClipId ?? null,
    voice_id: result.voiceId,
    voice_name: result.voiceName,
    path: result.path,
    duration: round(result.duration),
    note: "The original clip audio is muted and the replacement is grouped with it.",
  };
};

const setMasterVolume: ToolHandler = (args) => {
  const volume = num(args, "volume");
  if (volume === undefined) fail("missing 'volume'");
  store().updateMasterVolume(volume);
  return { master_volume: volume };
};

const setCaptions: ToolHandler = (args) => {
  const raw = args.captions;
  if (!Array.isArray(raw)) fail("'captions' must be an array");

  const captions = raw
    .filter(
      (entry): entry is Record<string, ToolArgumentValue> =>
        typeof entry === "object" && entry !== null && !Array.isArray(entry),
    )
    .map((entry) => {
      const start = typeof entry.start_time === "number" ? entry.start_time : undefined;
      const end = typeof entry.end_time === "number" ? entry.end_time : undefined;
      const text = typeof entry.text === "string" ? entry.text.trim() : undefined;
      if (start === undefined || end === undefined || !text) {
        fail("each caption needs numeric start_time and end_time and non-empty text");
      }
      if (end <= start) fail("caption end_time must be greater than start_time");
      const style =
        typeof entry.style === "object" && entry.style !== null && !Array.isArray(entry.style)
          ? (entry.style as Record<string, unknown>)
          : undefined;
      return { start, end, text, style };
    });

  const mode = str(args, "mode") ?? "replace";
  if (mode === "replace") {
    store().clearCaptions();
    if (captions.length > 0) store().addCaptions(captions);
  } else if (mode === "append") {
    store().addCaptions(captions);
  } else {
    fail("mode must be 'replace' or 'append'");
  }

  return {
    mode,
    count: captions.length,
    total_captions: store().captions.length,
  };
};

const removeBackground: ToolHandler = async (args) => {
  const clipId = str(args, "clip_id");
  const assetId = str(args, "asset_id");
  let asset: MediaAsset;
  let clip: Clip | undefined;
  if (clipId) {
    const found = requireClip(clipId);
    clip = found.clip;
    asset = requireAsset(found.clip.assetId);
  } else {
    asset = requireAsset(assetId);
  }
  if (asset.type !== "video") fail(`asset '${asset.name}' is not a video`);
  if (!asset.path) fail(`asset '${asset.name}' has no file on disk`);

  const outputPath =
    str(args, "output_path") ?? `${asset.path.replace(/\.[^.]+$/, "")}_nogreen.webm`;
  const method = await api.removeBackground(asset.path, outputPath);
  const newAsset = await importMediaPath(outputPath);
  store().addAsset(newAsset);

  const replaceClip = bool(args, "replace_clip") ?? true;
  if (clip && replaceClip) {
    store().updateClip(clip.id, { assetId: newAsset.id });
  }

  return {
    path: outputPath,
    asset_id: newAsset.id,
    method,
    replaced_clip_id: clip && replaceClip ? clip.id : null,
  };
};

const addReference: ToolHandler = async (args) => {
  const description = str(args, "description");
  if (!description) fail("missing 'description'");
  const kind = (str(args, "kind") ?? "style") as "style" | "image" | "video";
  const reference = await api.addReferenceAsset({
    name: str(args, "name"),
    description,
    kind,
    sourcePath: str(args, "path"),
  });
  store().addReference(reference);
  return {
    reference_id: reference.id,
    name: reference.name ?? null,
    kind: reference.kind,
    description: reference.description,
    path: reference.path ?? null,
  };
};

const removeReference: ToolHandler = async (args) => {
  const id = str(args, "id");
  if (!id) fail("missing 'id'");
  try {
    await api.removeReferenceAsset(id);
  } catch {
    // The entry may only live in project state; remove it there anyway.
  }
  store().removeReference(id);
  return { removed_reference_id: id };
};

const updateReference: ToolHandler = (args) => {
  const id = str(args, "id");
  if (!id) fail("missing 'id'");
  const patch: Partial<{
    name: string;
    kind: "style" | "image" | "video";
    description: string;
  }> = {};
  const name = str(args, "name");
  if (name !== undefined) patch.name = name;
  const kind = str(args, "kind");
  if (kind === "style" || kind === "image" || kind === "video") patch.kind = kind;
  const description = str(args, "description");
  if (description !== undefined) patch.description = description;
  if (Object.keys(patch).length === 0) {
    fail("provide at least one of: name, kind, description");
  }
  store().updateReference(id, patch);
  return { reference_id: id, updated: Object.keys(patch) };
};

const listFalModels: ToolHandler = async () => {
  const models = await api.listFalModels();
  const list = Array.isArray(models) ? models : [];
  return {
    count: list.length,
    models: list.map((model) => ({ id: model.id, name: model.name })),
  };
};

const addTrack: ToolHandler = (args) => {
  const type = str(args, "type");
  if (type !== "video" && type !== "audio") fail("type must be 'video' or 'audio'");
  const before = new Set(store().timeline.tracks.map((track) => track.id));
  store().addTrack(type);
  const added = store().timeline.tracks.find((track) => !before.has(track.id));
  return { track_id: added?.id ?? null, type };
};

const removeTrack: ToolHandler = (args) => {
  const trackId = str(args, "track_id");
  if (!trackId) fail("missing 'track_id'");
  if (!store().timeline.tracks.some((track) => track.id === trackId)) {
    fail(`track '${trackId}' does not exist`);
  }
  store().removeTrack(trackId);
  return { removed_track_id: trackId };
};

const groupClips: ToolHandler = (args) => {
  const raw = args.clip_ids;
  const clipIds = Array.isArray(raw)
    ? raw.filter((value): value is string => typeof value === "string")
    : [];
  if (clipIds.length < 2) fail("provide at least two clip ids in 'clip_ids'");
  for (const id of clipIds) {
    if (!findClip(id)) fail(`clip '${id}' was not found on the timeline`);
  }
  store().clearSelection();
  for (const id of clipIds) store().selectClip(id, true);
  store().groupSelected();
  const groupId = findClip(clipIds[0])?.clip.groupId ?? null;
  return { group_id: groupId, clip_ids: clipIds };
};

const ungroupClips: ToolHandler = (args) => {
  const groupId = str(args, "group_id");
  if (!groupId) fail("missing 'group_id'");
  store().ungroup(groupId);
  return { ungrouped: groupId };
};

const applyAudioPreset: ToolHandler = (args) => {
  const { clip } = requireClip(str(args, "clip_id"));
  const preset = str(args, "preset");
  const presets = {
    fade_in: "fadeIn",
    fade_out: "fadeOut",
    normalize: "normalize",
  } as const;
  const mapped = preset ? presets[preset as keyof typeof presets] : undefined;
  if (!mapped) fail("preset must be one of: fade_in, fade_out, normalize");
  store().applyClipAudioPreset(clip.id, mapped);
  return { clip_id: clip.id, preset: mapped };
};

const cancelExport: ToolHandler = async () => {
  await api.cancelExport();
  return { cancelled: true };
};

const importSticker: ToolHandler = async (args) => {
  const path = str(args, "path");
  if (!path) fail("missing 'path'");
  const managedPath = await api.importStickerFile(path);
  return { path: managedPath };
};

const deleteSticker: ToolHandler = async (args) => {
  const path = str(args, "path");
  if (!path) fail("missing 'path'");
  await api.deleteStickerFile(path);
  return { deleted: path };
};

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export const TOOL_HANDLERS: Record<string, ToolHandler> = {
  get_project_state: getProjectState,
  get_timeline_summary: getTimelineSummary,
  list_assets: listAssets,
  list_references: listReferences,
  get_app_dirs: getAppDirs,
  list_media_pool: listMediaPool,
  get_media_metadata: getMediaMetadata,
  get_environment_status: getEnvironmentStatus,
  list_templates: listTemplates,
  list_motion_graphics: listMotionGraphics,
  render_motion_graphic: renderMotionGraphic,
  render_captions: renderCaptions,
  render_composition: renderComposition,
  list_stickers: listStickers,
  list_voices: listVoices,
  search_transcripts: searchTranscripts,
  generate_captions: generateCaptions,
  get_transcript: getTranscript,
  build_cut_from_transcript: buildCutFromTranscript,
  remove_transcript_segments: removeTranscriptSegments,
  delete_transcript_range: deleteTranscriptRange,
  reorder_transcript_segments: reorderTranscriptSegments,
  dub_transcript: dubTranscript,
  suggest_cuts: suggestCuts,
  analyze_color: analyzeColor,
  detect_beats: detectBeats,
  analyze_scenes: analyzeScenes,
  auto_color: autoColor,
  match_color: matchColor,
  upscale_asset: upscaleAsset,
  smart_broll: smartBroll,
  add_asset: addAsset,
  add_clip: addClip,
  add_text_clip: addTextClip,
  add_sticker: addSticker,
  apply_template: applyTemplateTool,
  move_clip: moveClip,
  trim_clip: trimClip,
  split_clip: splitClipTool,
  duplicate_clip: duplicateClip,
  remove_clip: removeClipTool,
  set_clip_properties: setClipProperties,
  adjust_selected_clip: adjustSelectedClip,
  add_keyframe: addKeyframe,
  remove_keyframe: removeKeyframe,
  add_transition: addTransition,
  set_track_state: setTrackState,
  set_playhead: setPlayhead,
  set_project_settings: setProjectSettings,
  save_project: saveProject,
  export_timeline: exportTimeline,
  render_preview: renderPreview,
  critique_cut: critiqueCut,
  generate_pacing_plan: generatePacingPlanTool,
  beat_match: beatMatchTool,
  get_timeline_map: getTimelineMap,
  capture_frame: captureFrameTool,
  contact_sheet: contactSheetTool,
  probe_clip_frames: probeClipFrames,
  apply_transcript_edit: applyTranscriptEdit,
  undo,
  redo,
  generate_video_with_fal: generateVideoWithFal,
  generate_image_with_fal: generateImageWithFal,
  generate_voiceover: generateVoiceover,
  clone_voice: cloneVoice,
  delete_voice: deleteVoice,
  replace_clip_voice: replaceClipVoice,
  set_master_volume: setMasterVolume,
  set_captions: setCaptions,
  remove_background: removeBackground,
  add_reference: addReference,
  remove_reference: removeReference,
  update_reference: updateReference,
  list_fal_models: listFalModels,
  add_track: addTrack,
  remove_track: removeTrack,
  group_clips: groupClips,
  ungroup_clips: ungroupClips,
  apply_audio_preset: applyAudioPreset,
  cancel_export: cancelExport,
  import_sticker: importSticker,
  delete_sticker: deleteSticker,
};

/**
 * Execute a tool call: validate against the shared manifest, dispatch to its
 * handler, and normalise the outcome into a JSON-serialisable result.
 */
export async function executeTool(
  name: string,
  rawArgs: unknown,
  context: ToolContext = {},
): Promise<ToolOutcome> {
  if (!isKnownTool(name)) {
    return {
      ok: false,
      error: `unknown tool '${name}'. Known tools: ${toolNames().join(", ")}`,
    };
  }

  const validation = validateToolArguments(name, rawArgs);
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  const handler = TOOL_HANDLERS[name];
  if (!handler) {
    return { ok: false, error: `tool '${name}' is declared but has no handler in this build` };
  }

  const actor: EditActor = context.actor ?? "user";
  // Snapshotting is only worth it for tools that can touch clips.
  const tracksEdits =
    !(findTool(name)?.readOnly ?? true) && !NON_EDITING_TOOLS.has(name);
  const before = tracksEdits ? snapshotClips() : null;

  try {
    // `runWithActorAsync` is what lets the store attribute an undo triggered by
    // a Director turn to the Director instead of the user.
    const result = await runWithActorAsync(actor, () => Promise.resolve(handler(validation.args, context)));
    if (before) recordIfChanged(name, validation.args, before, actor);
    return { ok: true, result: (result ?? { ok: true }) as ToolArgumentValue };
  } catch (error) {
    // A failed tool can still have changed the timeline (a partial batch edit),
    // so the diff is recorded either way.
    if (before) recordIfChanged(name, validation.args, before, actor);
    if (error instanceof ToolFailure) {
      return { ok: false, error: error.message };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Names that are declared in the manifest but missing a handler (test guard). */
export function missingHandlers(): string[] {
  return toolNames().filter((name) => !(name in TOOL_HANDLERS));
}
