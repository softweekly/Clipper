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

export function parseDirectorResponse(raw: string): DirectorParseResult {
  try {
    const parsed = JSON.parse(raw) as Partial<DirectorResponse>;
    if (typeof parsed.thought !== "string" || typeof parsed.response !== "string") {
      return { ok: false, error: "Missing thought or response fields", raw };
    }
    if (!Array.isArray(parsed.tool_calls)) {
      return { ok: false, error: "tool_calls must be an array", raw };
    }
    for (const call of parsed.tool_calls) {
      if (!call || typeof call.tool !== "string" || typeof call.args !== "object") {
        return { ok: false, error: "Invalid tool_call entry", raw };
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
      raw,
    };
  }
}
