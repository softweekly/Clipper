import React, { useState, useEffect, useCallback } from "react";
import { MediaBin } from "./components/MediaBin";
import { FilmoraTimeline } from "./components/FilmoraTimeline";
import { Splitter } from "./components/Splitter";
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
import type { RenderSegment } from "./services/api";
import { api } from "./services/api";
import { ensureProxies, type PreviewQuality } from "./services/proxies";
import { buildAudioMixClips, buildRenderSegments } from "./lib/renderSegments";
import { installMcpToolHandler } from "./services/mcpToolHandler";
import { useGlobalHotkeys } from "./hooks/useGlobalHotkeys";
import {
  deleteSelectionOrClipAtPlayhead,
  splitAtPlayhead,
  stepPlayhead,
} from "./lib/timelineActions";
import { HotkeysDialog } from "./components/HotkeysDialog";
import { MenuBar, type MenuDefinition } from "./components/MenuBar";
import { ReferenceBankPanel } from "./components/ReferenceBankPanel";
import { VoiceoverPanel } from "./components/VoiceoverPanel";
import { TranscriptPanel } from "./components/TranscriptPanel";
import { ProjectDashboard } from "./components/ProjectDashboard";
import { SceneBrowser } from "./components/SceneBrowser";
import { formatCombo } from "./lib/hotkeys";
import { useHotkeyStore } from "./store/hotkeyStore";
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
  Keyboard,
  AudioLines,
  Subtitles,
  BookOpen,
} from "lucide-react";

type TopTab =
  | "media"
  | "scenes"
  | "audio"
  | "titles"
  | "transcript"
  | "transitions"
  | "effects"
  | "filters"
  | "stickers"
  | "templates"
  | "voiceover"
  | "record"
  | "references";

export const App: React.FC = () => {
  const [activeTopTab, setActiveTopTab] = useState<TopTab>("media");
  const [viewerMode, setViewerMode] = useState<"single" | "dual">("single");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDashboardOpen, setIsDashboardOpen] = useState(false);
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false);
  const [currentPath, setCurrentPath] = useState<string | null>(() => {
    try {
      return projectService.getAutosavePath();
    } catch {
      return null;
    }
  });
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
          falUpscaleModel: parsed.falUpscaleModel ?? "fal-ai/topaz/upscale/video",
          falEnhancePrompt: parsed.falEnhancePrompt ?? true,
          falDefaultDuration: parsed.falDefaultDuration ?? 5,
          elevenLabsEnabled: parsed.elevenLabsEnabled ?? false,
          elevenLabsVoice: parsed.elevenLabsVoice ?? "Rachel",
          elevenLabsModel: parsed.elevenLabsModel ?? "eleven_multilingual_v2",
          elevenLabsStability: parsed.elevenLabsStability ?? 0.5,
          elevenLabsSimilarity: parsed.elevenLabsSimilarity ?? 0.75,
          elevenLabsStyle: parsed.elevenLabsStyle ?? 0,
          elevenLabsUseAccountSettings: parsed.elevenLabsUseAccountSettings ?? true,
          headlessBackendEnabled: parsed.headlessBackendEnabled ?? false,
          headlessBackendUrl: parsed.headlessBackendUrl ?? "http://127.0.0.1:8000",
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
      falUpscaleModel: "fal-ai/topaz/upscale/video",
      falEnhancePrompt: true,
      falDefaultDuration: 5,
      elevenLabsEnabled: false,
      elevenLabsVoice: "Rachel",
      elevenLabsModel: "eleven_multilingual_v2",
      elevenLabsStability: 0.5,
      elevenLabsSimilarity: 0.75,
      elevenLabsStyle: 0,
      elevenLabsUseAccountSettings: true,
      headlessBackendEnabled: false,
      headlessBackendUrl: "http://127.0.0.1:8000",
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
  // Panel sizes are draggable; the splitter handlers clamp them.
  const [leftPanelWidth, setLeftPanelWidth] = useState(288);
  const [timelineHeight, setTimelineHeight] = useState(260);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isRenderQueueOpen, setIsRenderQueueOpen] = useState(false);
  const [isHotkeysOpen, setIsHotkeysOpen] = useState(false);
  const [exportSegments, setExportSegments] = useState<RenderSegment[]>([]);

  const {
    timeline,
    playheadPosition,
    addAsset,
    mediaBin,
    referenceBank,
    resolution,
    name,
    loadProject: loadProjectState,
    undo,
    redo,
    canUndo,
    canRedo,
    resetProject,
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

  // Debounced MCP state sync. Serialising the whole project on every edit is
  // expensive for large projects, so coalesce bursts of edits.
  useEffect(() => {
    const timer = setTimeout(() => {
      const state: ProjectState = {
        id: "project-1",
        name,
        resolution,
        timeline,
        mediaBin,
        referenceBank,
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
  }, [timeline, mediaBin, referenceBank, captions, transitions, resolution, name]);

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

  // Serve MCP tool calls from the native bridge with the shared tool registry.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void installMcpToolHandler({
      getContext: () => ({
        selectedClipId,
        fal: {
          enabled: aiSettings.falEnabled ?? false,
          videoModel: aiSettings.falModel,
          imageModel: aiSettings.falImageModel,
          imageToVideoModel: aiSettings.falImageToVideoModel,
          defaultDuration: aiSettings.falDefaultDuration,
          enhancePrompt: aiSettings.falEnhancePrompt,
        },
      }),
      onError: (error) => console.error("MCP tool handling failed", error),
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [selectedClipId, aiSettings]);

  // Offer to restore an autosave left behind by a crash or force-quit.
  useEffect(() => {
    let cancelled = false;
    const checkRecovery = async () => {
      const snapshots = await projectService.getRecoverySnapshots();
      if (cancelled || snapshots.length === 0) return;

      const latest = snapshots[0];
      const when = new Date(latest.modifiedAt * 1000).toLocaleString();
      const accepted = window.confirm(
        `Clipper found an unsaved autosave from ${when}.\n\nRestore it?`,
      );
      if (cancelled) return;

      if (accepted) {
        const recovered = await projectService.loadRecoverySnapshot(latest);
        if (recovered) {
          useProjectStore.getState().loadProject(recovered);
        }
      } else {
        await projectService.clearRecoverySnapshots();
      }
    };
    void checkRecovery();
    return () => {
      cancelled = true;
    };
  }, []);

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
        referenceBank,
        captions,
        transitions,
        masterVolume: 1,
      };
      void projectService.autosave(state);
    }, 60000);

    return () => clearInterval(id);
  }, [timeline, mediaBin, referenceBank, resolution, name, captions]);

  const handleImport = useCallback((assets: MediaAsset[]) => {
    for (const asset of assets) {
      addAsset(asset);
    }
  }, [addAsset]);

  const handlePlayPause = () => {
    setIsPlaying((p) => !p);
  };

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
        referenceBank,
        captions,
        transitions,
        masterVolume: 1,
      };
      const savedPath = await projectService.saveProject(state);
      if (savedPath) {
        setCurrentPath(savedPath);
      }
    } catch (e) {
      alert("Save failed: " + e);
    }
  };

  // All app shortcuts are handled here, driven by the user-editable bindings in
  // the hotkey store. The hook ignores events from text fields, so typing in the
  // AI chat (or any other input) never triggers playback or edits.
  useGlobalHotkeys({
    playPause: handlePlayPause,
    stepBack: () => stepPlayhead(-1, resolution.fps),
    stepForward: () => stepPlayhead(1, resolution.fps),
    toggleLoop: () => setIsLooping((looping) => !looping),
    split: () => {
      splitAtPlayhead();
    },
    delete: () => {
      deleteSelectionOrClipAtPlayhead();
    },
    undo,
    redo,
    zoomIn: () => setTimelineZoom((zoom) => Math.min(zoom * 1.25, 8)),
    zoomOut: () => setTimelineZoom((zoom) => Math.max(zoom / 1.25, 0.25)),
    toggleSnap: () => setSnapEnabled((enabled) => !enabled),
    save: () => {
      void handleSave();
    },
    export: handleExport,
    toggleMixer: () => setIsMixerOpen((open) => !open),
    toggleAi: () => setIsAiPanelOpen((open) => !open),
    toggleViewer: () => setViewerMode((mode) => (mode === "single" ? "dual" : "single")),
    showHotkeys: () => setIsHotkeysOpen((open) => !open),
  });

  const handleLoad = async () => {
    try {
      const state = await projectService.loadProject();
      if (state) {
        loadProjectState(state);
        setRecentProjects(projectService.getRecentProjects());
        setCurrentPath(projectService.getAutosavePath());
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
        setCurrentPath(path);
      }
    } catch (e) {
      alert("Load failed: " + e);
    }
  };

  const { comboFor } = useHotkeyStore();
  const shortcutFor = (id: string) => formatCombo(comboFor(id));

  const menus: MenuDefinition[] = [
    {
      id: "file",
      label: "File",
      items: [
        {
          id: "new-project",
          label: "New Project",
          onSelect: () => {
            if (window.confirm("Discard the current project and start a new one?")) {
              resetProject();
            }
          },
        },
        {
          id: "dashboard",
          label: "Project Dashboard…",
          onSelect: () => setIsDashboardOpen(true),
        },
        { id: "open", label: "Open Project…", onSelect: () => void handleLoad() },
        {
          id: "save",
          label: "Save Project",
          shortcut: shortcutFor("save"),
          onSelect: () => void handleSave(),
        },
        {
          id: "export",
          label: "Export Video…",
          shortcut: shortcutFor("export"),
          onSelect: handleExport,
        },
        {
          id: "queue",
          label: "Render Queue",
          separatorBefore: true,
          onSelect: () => setIsRenderQueueOpen(true),
        },
      ],
    },
    {
      id: "edit",
      label: "Edit",
      items: [
        {
          id: "undo",
          label: "Undo",
          shortcut: shortcutFor("undo"),
          disabled: !canUndo,
          onSelect: undo,
        },
        {
          id: "redo",
          label: "Redo",
          shortcut: shortcutFor("redo"),
          disabled: !canRedo,
          onSelect: redo,
        },
        {
          id: "split",
          label: "Split at Playhead",
          shortcut: shortcutFor("split"),
          separatorBefore: true,
          onSelect: () => {
            splitAtPlayhead();
          },
        },
        {
          id: "delete",
          label: "Delete Clip",
          shortcut: shortcutFor("delete"),
          onSelect: () => {
            deleteSelectionOrClipAtPlayhead();
          },
        },
      ],
    },
    {
      id: "view",
      label: "View",
      items: [
        {
          id: "toggle-ai",
          label: isAiPanelOpen ? "Hide AI Director" : "Show AI Director",
          shortcut: shortcutFor("toggleAi"),
          onSelect: () => setIsAiPanelOpen((open) => !open),
        },
        {
          id: "toggle-mixer",
          label: isMixerOpen ? "Hide Audio Mixer" : "Show Audio Mixer",
          shortcut: shortcutFor("toggleMixer"),
          onSelect: () => setIsMixerOpen((open) => !open),
        },
        {
          id: "toggle-snap",
          label: snapEnabled ? "Disable Snapping" : "Enable Snapping",
          shortcut: shortcutFor("toggleSnap"),
          onSelect: () => setSnapEnabled((enabled) => !enabled),
        },
        {
          id: "toggle-viewer",
          label: viewerMode === "dual" ? "Single Viewer" : "Dual Viewer",
          shortcut: shortcutFor("toggleViewer"),
          separatorBefore: true,
          onSelect: () => setViewerMode((mode) => (mode === "single" ? "dual" : "single")),
        },
      ],
    },
    {
      id: "tools",
      label: "Tools",
      items: [
        {
          id: "settings",
          label: "Settings…",
          onSelect: () => setIsSettingsOpen(true),
        },
        {
          id: "hotkeys",
          label: "Keyboard Shortcuts…",
          shortcut: shortcutFor("showHotkeys"),
          onSelect: () => setIsHotkeysOpen(true),
        },
        {
          id: "voiceover",
          label: "Voiceover Studio",
          separatorBefore: true,
          onSelect: () => setActiveTopTab("voiceover"),
        },
        {
          id: "record",
          label: "Record Screen",
          onSelect: () => setActiveTopTab("record"),
        },
      ],
    },
    {
      id: "help",
      label: "Help",
      items: [
        {
          id: "shortcuts",
          label: "Keyboard Shortcuts…",
          shortcut: shortcutFor("showHotkeys"),
          onSelect: () => setIsHotkeysOpen(true),
        },
        {
          id: "about",
          label: "About Clipper",
          onSelect: () => {
            const lines = [
              "Clipper — AI video editor",
              "",
              "React + TypeScript front end, Tauri + Rust backend, FFmpeg media engine.",
            ];
            window.alert(lines.join("\n"));
          },
        },
      ],
    },
  ];

  const topTabs: { id: TopTab; label: string; icon: React.ElementType }[] = [
    { id: "media", label: "Media", icon: Film },
    { id: "scenes", label: "Scenes", icon: Clapperboard },
    { id: "audio", label: "Audio", icon: Music },
    { id: "titles", label: "Titles", icon: Type },
    { id: "transcript", label: "Transcript", icon: Subtitles },
    { id: "transitions", label: "Transitions", icon: Wand2 },
    { id: "effects", label: "Effects", icon: Sparkles },
    { id: "filters", label: "Filters", icon: Image },
    { id: "stickers", label: "Stickers", icon: Clapperboard },
    { id: "templates", label: "Templates", icon: Layers },
    { id: "references", label: "Refs", icon: BookOpen },
    { id: "voiceover", label: "Voiceover", icon: AudioLines },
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
            <MenuBar menus={menus} />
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
              data-testid="hotkeys-button"
              onClick={() => setIsHotkeysOpen(true)}
              className="p-1 rounded text-[#aaa] hover:text-white hover:bg-[#222] transition"
              title="Keyboard shortcuts"
            >
              <Keyboard size={14} />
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
          style={{ width: leftPanelWidth }}
          className="flex-shrink-0 bg-[#121212] border-r border-[#222]"
        >
          {activeTopTab === "media" && (
            <MediaBin
              onImport={handleImport}
              onSelectAsset={setSelectedAssetId}
              onOpenRecord={() => setActiveTopTab("record")}
            />
          )}
          {activeTopTab === "scenes" && <SceneBrowser />}
          {activeTopTab === "audio" && <AudioLibrary selectedClipId={selectedClipId} />}
          {activeTopTab === "titles" && <TitlesLibrary />}
          {activeTopTab === "transcript" && (
            <TranscriptPanel selectedAssetId={selectedAssetId} />
          )}
          {activeTopTab === "transitions" && <TransitionsPanel />}
          {activeTopTab === "effects" && <EffectsPanel selectedClipId={selectedClipId} />}
          {activeTopTab === "filters" && <FiltersLibrary selectedClipId={selectedClipId} />}
          {activeTopTab === "stickers" && <StickersLibrary />}
          {activeTopTab === "templates" && <TemplatesLibrary />}
          {activeTopTab === "voiceover" && (
            <VoiceoverPanel
              enabled={aiSettings.elevenLabsEnabled ?? false}
              defaultVoice={aiSettings.elevenLabsVoice ?? "Rachel"}
              defaultModel={aiSettings.elevenLabsModel ?? "eleven_multilingual_v2"}
              stability={aiSettings.elevenLabsStability ?? 0.5}
              similarity={aiSettings.elevenLabsSimilarity ?? 0.75}
              style={aiSettings.elevenLabsStyle ?? 0}
              useAccountSettings={aiSettings.elevenLabsUseAccountSettings ?? true}
              onOpenSettings={() => setIsSettingsOpen(true)}
              selectedClipId={selectedClipId}
            />
          )}
          {activeTopTab === "record" && <RecordingPanel />}
          {activeTopTab === "references" && <ReferenceBankPanel />}
        </aside>

        <Splitter
          orientation="vertical"
          testId="splitter-left"
          label="Resize the source panel"
          onResize={(delta) =>
            setLeftPanelWidth((width) => Math.min(560, Math.max(200, width + delta)))
          }
        />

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
            falUpscaleModel={aiSettings.falUpscaleModel}
            falDefaultDuration={aiSettings.falDefaultDuration}
            falEnhancePrompt={aiSettings.falEnhancePrompt}
          />

          <Splitter
            orientation="horizontal"
            testId="splitter-timeline"
            label="Resize the timeline"
            onResize={(delta) =>
              // Dragging up grows the timeline, hence the sign flip.
              setTimelineHeight((height) => Math.min(620, Math.max(140, height - delta)))
            }
          />

          <div
            data-testid="timeline-area"
            style={{ height: timelineHeight }}
            className="flex-shrink-0 border-t border-[#222]"
          >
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
          aria-hidden={!isAiPanelOpen}
          // Keep the chat mounted so its history survives, but take it out of the
          // tab order and the accessibility tree while the panel is collapsed.
          style={{ visibility: isAiPanelOpen ? "visible" : "hidden" }}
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
        onClose={() => setIsMixerOpen(false)}
      />

      <ExportDialog
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        segments={exportSegments}
        audioClips={buildAudioMixClips(timeline.tracks, mediaBin)}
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

      <HotkeysDialog isOpen={isHotkeysOpen} onClose={() => setIsHotkeysOpen(false)} />

      <ProjectDashboard
        isOpen={isDashboardOpen}
        onClose={() => setIsDashboardOpen(false)}
        currentState={{
          id: "project-1",
          name,
          resolution,
          timeline,
          mediaBin,
          referenceBank,
          captions,
          transitions,
          masterVolume: 1,
        }}
        currentPath={currentPath}
        onOpenProject={async (path) => {
          const state = await projectService.loadProjectAtPath(path);
          if (state) {
            loadProjectState(state);
            setCurrentPath(path);
            setIsDashboardOpen(false);
          } else {
            window.alert(`Could not open project:\n${path}`);
          }
        }}
        onNewProject={() => {
          if (window.confirm("Discard the current project and start a new one?")) {
            resetProject();
            setCurrentPath(null);
            setIsDashboardOpen(false);
          }
        }}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={aiSettings}
        onSave={(s) => setAiSettings(s)}
      />
    </div>
  );
};
