import manifestJson from "../../mcp/tools.json";

/**
 * Schema subset used by the shared manifest. Mirrors the validator in
 * `src-tauri/src/mcp_tools.rs`, so the app and the MCP server reject exactly the
 * same calls.
 */
export interface ToolSchema {
  type?: "object" | "string" | "number" | "integer" | "boolean" | "array";
  properties?: Record<string, ToolSchema>;
  required?: string[];
  enum?: ToolArgumentValue[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  default?: ToolArgumentValue;
  items?: ToolSchema;
}

/**
 * Values a tool argument can hold after JSON decoding. Using a named type keeps
 * the validator honest about what it returns instead of leaking `unknown`.
 */
export type ToolArgumentValue =
  | string
  | number
  | boolean
  | null
  | ToolArgumentValue[]
  | { [key: string]: ToolArgumentValue };

export type ToolArguments = Record<string, ToolArgumentValue>;

export interface ToolDefinition {
  name: string;
  description: string;
  readOnly: boolean;
  inputSchema: ToolSchema;
}

interface ToolManifest {
  version: number;
  server?: { name?: string; instructions?: string };
  tools: ToolDefinition[];
}

// SAFETY: `mcp/tools.json` is a build-time asset; `tests/toolSchema.test.ts`
// asserts its shape (version, tools, schemas). The JSON import is typed by
// `resolveJsonModule` with widened literals, so it is narrowed once here rather
// than casting at every use site.
const manifest = manifestJson as unknown as ToolManifest;

export const TOOL_MANIFEST_VERSION = manifest.version;

export const TOOL_DEFINITIONS: ToolDefinition[] = manifest.tools;

export const SERVER_INSTRUCTIONS = manifest.server?.instructions ?? "";

const TOOLS_BY_NAME = new Map(TOOL_DEFINITIONS.map((tool) => [tool.name, tool]));

export function findTool(name: string): ToolDefinition | undefined {
  return TOOLS_BY_NAME.get(name);
}

export function isKnownTool(name: string): boolean {
  return TOOLS_BY_NAME.has(name);
}

export function toolNames(): string[] {
  return TOOL_DEFINITIONS.map((tool) => tool.name);
}

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function normalizeValue(
  value: ToolArgumentValue,
  schema: ToolSchema,
  name: string,
): ToolArgumentValue {
  if (schema.enum && !schema.enum.some((option) => option === value)) {
    const allowed = schema.enum.map((option) => JSON.stringify(option)).join(", ");
    return fail(`argument '${name}' must be one of [${allowed}] (got ${JSON.stringify(value)})`);
  }

  switch (schema.type) {
    case "string": {
      if (typeof value !== "string") {
        return fail(`argument '${name}' must be a string (got ${typeOf(value)})`);
      }
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        return fail(`argument '${name}' must be at least ${schema.minLength} character(s) long`);
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        return fail(`argument '${name}' must be at most ${schema.maxLength} character(s) long`);
      }
      return value;
    }
    case "number":
    case "integer": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return fail(`argument '${name}' must be a number (got ${typeOf(value)})`);
      }
      if (schema.type === "integer" && !Number.isInteger(value)) {
        return fail(`argument '${name}' must be an integer (got ${value})`);
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        return fail(`argument '${name}' must be >= ${schema.minimum} (got ${value})`);
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        return fail(`argument '${name}' must be <= ${schema.maximum} (got ${value})`);
      }
      return value;
    }
    case "boolean": {
      if (typeof value !== "boolean") {
        return fail(`argument '${name}' must be a boolean (got ${typeOf(value)})`);
      }
      return value;
    }
    case "object": {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return fail(`argument '${name}' must be an object (got ${typeOf(value)})`);
      }
      return normalizeObject(value as ToolArguments, schema, name);
    }
    case "array": {
      if (!Array.isArray(value)) {
        return fail(`argument '${name}' must be an array (got ${typeOf(value)})`);
      }
      if (!schema.items) return value;
      return value.map((item, index) =>
        normalizeValue(item, schema.items as ToolSchema, `${name}[${index}]`),
      );
    }
    default:
      return value;
  }
}

function normalizeObject(
  args: ToolArguments,
  schema: ToolSchema,
  path?: string,
): ToolArguments {
  for (const key of schema.required ?? []) {
    if (args[key] === undefined || args[key] === null) {
      return fail(
        path ? `missing required argument '${path}.${key}'` : `missing required argument '${key}'`,
      );
    }
  }

  const properties = schema.properties;
  if (!properties) return { ...args };

  const normalized: ToolArguments = {};
  // Forward-compatible: keep unknown keys rather than rejecting the call.
  for (const [key, value] of Object.entries(args)) {
    if (!(key in properties) && value !== undefined && value !== null) {
      normalized[key] = value;
    }
  }

  for (const [key, propertySchema] of Object.entries(properties)) {
    const value = args[key];
    if (value === undefined || value === null) {
      if (propertySchema.default !== undefined) {
        normalized[key] = propertySchema.default;
      }
      continue;
    }
    normalized[key] = normalizeValue(value, propertySchema, path ? `${path}.${key}` : key);
  }

  return normalized;
}

/** Thrown internally so `normalizeValue` can stay expression-shaped. */
class ToolArgumentError extends Error {}

function fail(message: string): never {
  throw new ToolArgumentError(message);
}

export type ValidationResult =
  | { ok: true; args: ToolArguments }
  | { ok: false; error: string };

/**
 * Validate and normalise tool arguments against the shared manifest.
 *
 * Returns the arguments with defaults applied, or an error naming the offending
 * argument.
 */
export function validateToolArguments(
  name: string,
  args: unknown,
): ValidationResult {
  const tool = findTool(name);
  if (!tool) {
    return {
      ok: false,
      error: `unknown tool '${name}'. Known tools: ${toolNames().join(", ")}`,
    };
  }

  if (args !== undefined && args !== null && (typeof args !== "object" || Array.isArray(args))) {
    return {
      ok: false,
      error: `arguments for '${name}' must be a JSON object (got ${typeOf(args)})`,
    };
  }

  try {
    return {
      ok: true,
      args: normalizeObject((args as ToolArguments) ?? {}, tool.inputSchema),
    };
  } catch (error) {
    if (error instanceof ToolArgumentError) {
      return { ok: false, error: error.message };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Render the catalog as a compact prompt section for the AI Director, so the
 * in-app chat advertises exactly the tools the MCP server does.
 */
export function describeToolsForPrompt(): string {
  return TOOL_DEFINITIONS.map((tool) => {
    const required = tool.inputSchema.required ?? [];
    const optional = Object.keys(tool.inputSchema.properties ?? {}).filter(
      (key) => !required.includes(key),
    );
    const args = [
      ...required.map((key) => `${key}*`),
      ...optional,
    ].join(", ");
    return `- ${tool.name}(${args}): ${tool.description}`;
  }).join("\n");
}
