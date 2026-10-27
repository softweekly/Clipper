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

  it("parses an adjust_selected_clip tool call", () => {
    const raw = JSON.stringify({
      thought: "The user selected a clip and wants to trim the start by 1 second.",
      response: "Shortening the selected clip by 1 second at the beginning.",
      tool_calls: [{ tool: "adjust_selected_clip", args: { action: "shorten_start", value: 1 } }],
    });
    const result = parseDirectorResponse(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.response.tool_calls[0].tool).toBe("adjust_selected_clip");
    expect(result.response.tool_calls[0].args.action).toBe("shorten_start");
    expect(result.response.tool_calls[0].args.value).toBe(1);
  });

  it("parses an add_keyframe tool call", () => {
    const raw = JSON.stringify({
      thought: "Add a zoom keyframe.",
      response: "Adding the keyframe.",
      tool_calls: [{ tool: "add_keyframe", args: { property: "scaleX", time: 1.5, value: 1.2 } }],
    });
    const result = parseDirectorResponse(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.response.tool_calls[0].tool).toBe("add_keyframe");
  });
});

describe("parseDirectorResponse — response shapes", () => {
  it("accepts an already-decoded object", () => {
    const result = parseDirectorResponse({
      thought: "thinking",
      response: "Done",
      tool_calls: [],
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.response.response).toBe("Done");
  });

  it("never returns a non-string raw payload", () => {
    const result = parseDirectorResponse({ nonsense: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(typeof result.raw).toBe("string");
      expect(result.raw).toContain("nonsense");
    }
  });

  it("rejects null and non-object payloads without throwing", () => {
    for (const payload of [null, 42, true, [1, 2, 3]]) {
      const result = parseDirectorResponse(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(typeof result.raw).toBe("string");
    }
  });
});
