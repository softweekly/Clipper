import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { executeTool, type ToolContext } from "./toolRegistry";

export interface McpToolRequest {
  id: number;
  tool: string;
  args: Record<string, unknown>;
}

export interface InstallOptions {
  /** Builds the execution context for each call (selection, fal settings, …). */
  getContext: () => ToolContext;
  onError?: (error: unknown) => void;
}

/**
 * Serve MCP tool calls coming from the native bridge.
 *
 * The bridge validates arguments and applies per-tool timeouts; this handler
 * executes the tool against the live store and answers with a structured
 * envelope (`{ ok, result }` / `{ ok: false, error }`) so the bridge can set
 * `isError` correctly instead of guessing from a string.
 */
export async function installMcpToolHandler(
  options: InstallOptions,
): Promise<() => void> {
  const handle = async ({ id, tool, args }: McpToolRequest) => {
    const outcome = await executeTool(tool, args, {
      ...options.getContext(),
      // External MCP clients drive Clipper the way the Director does.
      actor: "director",
    });
    const payload = outcome.ok
      ? { ok: true, result: outcome.result }
      : { ok: false, error: outcome.error };

    try {
      await invoke("mcp_action_response", { id, result: payload });
    } catch (error) {
      options.onError?.(error);
    }
  };

  return listen<McpToolRequest>("mcp:tool-request", (event) => {
    void handle(event.payload).catch((error: unknown) => {
      options.onError?.(error);
    });
  });
}
