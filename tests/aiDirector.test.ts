import { parseDirectorResponse } from "../src/utils/aiDirector";

describe("parseDirectorResponse", () => {
  it("parses a valid structured response", () => {
    const raw = JSON.stringify({
      thought: "Add a clip",
      response: "Adding the clip now.",
      tool_calls: [{ tool: "add_clip", args: { asset_id: "abc", start_time: 5 } }],
    });
    const result = parseDirectorResponse(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.response.thought).toBe("Add a clip");
    expect(result.response.response).toBe("Adding the clip now.");
    expect(result.response.tool_calls).toHaveLength(1);
    expect(result.response.tool_calls[0].tool).toBe("add_clip");
  });

  it("allows an empty tool_calls array", () => {
    const raw = JSON.stringify({
      thought: "Just chatting",
      response: "Hello!",
      tool_calls: [],
    });
    const result = parseDirectorResponse(raw);
    expect(result.ok).toBe(true);
  });

  it("rejects malformed JSON", () => {
    const result = parseDirectorResponse("not json");
    expect(result.ok).toBe(false);
  });

  it("rejects missing tool_calls", () => {
    const raw = JSON.stringify({ thought: "x", response: "y" });
    const result = parseDirectorResponse(raw);
    expect(result.ok).toBe(false);
  });

  it("rejects invalid tool_call entries", () => {
    const raw = JSON.stringify({
      thought: "x",
      response: "y",
      tool_calls: [{ args: {} }],
    });
    const result = parseDirectorResponse(raw);
    expect(result.ok).toBe(false);
  });
});
