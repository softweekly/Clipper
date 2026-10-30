import {
  beginHistoryTransaction,
  endHistoryTransaction,
  useProjectStore,
} from "../store/projectStore";
import { api } from "./api";
import { importMediaPath } from "./mediaImport";
import { projectService } from "./projectService";
import { insertImageOverlay, pickOverlayTrackId } from "../lib/timelinePlacement";
import { applyTemplate } from "./libraryActions";
import { TEMPLATE_CATALOG, findTemplate } from "../lib/templatesCatalog";
import { buildAudioMixClips, buildRenderSegments } from "../lib/renderSegments";
import {
  buildSourceWindows,
  findTranscriptMatches,
  intersectWindows,
} from "../lib/transcriptSearch";
import {
  isKnownTool,
  toolNames,
  validateToolArguments,
  type ToolArgumentValue,
  type ToolArguments,
} from "../lib/toolSchema";
import type {
  Clip,
  TranscriptionSegment,
  Effect,
  Keyframe,
  MediaAsset,
  ProjectState,
  Track,
  Transition,
} from "../types/project";

/** Raised by handlers to produce a clean, user-facing failure. */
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

const store = () => useProjectStore.getState();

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
  const speed = clip.speed ?? 1;
  if (!asset || asset.duration <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(0.05, (asset.duration - clip.offset) / speed);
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

  const added: ToolArgumentValue[] = [];
  beginHistoryTransaction("transcript:build-cut");
  try {
    if (replaceTrack) {
      for (const clip of [...track.clips]) store().removeClip(clip.id);
    }

    let cursor = startTime;
    for (const window of windows) {
      const duration = window.end - window.start;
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
        matches: window.matchCount,
      });
      cursor += duration;
    }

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

  const affected = allClips().filter(
    ({ track, clip }) => clip.assetId === asset.id && !track.locked,
  );
  if (affected.length === 0) {
    fail(`no unlocked timeline clips use "${asset.name}", so there is nothing to cut.`);
  }

  const trackIds = [...new Set(affected.map((entry) => entry.track.id))];
  let clipsRemoved = 0;
  let splits = 0;
  let rangesRemoved = 0;

  beginHistoryTransaction("transcript:remove");
  try {
    for (const entry of affected) {
      const { clip } = entry;
      const speed = clip.speed ?? 1;

      const ranges = intersectWindows(windows, clip.offset, clip.duration, speed)
        .map((window) => ({
          start: clip.startTime + (window.start - clip.offset) / speed,
          end: clip.startTime + (window.end - clip.offset) / speed,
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

  return {
    asset_id: asset.id,
    asset_name: asset.name,
    query,
    match_count: matches.length,
    windows: windows.length,
    ranges_removed: rangesRemoved,
    clips_removed: clipsRemoved,
    splits,
    tracks: trackIds,
    rippled: ripple,
    ...(rangesRemoved === 0
      ? {
          hint: "Matches were found but none fell inside a timeline clip. Add the asset to the timeline first.",
        }
      : {}),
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
      const speed = clip.speed ?? 1;
      // Map source times to timeline positions inside this clip.
      const times = cuts
        .map((cut) => clip.startTime + (cut.time - clip.offset) / speed)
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
  const speed = clip.speed ?? 1;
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
  const newOffset = Math.max(0, clip.offset + actualShift * speed);
  const newDuration = Math.max(MIN, clip.duration - actualShift);

  store().moveClip(clip.id, newStart);
  store().updateClip(clip.id, { offset: newOffset, duration: newDuration });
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
    prompt,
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

  await confirmPaidAction(context, "Generate an image with fal.ai? This consumes fal.ai credits.");

  const outputPath = await api.generateFalImage({
    prompt,
    aspectRatio: str(args, "aspect_ratio"),
    enhancePrompt: bool(args, "enhance_prompt") ?? fal.enhancePrompt,
    model: str(args, "model") ?? fal.imageModel,
  });

  const asset = await importMediaPath(outputPath);
  store().addAsset(asset);
  return { path: outputPath, asset_id: asset.id, name: asset.name };
};

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export const TOOL_HANDLERS: Record<string, ToolHandler> = {
  get_project_state: getProjectState,
  get_timeline_summary: getTimelineSummary,
  list_assets: listAssets,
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
  suggest_cuts: suggestCuts,
  analyze_color: analyzeColor,
  auto_color: autoColor,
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
  undo,
  redo,
  generate_video_with_fal: generateVideoWithFal,
  generate_image_with_fal: generateImageWithFal,
  generate_voiceover: generateVoiceover,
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

  try {
    const result = await handler(validation.args, context);
    return { ok: true, result: (result ?? { ok: true }) as ToolArgumentValue };
  } catch (error) {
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
