import React, { useState, useEffect, useCallback } from "react";
import { MediaBin } from "./components/MediaBin";
import { FilmoraTimeline } from "./components/FilmoraTimeline";
import { DualViewer } from "./components/DualViewer";
import { EditorToolbar } from "./components/EditorToolbar";
import { SettingsModal, type AiSettings } from "./components/SettingsModal";
import { EffectsPanel } from "./components/EffectsPanel";
import { RecordingPanel } from "./components/RecordingPanel";
import { TransitionsPanel } from "./components/TransitionsPanel";
import { TitlesLibrary } from "./components/TitlesLibrary";
import { AudioLibrary } from "./components/AudioLibrary";
import { FiltersLibrary } from "./components/FiltersLibrary";
import { StickersLibrary } from "./components/StickersLibrary";
import { TemplatesLibrary } from "./components/TemplatesLibrary";
import { AiChat } from "./components/AiChat";
import { AudioMixer } from "./components/AudioMixer";
import { ExportDialog } from "./components/ExportDialog";
import { RenderQueuePanel } from "./components/RenderQueuePanel";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { RenderSegment } from "./services/api";
import { api } from "./services/api";
import { importMediaPath } from "./services/mediaImport";
import { ensureProxies, type PreviewQuality } from "./services/proxies";
import { buildRenderSegments } from "./lib/renderSegments";
import { projectService } from "./services/projectService";
import { useProjectStore } from "./store/projectStore";
import type { MediaAsset, ProjectState } from "./types/project";
import {
  Film,
  Music,
  Type,
  Wand2,
  Sparkles,
  Image,
  Clapperboard,
  Settings,
  Download,
  Layers,
  MessageSquare,
  Save,
  FolderOpen,
  Monitor,
  Volume2,
} from "lucide-react";

type TopTab = "media" | "audio" | "titles" | "transitions" | "effects" | "filters" | "stickers" | "templates" | "record";

export const App: React.FC = () => {
  const [activeTopTab, setActiveTopTab] = useState<TopTab>("media");
  const [viewerMode, setViewerMode] = useState<"single" | "dual">("single");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false);
  const [isMixerOpen, setIsMixerOpen] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [aiSettings, setAiSettings] = useState<AiSettings>(() => {
    try {
      const raw = localStorage.getItem("clipper-ai-settings");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AiSettings>;
        return {
          provider: parsed.provider ?? "ollama",
          baseUrl: parsed.baseUrl ?? "http://localhost:11434",
          apiKey: parsed.apiKey ?? null,
          model: parsed.model ?? "llama3.2",
          ollamaUrl: parsed.ollamaUrl ?? parsed.baseUrl ?? "http://localhost:11434",
          falEnabled: parsed.falEnabled ?? false,
          falModel: parsed.falModel ?? "fal-ai/luma-dream-machine",
          falImageModel: parsed.falImageModel ?? "fal-ai/flux/dev",
          falImageToVideoModel: parsed.falImageToVideoModel ?? "fal-ai/luma-dream-machine",
          falEnhancePrompt: parsed.falEnhancePrompt ?? true,
          falDefaultDuration: parsed.falDefaultDuration ?? 5,
        };
      }
    } catch {
      // Ignore parse errors.
    }
    return {
      provider: "ollama",
      baseUrl: "http://localhost:11434",
      apiKey: null,
      model: "llama3.2",
      ollamaUrl: "http://localhost:11434",
      falEnabled: false,
      falModel: "fal-ai/luma-dream-machine",
      falImageModel: "fal-ai/flux/dev",
      falImageToVideoModel: "fal-ai/luma-dream-machine",
      falEnhancePrompt: true,
      falDefaultDuration: 5,
    };
  });

  // Sync AI provider config to the Tauri backend whenever settings change.
  useEffect(() => {
    void api.setAiProviderConfig({
      provider: aiSettings.provider,
      baseUrl: aiSettings.baseUrl,
      apiKey: aiSettings.apiKey,
      model: aiSettings.model,
    });
  }, [aiSettings.provider, aiSettings.baseUrl, aiSettings.apiKey, aiSettings.model]);

  const [recentProjects, setRecentProjects] = useState<string[]>([]);
  const [showRecent, setShowRecent] = useState(false);
  const [previewQuality, setPreviewQuality] = useState<PreviewQuality>("auto");
  const [encoder, setEncoder] = useState<string | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [gridEnabled, setGridEnabled] = useState(true);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isRenderQueueOpen, setIsRenderQueueOpen] = useState(false);
  const [exportSegments, setExportSegments] = useState<RenderSegment[]>([]);

  const {
    timeline,
    playheadPosition,
    addAsset,
    addClipToTrack,
    addCaptions,
    mediaBin,
    resolution,
    name,
    loadProject: loadProjectState,
    undo,
    redo,
    captions,
    transitions,
    updateAsset,
  } = useProjectStore();

  // Report the encoder FFmpeg would actually pick, instead of a hardcoded label.
  useEffect(() => {
    let cancelled = false;
    void api
      .detectHwEncoders()
      .then((encoders) => {
        if (cancelled) return;
        const list = Array.isArray(encoders) ? encoders : [];
        setEncoder(list[0] ?? "libx264");
      })
      .catch(() => {
        if (!cancelled) setEncoder("libx264");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced MCP state sync. Serialising the whole project on every playhead-
  // adjacent edit is expensive for large projects, so coalesce bursts of edits.
  useEffect(() => {
    const timer = setTimeout(() => {
      const state: ProjectState = {
        id: "project-1",
        name,
        resolution,
        timeline,
        mediaBin,
        captions,
        transitions,
        masterVolume: 1,
      };
      void invoke("sync_mcp_state", { state: JSON.stringify(state) }).catch((error: unknown) => {
        // MCP bridge is best-effort; don't spam the user.
        console.error("MCP state sync failed", error);
      });
    }, 400);

    return () => clearTimeout(timer);
  }, [timeline, mediaBin, captions, transitions, resolution, name]);

  // Generate edit proxies for heavy (4K+) sources in the background so the
  // preview stays responsive without manual "Proxy" clicks.
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void ensureProxies({ mediaBin, updateAsset }).then((generated) => {
        if (!cancelled && generated > 0) {
          console.info(`Generated ${generated} preview proxy file(s).`);
        }
      });
    }, 1500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mediaBin, updateAsset]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    void (async () => {
      unlisten = await listen<{
        id: number;
        tool: string;
        args: Record<string, unknown>;
      }>("mcp:tool-request", async (event) => {
        if (cancelled) return;
        const { id, tool, args } = event.payload;
        let result: Record<string, unknown> | unknown;

        try {
          switch (tool) {
            case "get_media_metadata": {
              const path = String(args.path ?? "");
              result = await api.fetchMediaMetadata(path);
              break;
            }
            case "add_asset": {
              const path = String(args.path ?? "");
              const asset = await importMediaPath(path);
              addAsset(asset);
              result = { asset_id: asset.id, name: asset.name, duration: asset.duration };
              break;
            }
            case "add_clip": {
              const assetId = String(args.asset_id ?? "");
              const startTime = Number(args.start_time ?? 0);
              const duration = Number(args.duration ?? 5);
              const offset = Number(args.offset ?? 0);
              const videoTrack = timeline.tracks.find((t) => t.type === "video");
              if (!videoTrack) throw new Error("No video track available");
              addClipToTrack(videoTrack.id, {
                assetId,
                startTime,
                duration,
                offset,
                layer: 0,
                effects: [],
                opacity: 1,
                volume: 1,
                transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
                keyframes: {},
              });
              result = { added: true };
              break;
            }
            case "export_video": {
              const outputPath = String(args.output_path ?? "");
              const segments = buildRenderSegments(timeline.tracks, mediaBin, transitions);
              if (segments.length === 0) throw new Error("No timeline content to export");
              await api.exportTimeline(segments, {
                outputPath,
                resolution,
                captions,
              });
              result = { output_path: outputPath };
              break;
            }
            case "generate_captions": {
              const path = String(args.path ?? "");
              const segments = await api.generateCaptions(path);
              addCaptions(segments);
              result = { segments };
              break;
            }
            default:
              throw new Error(`Unsupported MCP tool: ${tool}`);
          }
        } catch (e) {
          result = { error: e instanceof Error ? e.message : String(e) };
        }

        try {
          await invoke("mcp_action_response", { id, result });
        } catch (e) {
          console.error("MCP action response failed", e);
        }
      });
    })();

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, [
    addAsset,
    addClipToTrack,
    addCaptions,
    timeline,
    mediaBin,
    transitions,
    captions,
    resolution,
  ]);

  // Autosave every 60 seconds when the project has content.
  useEffect(() => {
    const hasContent = timeline.tracks.some((t) => t.clips.length > 0) || mediaBin.length > 0;
    if (!hasContent) return;

    const id = setInterval(() => {
      const state: ProjectState = {
        id: "project-1",
        name,
        resolution,
        timeline,
        mediaBin,
        captions,
        transitions,
        masterVolume: 1,
      };
      void projectService.autosave(state);
    }, 60000);

    return () => clearInterval(id);
  }, [timeline, mediaBin, resolution, name, captions]);

  const handleImport = useCallback((assets: MediaAsset[]) => {
    for (const asset of assets) {
      addAsset(asset);
    }
  }, [addAsset]);

  const handlePlayPause = () => {
    setIsPlaying((p) => !p);
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        undo();
      } else if (e.ctrlKey && (e.key === "y" || e.key === "Y")) {
        e.preventDefault();
        redo();
      } else if (e.key === " ") {
        e.preventDefault();
        handlePlayPause();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [undo, redo, handlePlayPause]);

  const handleExport = () => {
    const segments = buildRenderSegments(timeline.tracks, mediaBin, transitions);

    if (segments.length === 0) {
      alert("No clips on the timeline to export.");
      return;
    }

    setExportSegments(segments);
    setIsExportOpen(true);
  };

  const handleSave = async () => {
    try {
      const state: ProjectState = {
        id: "project-1",
        name,
        resolution,
        timeline,
        mediaBin,
        captions,
        transitions,
        masterVolume: 1,
      };
      await projectService.saveProject(state);
    } catch (e) {
      alert("Save failed: " + e);
    }
  };

  const handleLoad = async () => {
    try {
      const state = await projectService.loadProject();
      if (state) {
        loadProjectState(state);
        setRecentProjects(projectService.getRecentProjects());
      }
    } catch (e) {
      alert("Load failed: " + e);
    }
  };

  const handleLoadRecent = async (path: string) => {
    try {
      const state = await projectService.loadProjectAtPath(path);
      if (state) {
        loadProjectState(state);
        setRecentProjects(projectService.getRecentProjects());
      }
    } catch (e) {
      alert("Load failed: " + e);
    }
  };

  const topTabs: { id: TopTab; label: string; icon: React.ElementType }[] = [
    { id: "media", label: "Media", icon: Film },
    { id: "audio", label: "Audio", icon: Music },
    { id: "titles", label: "Titles", icon: Type },
    { id: "transitions", label: "Transitions", icon: Wand2 },
    { id: "effects", label: "Effects", icon: Sparkles },
    { id: "filters", label: "Filters", icon: Image },
    { id: "stickers", label: "Stickers", icon: Clapperboard },
    { id: "templates", label: "Templates", icon: Layers },
    { id: "record", label: "Record", icon: Monitor },
  ];

  return (
    <div
      data-testid="app-container"
      className="h-screen w-screen bg-[#0a0a0a] text-white flex flex-col overflow-hidden font-sans select-none"
    >
      {/* Top bar: menu + tabs + actions */}
      <header className="h-[58px] bg-[#121212] border-b border-[#222] flex flex-col z-20">
        {/* Menu row */}
        <div className="h-6 flex items-center px-3 justify-between border-b border-[#1a1a1a]">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5">
              <div className="w-5 h-5 bg-gradient-to-br from-[#1a7a4a] to-[#0f4a2a] rounded-sm rotate-45" />
              <span className="font-bold text-sm tracking-tight text-[#eee]">CLIPPER</span>
            </div>
            <button
              onClick={() => setIsMixerOpen(!isMixerOpen)}
              className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium transition ml-4 ${
                isMixerOpen ? "bg-[#1a3a5a] text-blue-300" : "text-[#aaa] hover:text-white hover:bg-[#222]"
              }`}
            >
              <Volume2 size={12} />
              Mixer
            </button>
            <nav className="flex items-center gap-3 text-[10px] text-[#999] ml-2">
              <button className="hover:text-white">File</button>
              <button className="hover:text-white">Edit</button>
              <button className="hover:text-white">Tools</button>
              <button className="hover:text-white">View</button>
              <button className="hover:text-white">Help</button>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setIsAiPanelOpen(!isAiPanelOpen)}
              className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium transition ${
                isAiPanelOpen ? "bg-[#1a3a5a] text-blue-300" : "text-[#aaa] hover:text-white hover:bg-[#222]"
              }`}
            >
              <MessageSquare size={12} />
              AI Director
            </button>
            <button
              onClick={handleSave}
              className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium text-[#aaa] hover:text-white hover:bg-[#222] transition"
              title="Save Project"
            >
              <Save size={12} />
              Save
            </button>
            <button
              onClick={handleLoad}
              className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium text-[#aaa] hover:text-white hover:bg-[#222] transition"
              title="Load Project"
            >
              <FolderOpen size={12} />
              Open
            </button>
            {recentProjects.length > 0 && (
              <div className="relative">
                <button
                  onClick={() => setShowRecent(!showRecent)}
                  className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium text-[#aaa] hover:text-white hover:bg-[#222] transition"
                >
                  Recent
                </button>
                {showRecent && (
                  <div className="absolute right-0 top-7 w-56 bg-[#1a1a1a] border border-[#333] rounded shadow-lg z-50 py-1">
                    {recentProjects.map((path) => (
                      <button
                        key={path}
                        onClick={() => {
                          void handleLoadRecent(path);
                          setShowRecent(false);
                        }}
                        className="w-full text-left px-3 py-1.5 text-[10px] text-[#ccc] hover:bg-[#2a2a2a] truncate"
                        title={path}
                      >
                        {path.split(/[\\/]/).pop() || path}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <button
              onClick={() => setIsRenderQueueOpen(true)}
              className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium text-[#aaa] hover:text-white hover:bg-[#222] transition"
              title="Render Queue"
            >
              <Film size={12} />
              Queue
            </button>
            <button
              onClick={() => setIsSettingsOpen(true)}
              className="p-1 rounded text-[#aaa] hover:text-white hover:bg-[#222] transition"
              title="Settings"
            >
              <Settings size={14} />
            </button>
            <button
              data-testid="export-button"
              onClick={handleExport}
              className="bg-[#00c853] hover:bg-[#00e060] text-black text-xs font-bold px-4 py-1 rounded flex items-center gap-1.5 transition"
            >
              <Download size={14} />
              Export
            </button>
          </div>
        </div>

        {/* Resource tabs row */}
        <div className="h-[34px] flex items-center px-2 gap-1">
          {topTabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTopTab(tab.id)}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-[11px] font-medium transition ${
                activeTopTab === tab.id
                  ? "bg-[#1f1f1f] text-white"
                  : "text-[#999] hover:text-white hover:bg-[#1a1a1a]"
              }`}
            >
              <tab.icon size={13} />
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main workspace */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left source panel */}
        <aside
          data-testid="source-panel"
          className="flex-shrink-0 w-72 bg-[#121212] border-r border-[#222] transition-all duration-200"
        >
          {activeTopTab === "media" && (
            <MediaBin
              onImport={handleImport}
              onSelectAsset={setSelectedAssetId}
              onOpenRecord={() => setActiveTopTab("record")}
            />
          )}
          {activeTopTab === "audio" && <AudioLibrary selectedClipId={selectedClipId} />}
          {activeTopTab === "titles" && <TitlesLibrary />}
          {activeTopTab === "transitions" && <TransitionsPanel />}
          {activeTopTab === "effects" && <EffectsPanel selectedClipId={selectedClipId} />}
          {activeTopTab === "filters" && <FiltersLibrary selectedClipId={selectedClipId} />}
          {activeTopTab === "stickers" && <StickersLibrary />}
          {activeTopTab === "templates" && <TemplatesLibrary />}
          {activeTopTab === "record" && <RecordingPanel />}
        </aside>

        {/* Center preview + timeline */}
        <div className="flex-1 flex flex-col overflow-hidden bg-[#0a0a0a]">
          <DualViewer
            viewerMode={viewerMode}
            onToggleViewerMode={() => setViewerMode((m) => (m === "single" ? "dual" : "single"))}
            selectedAssetId={selectedAssetId}
            previewQuality={previewQuality}
            onPreviewQualityChange={setPreviewQuality}
            isPlaying={isPlaying}
            setIsPlaying={setIsPlaying}
            isLooping={isLooping}
            onToggleLoop={() => setIsLooping((l) => !l)}
          />

          {/* Timeline area */}
          <EditorToolbar
            selectedAssetId={selectedAssetId}
            onActiveTabChange={(tab) => setActiveTopTab(tab as TopTab)}
            snapEnabled={snapEnabled}
            onToggleSnap={() => setSnapEnabled((s) => !s)}
            gridEnabled={gridEnabled}
            onToggleGrid={() => setGridEnabled((g) => !g)}
            onZoomIn={() => setTimelineZoom((z) => Math.min(z * 1.25, 8))}
            onZoomOut={() => setTimelineZoom((z) => Math.max(z / 1.25, 0.25))}
            falEnabled={aiSettings.falEnabled}
            falImageToVideoModel={aiSettings.falImageToVideoModel}
            falDefaultDuration={aiSettings.falDefaultDuration}
            falEnhancePrompt={aiSettings.falEnhancePrompt}
          />

          <div data-testid="timeline-area" className="h-[260px] flex-shrink-0 border-t border-[#222]">
            <FilmoraTimeline
              onClipSelect={(id) => setSelectedClipId(id)}
              onPlayheadDrag={() => {}}
              snapEnabled={snapEnabled}
              gridEnabled={gridEnabled}
              zoom={timelineZoom}
            />
          </div>
        </div>

        {/* Right AI panel */}
        <aside
          className={`flex-shrink-0 bg-[#121212] border-l border-[#222] transition-all duration-200 overflow-hidden ${
            isAiPanelOpen ? "w-80 opacity-100" : "w-0 opacity-0"
          }`}
        >
          <AiChat settings={aiSettings} selectedClipId={selectedClipId} />
        </aside>
      </div>

      <AudioMixer
        isPlaying={isPlaying}
        playheadPosition={playheadPosition}
        isOpen={isMixerOpen}
      />

      <ExportDialog
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        segments={exportSegments}
        captions={captions}
        resolution={resolution}
        defaultFilename={`${name.replace(/\s+/g, "_") || "export"}.mp4`}
      />

      <RenderQueuePanel
        isOpen={isRenderQueueOpen}
        onClose={() => setIsRenderQueueOpen(false)}
      />

      {/* Footer */}
      <footer className="h-5 bg-[#0f0f0f] border-t border-[#1a1a1a] flex items-center px-3 justify-between text-[9px] text-[#666]">
        <div className="flex gap-4">
          <span>Ready</span>
          <span>
            Encoder: {encoder ? (encoder.includes("nvenc") ? "NVENC" : encoder.includes("amf") ? "AMF" : encoder.includes("qsv") ? "QuickSync" : "CPU (libx264)") : "detecting…"}
          </span>
        </div>
        <span>
          {resolution.width}x{resolution.height} @ {resolution.fps}fps
        </span>
      </footer>

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={aiSettings}
        onSave={(s) => setAiSettings(s)}
      />
    </div>
  );
};
