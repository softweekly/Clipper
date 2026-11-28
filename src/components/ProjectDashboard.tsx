import React, { useEffect, useState } from "react";
import {
  Cloud,
  CloudOff,
  Download,
  FolderOpen,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Trash2,
  X,
  Film,
} from "lucide-react";
import { projectService, type CloudSyncProvider } from "../services/projectService";
import { api } from "../services/api";
import { open } from "@tauri-apps/plugin-dialog";
import type { ProjectState } from "../types/project";

interface ProjectEntry {
  path: string;
  name: string;
  lastModified: number | null;
  exists: boolean;
}

interface CloudProjectEntry {
  id: string;
  name: string;
  updatedAt: number;
  sizeBytes: number;
}

interface ProjectDashboardProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenProject: (path: string) => void;
  onNewProject: () => void;
  currentState?: ProjectState | null;
  currentPath?: string | null;
}

export const ProjectDashboard: React.FC<ProjectDashboardProps> = ({
  isOpen,
  onClose,
  onOpenProject,
  onNewProject,
  currentState,
  currentPath,
}) => {
  const [activeTab, setActiveTab] = useState<"recent" | "cloud">("recent");
  const [projects, setProjects] = useState<ProjectEntry[]>([]);
  const [cloudProjects, setCloudProjects] = useState<CloudProjectEntry[]>([]);
  const [cloudConfig, setCloudConfig] = useState<CloudSyncProvider | null>(null);
  const [isLoadingCloud, setIsLoadingCloud] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    loadProjects();
    loadCloudState();
  }, [isOpen]);

  const loadProjects = () => {
    const paths = projectService.getRecentProjects();
    const entries = paths.map((path): ProjectEntry => {
      const parts = path.split(/[\\/]/);
      const fileName = parts[parts.length - 1] || path;
      const name = fileName.replace(/\.clipper$/i, "");
      return {
        path,
        name,
        lastModified: null,
        exists: true,
      };
    });
    setProjects(entries);
  };

  const loadCloudState = async () => {
    try {
      const config = await api.getCloudSyncConfig();
      const provider = config.provider ?? null;
      setCloudConfig(provider);
      projectService.setCloudSyncConfig(provider);
      if (provider) {
        await refreshCloudProjects();
      }
    } catch (error) {
      console.error("Failed to load cloud sync state:", error);
    }
  };

  const refreshCloudProjects = async () => {
    setIsLoadingCloud(true);
    setSyncError(null);
    try {
      const entries = await api.listCloudProjects();
      setCloudProjects(entries);
    } catch (error) {
      setSyncError(String(error));
      setCloudProjects([]);
    } finally {
      setIsLoadingCloud(false);
    }
  };

  const configureLocalDiskProvider = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Choose a cloud-sync folder",
    });
    if (!selected || Array.isArray(selected)) return;

    const provider: CloudSyncProvider = { provider: "local_disk", folder: selected };
    try {
      await api.configureCloudSync(provider);
      setCloudConfig(provider);
      projectService.setCloudSyncConfig(provider);
      await refreshCloudProjects();
    } catch (error) {
      setSyncError(`Configure failed: ${error}`);
    }
  };

  const disconnectCloud = async () => {
    try {
      await api.disconnectCloudSync();
      setCloudConfig(null);
      projectService.setCloudSyncConfig(null);
      setCloudProjects([]);
    } catch (error) {
      setSyncError(`Disconnect failed: ${error}`);
    }
  };

  const syncCurrentProjectToCloud = async () => {
    if (!currentState || !currentPath) {
      setSyncError("No open project to sync.");
      return;
    }
    setIsSyncing(true);
    setSyncError(null);
    try {
      const data = JSON.stringify(currentState, null, 2);
      const name = currentState.name || currentPath.split(/[\\/]/).pop()?.replace(/\.clipper$/i, "") || "Untitled";
      await api.syncProjectToCloud(currentPath, name, data);
      await refreshCloudProjects();
    } catch (error) {
      setSyncError(`Sync failed: ${error}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const syncRecentToCloud = async (entry: ProjectEntry) => {
    setIsSyncing(true);
    setSyncError(null);
    try {
      const data = await projectService.loadProjectAtPath(entry.path);
      if (!data) {
        setSyncError(`Could not read ${entry.path}`);
        return;
      }
      const payload = JSON.stringify(data, null, 2);
      await api.syncProjectToCloud(entry.path, entry.name, payload);
      await refreshCloudProjects();
    } catch (error) {
      setSyncError(`Sync failed: ${error}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const downloadCloudProject = async (entry: CloudProjectEntry) => {
    setIsSyncing(true);
    setSyncError(null);
    try {
      const data = await api.syncProjectFromCloud(entry.id);
      const parsed = JSON.parse(data) as ProjectState;
      // Suggest a save location for the downloaded project.
      const target = await projectService.saveProject(parsed);
      if (!target) return;
      onOpenProject(target);
    } catch (error) {
      setSyncError(`Download failed: ${error}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const removeFromRecent = (path: string) => {
    if (window.confirm("Remove this project from the recent list?")) {
      const remaining = projectService.getRecentProjects().filter((p) => p !== path);
      localStorage.setItem("clipper-recent-projects", JSON.stringify(remaining));
      loadProjects();
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / k ** i).toFixed(1))} ${sizes[i]}`;
  };

  const formatDate = (unix: number) => {
    if (!unix) return "Unknown";
    return new Date(unix * 1000).toLocaleString();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="w-[640px] max-w-[90vw] max-h-[85vh] bg-[#141414] border border-[#2a2a2a] rounded-lg shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a2a2a]">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Film size={16} />
            Project Dashboard
          </h2>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-[#2a2a2a] text-[#888] hover:text-white transition"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex items-center border-b border-[#2a2a2a]">
          <button
            onClick={() => setActiveTab("recent")}
            className={`flex-1 px-4 py-2 text-xs font-medium transition ${
              activeTab === "recent"
                ? "text-white border-b-2 border-purple-500 bg-[#1a1a1a]"
                : "text-[#888] hover:text-white hover:bg-[#1a1a1a]"
            }`}
          >
            Recent Projects
          </button>
          <button
            onClick={() => setActiveTab("cloud")}
            className={`flex-1 px-4 py-2 text-xs font-medium transition ${
              activeTab === "cloud"
                ? "text-white border-b-2 border-purple-500 bg-[#1a1a1a]"
                : "text-[#888] hover:text-white hover:bg-[#1a1a1a]"
            }`}
          >
            Cloud Sync
          </button>
        </div>

        {syncError && (
          <div className="px-4 py-2 bg-red-900/20 border-b border-red-900/40 text-[11px] text-red-300">
            {syncError}
          </div>
        )}

        <div className="p-4 overflow-y-auto flex-1">
          {activeTab === "recent" ? (
            <div className="space-y-4">
              {projects.length === 0 ? (
                <div className="text-center py-10 text-[#888]">
                  <p className="text-sm">No recent projects yet.</p>
                  <p className="text-xs mt-1">Save a project and it will appear here.</p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {projects.map((project) => (
                    <li
                      key={project.path}
                      className="group flex items-center justify-between p-3 rounded bg-[#1a1a1a] hover:bg-[#222] border border-[#2a2a2a] transition"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-white truncate">{project.name}</p>
                        <p className="text-[10px] text-[#666] truncate" title={project.path}>
                          {project.path}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 ml-2 opacity-80 group-hover:opacity-100">
                        {cloudConfig && (
                          <button
                            onClick={() => void syncRecentToCloud(project)}
                            disabled={isSyncing}
                            className="p-1.5 rounded hover:bg-[#333] text-[#aaa] hover:text-white transition disabled:opacity-50"
                            title="Sync to cloud"
                          >
                            <Save size={14} />
                          </button>
                        )}
                        <button
                          onClick={() => onOpenProject(project.path)}
                          className="p-1.5 rounded hover:bg-[#333] text-[#aaa] hover:text-white transition"
                          title="Open project"
                        >
                          <FolderOpen size={14} />
                        </button>
                        <button
                          onClick={() => removeFromRecent(project.path)}
                          className="p-1.5 rounded hover:bg-[#4a1a1a] text-[#aaa] hover:text-red-300 transition"
                          title="Remove from recent"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-3 rounded bg-[#1a1a1a] border border-[#2a2a2a]">
                <div className="flex items-center gap-2">
                  {cloudConfig ? (
                    <Cloud size={16} className="text-green-400" />
                  ) : (
                    <CloudOff size={16} className="text-[#666]" />
                  )}
                  <div>
                    <p className="text-sm font-medium text-white">
                      {cloudConfig ? "Cloud sync enabled" : "Cloud sync disabled"}
                    </p>
                    {cloudConfig?.provider === "local_disk" && (
                      <p className="text-[10px] text-[#888] truncate max-w-[280px]">
                        {cloudConfig.folder}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {cloudConfig && (
                    <button
                      onClick={() => void refreshCloudProjects()}
                      disabled={isLoadingCloud}
                      className="flex items-center gap-1 px-2 py-1 rounded bg-[#222] hover:bg-[#333] text-[#aaa] text-[10px] transition disabled:opacity-50"
                    >
                      <RefreshCw size={12} className={isLoadingCloud ? "animate-spin" : ""} />
                      Refresh
                    </button>
                  )}
                  <button
                    onClick={() => void configureLocalDiskProvider()}
                    className="flex items-center gap-1 px-2 py-1 rounded bg-purple-600 hover:bg-purple-700 text-white text-[10px] transition"
                  >
                    <Settings size={12} />
                    {cloudConfig ? "Change Folder" : "Set Up"}
                  </button>
                  {cloudConfig && (
                    <button
                      onClick={() => void disconnectCloud()}
                      className="flex items-center gap-1 px-2 py-1 rounded bg-[#333] hover:bg-[#444] text-[#aaa] text-[10px] transition"
                    >
                      <CloudOff size={12} />
                      Disconnect
                    </button>
                  )}
                </div>
              </div>

              {cloudConfig && currentState && currentPath && (
                <button
                  onClick={() => void syncCurrentProjectToCloud()}
                  disabled={isSyncing}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded bg-green-600 hover:bg-green-700 text-white text-xs font-medium transition disabled:opacity-50"
                >
                  <Save size={14} />
                  {isSyncing ? "Syncing current project…" : "Sync current project to cloud"}
                </button>
              )}

              <div>
                <h3 className="text-xs font-semibold text-[#aaa] mb-2 flex items-center gap-1">
                  <Cloud size={12} />
                  Cloud Projects
                </h3>
                {cloudProjects.length === 0 ? (
                  <div className="text-center py-8 text-[#666] text-xs">
                    {cloudConfig
                      ? "No projects found in the cloud folder yet."
                      : "Enable cloud sync to see remote projects here."}
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {cloudProjects.map((project) => (
                      <li
                        key={project.id}
                        className="group flex items-center justify-between p-3 rounded bg-[#1a1a1a] hover:bg-[#222] border border-[#2a2a2a] transition"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-white truncate">{project.name}</p>
                          <p className="text-[10px] text-[#666]">
                            {formatDate(project.updatedAt)} · {formatBytes(project.sizeBytes)}
                          </p>
                        </div>
                        <button
                          onClick={() => void downloadCloudProject(project)}
                          disabled={isSyncing}
                          className="flex items-center gap-1 px-2 py-1 rounded bg-[#222] hover:bg-[#333] text-[#aaa] text-[10px] transition disabled:opacity-50"
                        >
                          <Download size={12} />
                          Download
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-[#2a2a2a] flex justify-between items-center bg-[#111]">
          <button
            onClick={onNewProject}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1a7a4a] hover:bg-[#238c57] text-white text-xs font-medium transition"
          >
            <Plus size={14} />
            New Project
          </button>
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded bg-[#2a2a2a] hover:bg-[#3a3a3a] text-[#aaa] text-xs font-medium transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
