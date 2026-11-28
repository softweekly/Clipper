import type { ProjectState } from "../types/project";

const DEFAULT_BASE_URL = "http://127.0.0.1:8000";

let configuredBaseUrl = DEFAULT_BASE_URL;

function baseUrl(): string {
  return configuredBaseUrl;
}

async function postJson(path: string, body: unknown): Promise<unknown> {
  const response = await fetch(`${baseUrl()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Director API ${response.status}: ${text}`);
  }
  return response.json();
}

async function getJson(path: string): Promise<unknown> {
  const response = await fetch(`${baseUrl()}${path}`);
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Director API ${response.status}: ${text}`);
  }
  return response.json();
}

/**
 * Client for the headless Clipper AI Director API.
 *
 * This lets the desktop app delegate AI orchestration to a separate FastAPI
 * service. The service is stateful: projects are identified by an id, so the
 * frontend must sync its project state before and after each call.
 */
export const directorApi = {
  configure(baseUrl: string): void {
    configuredBaseUrl = baseUrl.trim() || DEFAULT_BASE_URL;
  },

  async health(): Promise<{ status: string }> {
    return getJson("/health") as Promise<{ status: string }>;
  },

  async listTools(): Promise<string[]> {
    const data = (await getJson("/tools")) as { tools: string[] };
    return data.tools;
  },

  async getProject(projectId: string): Promise<ProjectState> {
    return getJson(`/projects/${encodeURIComponent(projectId)}`) as Promise<ProjectState>;
  },

  async putProject(projectId: string, state: ProjectState): Promise<ProjectState> {
    return postJson(`/projects/${encodeURIComponent(projectId)}`, {
      project_id: projectId,
      state,
    }) as Promise<ProjectState>;
  },

  async executeTool(
    projectId: string,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    return postJson(`/projects/${encodeURIComponent(projectId)}/tools`, { tool, args });
  },

  async chat(options: {
    projectId: string;
    prompt: string;
    state: ProjectState;
    selectedClipId?: string | null;
    execute?: boolean;
  }): Promise<unknown> {
    await directorApi.putProject(options.projectId, options.state);
    return postJson("/director/chat", {
      project_id: options.projectId,
      prompt: options.prompt,
      selected_clip_id: options.selectedClipId,
      execute: options.execute ?? true,
    });
  },

  async generateBlueprint(options: {
    projectId: string;
    prompt: string;
    state: ProjectState;
    selectedClipId?: string | null;
  }): Promise<unknown> {
    await directorApi.putProject(options.projectId, options.state);
    return postJson("/director/blueprint", {
      project_id: options.projectId,
      prompt: options.prompt,
      selected_clip_id: options.selectedClipId,
    });
  },
};
