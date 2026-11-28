//! Single source of truth for the MCP tool catalog.
//!
//! The manifest lives in `mcp/tools.json` and is compiled into the binary *and*
//! imported by the TypeScript tool registry, so the app, the bridge, and the
//! standalone server can never drift apart.
//!
//! [`validate_arguments`] performs schema-driven normalisation before a tool is
//! dispatched: required arguments are enforced, enums are checked, numeric
//! bounds are clamped-reported, and declared defaults are filled in.

use serde_json::{json, Map, Value};
use std::sync::OnceLock;

const MANIFEST_JSON: &str = include_str!("../../mcp/tools.json");

#[derive(Debug, Clone)]
pub struct ToolDef {
    pub name: String,
    pub description: String,
    pub read_only: bool,
    pub input_schema: Value,
}

fn manifest() -> &'static Value {
    static MANIFEST: OnceLock<Value> = OnceLock::new();
    MANIFEST.get_or_init(|| {
        serde_json::from_str(MANIFEST_JSON).unwrap_or_else(|error| {
            eprintln!("mcp tools manifest is invalid: {}", error);
            json!({ "version": 0, "tools": [] })
        })
    })
}

fn tool_defs() -> &'static [ToolDef] {
    static TOOLS: OnceLock<Vec<ToolDef>> = OnceLock::new();
    TOOLS.get_or_init(|| {
        manifest()
            .get("tools")
            .and_then(|tools| tools.as_array())
            .map(|tools| {
                tools
                    .iter()
                    .filter_map(|tool| {
                        Some(ToolDef {
                            name: tool.get("name")?.as_str()?.to_string(),
                            description: tool
                                .get("description")
                                .and_then(|d| d.as_str())
                                .unwrap_or("")
                                .to_string(),
                            read_only: tool
                                .get("readOnly")
                                .and_then(|r| r.as_bool())
                                .unwrap_or(false),
                            input_schema: tool
                                .get("inputSchema")
                                .cloned()
                                .unwrap_or_else(|| json!({ "type": "object", "properties": {} })),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    })
}

/// Every tool in the catalog.
pub fn tools() -> &'static [ToolDef] {
    tool_defs()
}

/// Look up a tool by name.
pub fn find(name: &str) -> Option<&'static ToolDef> {
    tool_defs().iter().find(|tool| tool.name == name)
}

pub fn tool_names() -> Vec<&'static str> {
    tool_defs().iter().map(|tool| tool.name.as_str()).collect()
}

pub fn server_name() -> String {
    manifest()
        .get("server")
        .and_then(|server| server.get("name"))
        .and_then(|name| name.as_str())
        .unwrap_or("clipper-mcp")
        .to_string()
}

pub fn server_instructions() -> String {
    manifest()
        .get("server")
        .and_then(|server| server.get("instructions"))
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .to_string()
}

/// The `tools/list` payload, including read-only annotations.
pub fn tools_list() -> Value {
    let tools: Vec<Value> = tool_defs()
        .iter()
        .map(|tool| {
            json!({
                "name": tool.name,
                "description": tool.description,
                "inputSchema": tool.input_schema,
                "annotations": {
                    "readOnlyHint": tool.read_only,
                    "title": tool.name.replace('_', " "),
                }
            })
        })
        .collect();
    json!({ "tools": tools })
}

fn type_name(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

fn normalize(value: &Value, schema: &Value, name: &str) -> Result<Value, String> {
    let expected = schema.get("type").and_then(|t| t.as_str());

    if let Some(options) = schema.get("enum").and_then(|e| e.as_array()) {
        if !options.iter().any(|option| option == value) {
            let allowed: Vec<String> = options
                .iter()
                .map(|option| match option {
                    Value::String(s) => format!("\"{}\"", s),
                    other => other.to_string(),
                })
                .collect();
            return Err(format!(
                "argument '{}' must be one of [{}] (got {})",
                name,
                allowed.join(", "),
                value
            ));
        }
    }

    match expected {
        Some("string") => {
            let text = value.as_str().ok_or_else(|| {
                format!(
                    "argument '{}' must be a string (got {})",
                    name,
                    type_name(value)
                )
            })?;
            if let Some(min) = schema.get("minLength").and_then(|v| v.as_u64()) {
                if (text.chars().count() as u64) < min {
                    return Err(format!(
                        "argument '{}' must be at least {} character(s) long",
                        name, min
                    ));
                }
            }
            if let Some(max) = schema.get("maxLength").and_then(|v| v.as_u64()) {
                if (text.chars().count() as u64) > max {
                    return Err(format!(
                        "argument '{}' must be at most {} character(s) long",
                        name, max
                    ));
                }
            }
            Ok(value.clone())
        }
        Some("number") | Some("integer") => {
            let number = value.as_f64().ok_or_else(|| {
                format!(
                    "argument '{}' must be a number (got {})",
                    name,
                    type_name(value)
                )
            })?;
            if expected == Some("integer") && number.fract() != 0.0 {
                return Err(format!(
                    "argument '{}' must be an integer (got {})",
                    name, number
                ));
            }
            if let Some(min) = schema.get("minimum").and_then(|v| v.as_f64()) {
                if number < min {
                    return Err(format!(
                        "argument '{}' must be >= {} (got {})",
                        name, min, number
                    ));
                }
            }
            if let Some(max) = schema.get("maximum").and_then(|v| v.as_f64()) {
                if number > max {
                    return Err(format!(
                        "argument '{}' must be <= {} (got {})",
                        name, max, number
                    ));
                }
            }
            Ok(value.clone())
        }
        Some("boolean") => {
            if !value.is_boolean() {
                return Err(format!(
                    "argument '{}' must be a boolean (got {})",
                    name,
                    type_name(value)
                ));
            }
            Ok(value.clone())
        }
        Some("object") => {
            let object = value.as_object().ok_or_else(|| {
                format!(
                    "argument '{}' must be an object (got {})",
                    name,
                    type_name(value)
                )
            })?;
            Ok(Value::Object(normalize_object(object, schema, Some(name))?))
        }
        Some("array") => {
            let array = value.as_array().ok_or_else(|| {
                format!(
                    "argument '{}' must be an array (got {})",
                    name,
                    type_name(value)
                )
            })?;
            match schema.get("items") {
                Some(item_schema) => {
                    let mut items = Vec::with_capacity(array.len());
                    for (index, item) in array.iter().enumerate() {
                        items.push(normalize(
                            item,
                            item_schema,
                            &format!("{}[{}]", name, index),
                        )?);
                    }
                    Ok(Value::Array(items))
                }
                None => Ok(value.clone()),
            }
        }
        // No declared type (e.g. free-form objects): accept as-is.
        _ => Ok(value.clone()),
    }
}

/// Validate one object against `schema`.
///
/// `path` is the dotted path used in error messages, so a nested failure names
/// `speed_curve[1].speed` instead of just `speed`.
fn normalize_object(
    args: &Map<String, Value>,
    schema: &Value,
    path: Option<&str>,
) -> Result<Map<String, Value>, String> {
    let properties = schema.get("properties").and_then(|p| p.as_object());

    if let Some(required) = schema.get("required").and_then(|r| r.as_array()) {
        for key in required.iter().filter_map(|value| value.as_str()) {
            match args.get(key) {
                Some(Value::Null) | None => {
                    return Err(match path {
                        Some(prefix) => {
                            format!("missing required argument '{}.{}'", prefix, key)
                        }
                        None => format!("missing required argument '{}'", key),
                    })
                }
                Some(_) => {}
            }
        }
    }

    let mut normalized = Map::new();
    match properties {
        Some(properties) => {
            // Copy through unknown keys so forward-compatible clients still work.
            for (key, value) in args {
                if !properties.contains_key(key) && !value.is_null() {
                    normalized.insert(key.clone(), value.clone());
                }
            }
            for (key, property_schema) in properties {
                match args.get(key) {
                    Some(Value::Null) | None => {
                        if let Some(default) = property_schema.get("default") {
                            normalized.insert(key.clone(), default.clone());
                        }
                    }
                    Some(value) => {
                        let nested = match path {
                            Some(prefix) => format!("{}.{}", prefix, key),
                            None => key.clone(),
                        };
                        normalized.insert(key.clone(), normalize(value, property_schema, &nested)?);
                    }
                }
            }
        }
        None => {
            for (key, value) in args {
                if !value.is_null() {
                    normalized.insert(key.clone(), value.clone());
                }
            }
        }
    }
    Ok(normalized)
}

/// Validate and normalise tool arguments against the manifest schema.
///
/// Returns the arguments with defaults applied, or a human-readable error that
/// names the offending argument and the expected shape.
pub fn validate_arguments(name: &str, args: &Value) -> Result<Value, String> {
    let tool = find(name).ok_or_else(|| {
        format!(
            "unknown tool '{}'. Known tools: {}",
            name,
            tool_names().join(", ")
        )
    })?;

    let empty = Map::new();
    let object = match args {
        Value::Null => &empty,
        Value::Object(map) => map,
        other => {
            return Err(format!(
                "arguments for '{}' must be a JSON object (got {})",
                name,
                type_name(other)
            ))
        }
    };

    Ok(Value::Object(normalize_object(
        object,
        &tool.input_schema,
        None,
    )?))
}

// ---------------------------------------------------------------------------
// Shared JSON-RPC / MCP response helpers
// ---------------------------------------------------------------------------

/// MCP `tools/call` success payload.
pub fn tool_success(result: Value) -> Value {
    let text = match &result {
        Value::String(text) => text.clone(),
        Value::Null => "ok".to_string(),
        other => serde_json::to_string_pretty(other).unwrap_or_else(|_| other.to_string()),
    };
    json!({
        "content": [{ "type": "text", "text": text }],
        "structuredContent": result,
        "isError": false,
    })
}

/// MCP `tools/call` failure payload.
///
/// Tool failures belong in the result with `isError: true`; JSON-RPC errors are
/// reserved for protocol problems (unknown method, invalid params).
pub fn tool_error(message: &str) -> Value {
    json!({
        "content": [{ "type": "text", "text": message }],
        "isError": true,
    })
}

/// The `initialize` result shared by the bridge and the standalone server.
pub fn initialize_response(version: &str) -> Value {
    json!({
        "protocolVersion": "2024-11-05",
        "capabilities": {
            "tools": { "listChanged": false },
        },
        "serverInfo": {
            "name": server_name(),
            "version": version,
        },
        "instructions": server_instructions(),
    })
}

pub fn jsonrpc_success(id: Option<Value>, result: Value) -> Value {
    let mut out = json!({ "jsonrpc": "2.0", "result": result });
    if let Some(id) = id {
        out["id"] = id;
    }
    out
}

pub fn jsonrpc_error(id: Option<Value>, code: i32, message: String) -> Value {
    let mut out = json!({
        "jsonrpc": "2.0",
        "error": { "code": code, "message": message }
    });
    if let Some(id) = id {
        out["id"] = id;
    }
    out
}

/// Compact tool list for the AI Director system prompt.
///
/// Generated from the same manifest the MCP server advertises, so the in-app
/// director and external MCP clients see one catalog.
pub fn prompt_tool_list() -> String {
    tools()
        .iter()
        .map(|tool| {
            let required = tool
                .input_schema
                .get("required")
                .and_then(|value| value.as_array())
                .cloned()
                .unwrap_or_default();
            let required_names: Vec<&str> =
                required.iter().filter_map(|value| value.as_str()).collect();

            let optional: Vec<String> = tool
                .input_schema
                .get("properties")
                .and_then(|value| value.as_object())
                .map(|properties| {
                    properties
                        .keys()
                        .filter(|key| !required_names.contains(&key.as_str()))
                        .cloned()
                        .collect()
                })
                .unwrap_or_default();

            let mut args: Vec<String> = required_names
                .iter()
                .map(|name| format!("{}*", name))
                .collect();
            args.extend(optional);

            format!("- {}({}): {}", tool.name, args.join(", "), tool.description)
        })
        .collect::<Vec<_>>()
        .join(
            "
",
        )
}

/// True when the tool can run inside the standalone server without the app.
///
/// Everything else needs the live project (state, credentials, or the media
/// engine hosted by the app) and is proxied over the bridge.
pub fn is_local_tool(name: &str) -> bool {
    matches!(
        name,
        "get_media_metadata"
            | "get_environment_status"
            | "generate_captions"
            | "suggest_cuts"
            | "analyze_color"
            | "detect_beats"
            | "analyze_scenes"
            | "list_stickers"
            | "add_asset"
            | "add_clip"
            | "export_timeline"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_loads_without_duplicates() {
        let tools = tools();
        assert!(
            tools.len() >= 30,
            "expected a rich catalog, got {}",
            tools.len()
        );
        let mut names: Vec<&str> = tools.iter().map(|tool| tool.name.as_str()).collect();
        names.sort_unstable();
        let unique = names.len();
        names.dedup();
        assert_eq!(names.len(), unique, "duplicate tool names in the manifest");
    }

    #[test]
    fn every_tool_declares_an_object_schema_and_description() {
        for tool in tools() {
            assert_eq!(
                tool.input_schema.get("type").and_then(|t| t.as_str()),
                Some("object"),
                "{} must declare an object schema",
                tool.name
            );
            assert!(
                tool.description.len() > 20,
                "{} needs a useful description",
                tool.name
            );
        }
    }

    #[test]
    fn read_only_tools_are_flagged() {
        assert!(find("get_project_state").expect("tool").read_only);
        assert!(find("search_transcripts").expect("tool").read_only);
        assert!(!find("add_clip").expect("tool").read_only);
    }

    #[test]
    fn tools_list_includes_annotations() {
        let list = tools_list();
        let first = list
            .get("tools")
            .and_then(|t| t.as_array())
            .and_then(|tools| tools.first())
            .expect("first tool");
        assert!(first.get("annotations").is_some());
        assert!(first["annotations"].get("readOnlyHint").is_some());
    }

    #[test]
    fn missing_required_argument_is_reported() {
        let error = validate_arguments("add_clip", &json!({})).expect_err("should fail");
        assert!(error.contains("asset_id"), "error was: {}", error);
    }

    #[test]
    fn defaults_are_applied() {
        let args =
            validate_arguments("add_clip", &json!({ "asset_id": "asset-1" })).expect("valid");
        assert_eq!(args["offset"], json!(0));
    }

    #[test]
    fn wrong_types_and_enums_are_rejected() {
        let type_error =
            validate_arguments("add_clip", &json!({ "asset_id": 42 })).expect_err("type");
        assert!(type_error.contains("must be a string"), "{}", type_error);

        let enum_error =
            validate_arguments("add_transition", &json!({ "type": "warp" })).expect_err("enum");
        assert!(enum_error.contains("must be one of"), "{}", enum_error);
        assert!(enum_error.contains("dissolve"), "{}", enum_error);
    }

    #[test]
    fn nested_schema_errors_name_the_full_path() {
        // An array of objects: the failure must point at the offending point,
        // not merely at a property called "speed".
        let error = validate_arguments(
            "set_clip_properties",
            &json!({
                "clip_id": "clip-1",
                "speed_curve": [
                    { "time": 0, "speed": 1 },
                    { "time": 2, "speed": 50 }
                ]
            }),
        )
        .expect_err("nested bound");
        assert!(error.contains("speed_curve[1].speed"), "{}", error);
    }

    #[test]
    fn nested_defaults_are_applied_to_array_items() {
        let args = validate_arguments(
            "set_clip_properties",
            &json!({ "clip_id": "clip-1", "speed_curve": [{ "time": 0, "speed": 1 }] }),
        )
        .expect("valid");
        let points = args["speed_curve"].as_array().expect("array");
        assert_eq!(points.len(), 1);
        assert_eq!(points[0]["interpolation"], json!("linear"));
    }

    #[test]
    fn nested_required_fields_are_enforced() {
        let error = validate_arguments(
            "set_clip_properties",
            &json!({ "clip_id": "clip-1", "speed_curve": [{ "time": 0 }] }),
        )
        .expect_err("nested required");
        assert!(error.contains("speed_curve[0].speed"), "{}", error);
    }

    #[test]
    fn numeric_bounds_and_integers_are_enforced() {
        let too_big =
            validate_arguments("add_text_clip", &json!({ "text": "hi", "font_size": 5000 }))
                .expect_err("max");
        assert!(too_big.contains("<="), "{}", too_big);

        let fractional =
            validate_arguments("add_sticker", &json!({ "shape": "star", "size": 512.5 }))
                .expect_err("integer");
        assert!(fractional.contains("integer"), "{}", fractional);

        let negative =
            validate_arguments("add_clip", &json!({ "asset_id": "a", "start_time": -5 }))
                .expect_err("minimum");
        assert!(negative.contains(">="), "{}", negative);
    }

    #[test]
    fn unknown_tool_lists_alternatives() {
        let error = validate_arguments("make_movie_magic", &json!({})).expect_err("unknown");
        assert!(error.contains("unknown tool"));
        assert!(error.contains("add_clip"));
    }

    #[test]
    fn free_form_objects_pass_through() {
        let args = validate_arguments(
            "apply_template",
            &json!({ "template_id": "name-strap", "texts": { "name": "Ada" } }),
        )
        .expect("valid");
        assert_eq!(args["texts"]["name"], json!("Ada"));
    }

    #[test]
    fn non_object_arguments_are_rejected() {
        let error = validate_arguments("undo", &json!([1, 2, 3])).expect_err("array");
        assert!(error.contains("JSON object"), "{}", error);
    }

    #[test]
    fn null_arguments_are_treated_as_empty() {
        let args = validate_arguments("undo", &Value::Null).expect("valid");
        assert_eq!(args, json!({}));
    }
}
