import {
  TOOL_DEFINITIONS,
  TOOL_MANIFEST_VERSION,
  describeToolsForPrompt,
  findTool,
  isKnownTool,
  toolNames,
  validateToolArguments,
} from "../src/lib/toolSchema";

describe("tool manifest", () => {
  it("loads a rich catalog with unique names", () => {
    expect(TOOL_MANIFEST_VERSION).toBeGreaterThanOrEqual(1);
    expect(TOOL_DEFINITIONS.length).toBeGreaterThanOrEqual(30);
    const names = toolNames();
    expect(new Set(names).size).toBe(names.length);
  });

  it("declares an object schema and a real description for every tool", () => {
    for (const tool of TOOL_DEFINITIONS) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.description.length).toBeGreaterThan(20);
    }
  });

  it("marks read-only tools so clients can reason about side effects", () => {
    expect(findTool("get_project_state")?.readOnly).toBe(true);
    expect(findTool("search_transcripts")?.readOnly).toBe(true);
    expect(findTool("add_clip")?.readOnly).toBe(false);
    expect(isKnownTool("nope")).toBe(false);
  });

  it("describes the catalog for the AI Director prompt", () => {
    const prompt = describeToolsForPrompt();
    expect(prompt).toContain("add_clip(asset_id*");
    expect(prompt.split("\n").length).toBe(TOOL_DEFINITIONS.length);
  });
});

describe("validateToolArguments", () => {
  it("rejects unknown tools and lists alternatives", () => {
    const result = validateToolArguments("make_movie_magic", {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("unknown tool");
      expect(result.error).toContain("add_clip");
    }
  });

  it("reports missing required arguments by name", () => {
    const result = validateToolArguments("add_clip", {});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("asset_id");
  });

  it("applies declared defaults", () => {
    const result = validateToolArguments("add_clip", { asset_id: "a" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.args.offset).toBe(0);
  });

  it("enforces string, number, integer, and boolean types", () => {
    const stringResult = validateToolArguments("add_clip", { asset_id: 42 });
    expect(stringResult.ok).toBe(false);
    if (!stringResult.ok) expect(stringResult.error).toContain("must be a string");

    const integerResult = validateToolArguments("add_sticker", {
      shape: "star",
      size: 12.5,
    });
    expect(integerResult.ok).toBe(false);
    if (!integerResult.ok) expect(integerResult.error).toContain("integer");

    const booleanResult = validateToolArguments("get_project_state", {
      include_assets: "yes",
    });
    expect(booleanResult.ok).toBe(false);
    if (!booleanResult.ok) expect(booleanResult.error).toContain("must be a boolean");
  });

  it("enforces enums and lists the allowed values", () => {
    const result = validateToolArguments("add_transition", { type: "warp" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("must be one of");
      expect(result.error).toContain("dissolve");
    }
  });

  it("enforces numeric bounds", () => {
    const tooBig = validateToolArguments("add_text_clip", {
      text: "hi",
      font_size: 5000,
    });
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) expect(tooBig.error).toContain("<=");

    const negative = validateToolArguments("add_clip", {
      asset_id: "a",
      start_time: -5,
    });
    expect(negative.ok).toBe(false);
    if (!negative.ok) expect(negative.error).toContain(">=");
  });

  it("passes free-form objects through untouched", () => {
    const result = validateToolArguments("apply_template", {
      template_id: "name-strap",
      texts: { name: "Ada", role: "Engineer" },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.args.texts).toEqual({ name: "Ada", role: "Engineer" });
    }
  });

  it("keeps unknown keys for forward compatibility", () => {
    const result = validateToolArguments("undo", { future_option: true });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.args.future_option).toBe(true);
  });

  it("rejects non-object arguments and treats null as empty", () => {
    const arrayResult = validateToolArguments("undo", [1, 2, 3]);
    expect(arrayResult.ok).toBe(false);
    if (!arrayResult.ok) expect(arrayResult.error).toContain("JSON object");

    const nullResult = validateToolArguments("undo", null);
    expect(nullResult.ok).toBe(true);
  });

  it("accepts valid calls for every tool using only required + defaulted args", () => {
    // Guards against schemas whose requirements can never be satisfied.
    for (const tool of TOOL_DEFINITIONS) {
      const args: Record<string, unknown> = {};
      for (const key of tool.inputSchema.required ?? []) {
        const schema = tool.inputSchema.properties?.[key];
        if (!schema) continue;
        switch (schema.type) {
          case "number":
          case "integer":
            args[key] = schema.minimum ?? 1;
            break;
          case "boolean":
            args[key] = true;
            break;
          case "array":
            args[key] = [];
            break;
          case "object":
            args[key] = {};
            break;
          default: {
            const sample = schema.enum?.[0] ?? "value";
            // Respect minLength so a strict-but-satisfiable schema is not flagged.
            const minLength = typeof schema.minLength === "number" ? schema.minLength : 0;
            args[key] =
              typeof sample === "string" && sample.length < minLength
                ? sample.padEnd(minLength, "x")
                : sample;
          }
        }
      }
      const result = validateToolArguments(tool.name, args);
      expect({ tool: tool.name, ok: result.ok, error: result.ok ? "" : result.error }).toEqual({
        tool: tool.name,
        ok: true,
        error: "",
      });
    }
  });
});
