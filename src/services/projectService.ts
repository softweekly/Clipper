import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { type ProjectState } from "../types/project";

const RECENT_KEY = "clipper-recent-projects";
const AUTOSAVE_KEY = "clipper-autosave-path";

export const projectService = {
  async saveProject(state: ProjectState, path?: string): Promise<void> {
    const target =
      path ||
      (await save({
        filters: [{ name: "Clipper Project", extensions: ["clipper"] }],
        defaultPath: `${state.name || "Untitled"}.clipper`,
      }));

    if (!target) return;
    await invoke("save_project", { path: target, data: JSON.stringify(state, null, 2) });
    projectService.addRecentProject(target);
    localStorage.setItem(AUTOSAVE_KEY, target);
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
    const path = projectService.getAutosavePath();
    if (!path) return;
    try {
      await invoke("save_project", { path, data: JSON.stringify(state, null, 2) });
    } catch {
      // Silently ignore autosave errors so the user is not interrupted.
    }
  },
};
