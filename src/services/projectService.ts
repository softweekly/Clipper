import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { type ProjectState } from "../types/project";
import { api, type RecoverySnapshot } from "./api";

const RECENT_KEY = "clipper-recent-projects";
const AUTOSAVE_KEY = "clipper-autosave-path";
const CLOUD_SYNC_KEY = "clipper-cloud-sync-config";

export interface CloudSyncProvider {
  provider: "local_disk";
  folder: string;
}

export const projectService = {
  async saveProject(state: ProjectState, path?: string): Promise<string | undefined> {
    const target =
      path ||
      (await save({
        filters: [{ name: "Clipper Project", extensions: ["clipper"] }],
        defaultPath: `${state.name || "Untitled"}.clipper`,
      }));

    if (!target) return undefined;
    await invoke("save_project", { path: target, data: JSON.stringify(state, null, 2) });
    projectService.addRecentProject(target);
    localStorage.setItem(AUTOSAVE_KEY, target);
    // A real save supersedes the crash-recovery copies.
    await projectService.clearRecoverySnapshots();
    return target;
  },

  async loadProject(): Promise<ProjectState | null> {
    const selected = await open({
      filters: [{ name: "Clipper Project", extensions: ["clipper"] }],
      multiple: false,
    });

    if (!selected || Array.isArray(selected)) return null;
    return projectService.loadProjectAtPath(selected);
  },

  async loadProjectAtPath(path: string): Promise<ProjectState | null> {
    try {
      const data = await invoke<string>("load_project", { path });
      const state = JSON.parse(data) as ProjectState;
      projectService.addRecentProject(path);
      localStorage.setItem(AUTOSAVE_KEY, path);
      return state;
    } catch {
      return null;
    }
  },

  getRecentProjects(): string[] {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  },

  addRecentProject(path: string): void {
    const recent = projectService.getRecentProjects().filter((p) => p !== path);
    recent.unshift(path);
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent.slice(0, 10)));
  },

  getAutosavePath(): string | null {
    return localStorage.getItem(AUTOSAVE_KEY);
  },

  async autosave(state: ProjectState): Promise<void> {
    const payload = JSON.stringify(state, null, 2);

    // Crash-recovery snapshot works even for untitled projects that have never
    // been saved, so a force-quit never loses the timeline.
    try {
      await api.saveRecoverySnapshot(state.id || "untitled", payload);
    } catch {
      // Recovery writes are best-effort.
    }

    const path = projectService.getAutosavePath();
    if (!path) return;
    try {
      await invoke("save_project", { path, data: payload });
    } catch {
      // Silently ignore autosave errors so the user is not interrupted.
    }
  },

  /** Snapshots left behind by a crash or a force-quit, newest first. */
  async getRecoverySnapshots(): Promise<RecoverySnapshot[]> {
    try {
      return await api.listRecoverySnapshots();
    } catch {
      return [];
    }
  },

  /** Delete all recovery snapshots (after a real save or a declined restore). */
  async clearRecoverySnapshots(): Promise<void> {
    try {
      await api.deleteRecoverySnapshots();
    } catch {
      // Best-effort cleanup.
    }
  },

  /** Read a recovery snapshot back into a project state. */
  async loadRecoverySnapshot(snapshot: RecoverySnapshot): Promise<ProjectState | null> {
    try {
      const data = await invoke<string>("load_project", { path: snapshot.path });
      return JSON.parse(data) as ProjectState;
    } catch {
      return null;
    }
  },

  /** Cached cloud-sync configuration stored by the backend; kept in localStorage for fast UI access. */
  getCloudSyncConfig(): CloudSyncProvider | null {
    try {
      const raw = localStorage.getItem(CLOUD_SYNC_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as CloudSyncProvider;
    } catch {
      return null;
    }
  },

  setCloudSyncConfig(provider: CloudSyncProvider | null): void {
    if (provider) {
      localStorage.setItem(CLOUD_SYNC_KEY, JSON.stringify(provider));
    } else {
      localStorage.removeItem(CLOUD_SYNC_KEY);
    }
  },
};
