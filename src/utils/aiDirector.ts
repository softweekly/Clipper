export interface ToolCall {
  tool: string;
  args: Record<string, unknown>;
}

export interface DirectorResponse {
  thought: string;
  response: string;
  tool_calls: ToolCall[];
}

export type DirectorParseResult =
  | {
      ok: true;
      response: DirectorResponse;
    }
  | {
      ok: false;
      error: string;
      raw: string;
    };

/**
 * Parse a director reply.
 *
 * The backend normally returns a JSON string, but providers, mocks, and future
 * transports may hand back an already-decoded object; both are accepted so a
 * shape change can never crash the chat panel.
 */
export function parseDirectorResponse(raw: unknown): DirectorParseResult {
  const rawText =
    typeof raw === "string"
      ? raw
      : (() => {
          try {
            return JSON.stringify(raw ?? "");
          } catch {
            return String(raw);
          }
        })();

  try {
    const parsed = (
      typeof raw === "string" ? JSON.parse(raw) : raw
    ) as Partial<DirectorResponse> | null;

    if (!parsed || typeof parsed !== "object") {
      return { ok: false, error: "Response was not a JSON object", raw: rawText };
    }
    if (typeof parsed.thought !== "string" || typeof parsed.response !== "string") {
      return { ok: false, error: "Missing thought or response fields", raw: rawText };
    }
    if (!Array.isArray(parsed.tool_calls)) {
      return { ok: false, error: "tool_calls must be an array", raw: rawText };
    }
    for (const call of parsed.tool_calls) {
      if (!call || typeof call.tool !== "string" || typeof call.args !== "object") {
        return { ok: false, error: "Invalid tool_call entry", raw: rawText };
      }
    }
    return {
      ok: true,
      response: {
        thought: parsed.thought,
        response: parsed.response,
        tool_calls: parsed.tool_calls as ToolCall[],
      },
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      raw: rawText,
    };
  }
}
