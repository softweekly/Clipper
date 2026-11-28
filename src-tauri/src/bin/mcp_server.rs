//! Standalone stdio MCP server for Clipper.
//!
//! When the Clipper app is running it transparently proxies every JSON-RPC
//! message to the live app (via the local bridge) so tools operate on the real
//! project, credentials, and media engine.
//!
//! When the app is not running it serves the subset of tools that make sense on
//! their own (media probing, captions, scene detection, colour analysis, sticker
//! listing, and a lightweight in-memory project). Everything else returns a
//! clear error explaining that the app must be started.
//!
//! Tool discovery, schemas, and validation all come from the shared manifest in
//! `mcp/tools.json`, so this server and the app can never advertise different
//! tool sets.

use app::ai_engine::AiEngine;
use app::analysis_engine;
use app::mcp_tools;
use app::media_engine::{AudioMixClip, CaptionSegment, MediaEngine, RenderSegment};
use app::project_manager::{Asset, Clip, ProjectState};
use app::sticker_engine;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Write};
use std::net::TcpStream;
use std::path::Path;
use std::sync::mpsc::{channel, Sender};
use std::thread;

#[derive(Debug, Serialize, Deserialize)]
struct JsonRpcRequest {
    jsonrpc: String,
    id: Option<Value>,
    method: String,
    #[serde(default)]
    params: Option<Value>,
}

/// Small in-memory project used only when the app is not running.
struct LocalServer {
    state: ProjectState,
}

impl LocalServer {
    fn new() -> Self {
        Self {
            state: ProjectState::new(),
        }
    }

    fn handle_request(&mut self, request: JsonRpcRequest) -> Option<String> {
        let id = request.id.clone();
        let response = match request.method.as_str() {
            "initialize" => mcp_tools::jsonrpc_success(
                id,
                mcp_tools::initialize_response(env!("CARGO_PKG_VERSION")),
            ),
            "notifications/initialized"
            | "initialized"
            | "logging/setLevel"
            | "logging/set_level" => mcp_tools::jsonrpc_success(id, Value::Null),
            "ping" => mcp_tools::jsonrpc_success(id, json!({})),
            "tools/list" => mcp_tools::jsonrpc_success(id, mcp_tools::tools_list()),
            "resources/list" => mcp_tools::jsonrpc_success(id, json!({ "resources": [] })),
            "resources/templates/list" => {
                mcp_tools::jsonrpc_success(id, json!({ "resourceTemplates": [] }))
            }
            "prompts/list" => mcp_tools::jsonrpc_success(id, json!({ "prompts": [] })),
            "get_state" => mcp_tools::jsonrpc_success(
                id,
                json!({
                    "assets": self.state.assets.len(),
                    "clips": self.state.clips.len(),
                    "source": "standalone",
                }),
            ),
            "tools/call" => {
                let params = request.params.unwrap_or(json!({}));
                let name = params
                    .get("name")
                    .and_then(|n| n.as_str())
                    .unwrap_or("")
                    .to_string();
                let raw_args = params.get("arguments").cloned().unwrap_or(json!({}));

                match mcp_tools::validate_arguments(&name, &raw_args) {
                    Err(message) => mcp_tools::jsonrpc_error(id, -32602, message),
                    Ok(args) => match self.call_tool(&name, &args) {
                        Ok(result) => {
                            mcp_tools::jsonrpc_success(id, mcp_tools::tool_success(result))
                        }
                        Err(message) => {
                            mcp_tools::jsonrpc_success(id, mcp_tools::tool_error(&message))
                        }
                    },
                }
            }
            other => mcp_tools::jsonrpc_error(id, -32601, format!("Method not found: {}", other)),
        };

        serde_json::to_string(&response).ok()
    }

    fn call_tool(&mut self, name: &str, args: &Value) -> Result<Value, String> {
        if !mcp_tools::is_local_tool(name) {
            return Err(format!(
                "Tool '{}' needs the running Clipper app (project state, credentials, or the app-hosted media engine).\n\
                 Start Clipper; this server will then proxy tool calls to it automatically.\n\
                 Tools available without the app: {}.",
                name,
                mcp_tools::tool_names()
                    .into_iter()
                    .filter(|tool| mcp_tools::is_local_tool(tool))
                    .collect::<Vec<_>>()
                    .join(", ")
            ));
        }

        match name {
            "get_media_metadata" => {
                let path = required_str(args, "path")?;
                let metadata = MediaEngine::get_metadata(Path::new(&path))?;
                Ok(metadata)
            }
            "get_environment_status" => Ok(json!({
                "ffmpeg": {
                    "available": std::process::Command::new("ffmpeg").arg("-version").output().is_ok(),
                },
                "whisper": {
                    "available": AiEngine::discover_whisper_binary().is_some(),
                },
                "ollama": {
                    "reachable": std::net::TcpStream::connect(("127.0.0.1", 11434)).is_ok(),
                },
                "encoders": MediaEngine::detect_hw_encoders(),
                "project": {
                    "source": "standalone",
                    "assets": self.state.assets.len(),
                    "clips": self.state.clips.len(),
                },
            })),
            "list_stickers" => {
                let stickers = sticker_engine::list()?;
                Ok(json!({
                    "count": stickers.len(),
                    "stickers": stickers,
                }))
            }
            "generate_captions" => {
                let path = required_str(args, "path").map_err(|_| {
                    "generate_captions without the app needs an absolute 'path' (asset ids only resolve inside Clipper).".to_string()
                })?;
                let runtime = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
                let segments = runtime
                    .block_on(AiEngine::transcribe(Path::new(&path)))
                    .map_err(|e| e.to_string())?;
                Ok(json!({
                    "path": path,
                    "segment_count": segments.len(),
                    "segments": segments
                        .iter()
                        .map(|segment| json!({
                            "start": segment.start,
                            "end": segment.end,
                            "text": segment.text,
                        }))
                        .collect::<Vec<_>>(),
                }))
            }
            "suggest_cuts" => {
                let path = resolve_path(args, &self.state).ok_or_else(|| {
                    "suggest_cuts needs a 'path' or an 'asset_id' known to the standalone project."
                        .to_string()
                })?;
                let threshold = number(args, "threshold").unwrap_or(0.35);
                let min_scene_length = number(args, "min_scene_length").unwrap_or(1.0);
                let cuts =
                    analysis_engine::detect_scenes(Path::new(&path), threshold, min_scene_length)?;
                Ok(json!({
                    "path": path,
                    "threshold": threshold,
                    "min_scene_length": min_scene_length,
                    "cuts": cuts,
                }))
            }
            "analyze_color" => {
                let path = resolve_path(args, &self.state).ok_or_else(|| {
                    "analyze_color needs a 'path' or an 'asset_id' known to the standalone project."
                        .to_string()
                })?;
                let at = number(args, "at").unwrap_or(0.0);
                let stats = analysis_engine::analyze_color(Path::new(&path), at)?;
                Ok(json!({ "path": path, "at": at, "stats": stats }))
            }
            "add_asset" => {
                let path = required_str(args, "path")?;
                let metadata = MediaEngine::get_metadata(Path::new(&path))?;
                let duration = metadata
                    .get("format")
                    .and_then(|format| format.get("duration"))
                    .and_then(|value| value.as_str())
                    .and_then(|value| value.parse::<f64>().ok())
                    .unwrap_or(0.0);
                let stream = metadata
                    .get("streams")
                    .and_then(|streams| streams.as_array())
                    .and_then(|streams| streams.first());
                let width = stream
                    .and_then(|stream| stream.get("width"))
                    .and_then(|value| value.as_u64())
                    .unwrap_or(0) as u32;
                let height = stream
                    .and_then(|stream| stream.get("height"))
                    .and_then(|value| value.as_u64())
                    .unwrap_or(0) as u32;
                let id = random_id();
                let name = Path::new(&path)
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or(&path)
                    .to_string();
                self.state.assets.insert(
                    id.clone(),
                    Asset {
                        id: id.clone(),
                        path: path.clone(),
                        name: name.clone(),
                        duration,
                        width,
                        height,
                    },
                );
                Ok(json!({
                    "asset_id": id,
                    "path": path,
                    "name": name,
                    "duration": duration,
                    "width": width,
                    "height": height,
                    "note": "standalone project (not the running app)",
                }))
            }
            "add_clip" => {
                let asset_id = required_str(args, "asset_id")?;
                let asset = self.state.assets.get(&asset_id).ok_or_else(|| {
                    format!("asset '{}' is not in the standalone project", asset_id)
                })?;
                let start_time = number(args, "start_time").unwrap_or(0.0);
                let duration = number(args, "duration").unwrap_or(asset.duration);
                let offset = number(args, "offset").unwrap_or(0.0);
                let id = random_id();
                self.state.clips.insert(
                    id.clone(),
                    Clip {
                        id: id.clone(),
                        asset_id,
                        start_time,
                        trim_start: offset,
                        duration,
                        layer: 0,
                        x: 0.0,
                        y: 0.0,
                        width: asset.width as f32,
                        height: asset.height as f32,
                        effects: Vec::new(),
                    },
                );
                Ok(json!({
                    "clip_id": id,
                    "start_time": start_time,
                    "duration": duration,
                    "offset": offset,
                }))
            }
            "export_timeline" => {
                let output_path = required_str(args, "output_path")?;
                let mut clips: Vec<&Clip> = self.state.clips.values().collect();
                if clips.is_empty() {
                    return Err(
                        "the standalone project has no clips; add_asset + add_clip first"
                            .to_string(),
                    );
                }
                clips.sort_by(|a, b| {
                    a.start_time
                        .partial_cmp(&b.start_time)
                        .unwrap_or(std::cmp::Ordering::Equal)
                });

                let segments: Vec<RenderSegment> = clips
                    .iter()
                    .map(|clip| {
                        let asset = self.state.assets.get(&clip.asset_id).ok_or_else(|| {
                            format!("clip '{}' references a missing asset", clip.id)
                        })?;
                        Ok(RenderSegment {
                            duration: clip.duration,
                            path: Some(asset.path.clone()),
                            offset: Some(clip.trim_start),
                            filter: None,
                            layers: None,
                            transition: None,
                        })
                    })
                    .collect::<Result<Vec<_>, String>>()?;

                MediaEngine::render_timeline(
                    &segments,
                    Path::new(&output_path),
                    (1920, 1080),
                    30,
                    &[] as &[CaptionSegment],
                    &[] as &[AudioMixClip],
                    args.get("codec").and_then(|value| value.as_str()),
                    args.get("bitrate").and_then(|value| value.as_str()),
                    None,
                    None,
                    None,
                )?;
                Ok(json!({
                    "output_path": output_path,
                    "segments": segments.len(),
                    "note": "standalone project (not the running app)",
                }))
            }
            other => Err(format!(
                "Tool '{}' is not implemented by the standalone server",
                other
            )),
        }
    }
}

fn required_str(args: &Value, key: &str) -> Result<String, String> {
    args.get(key)
        .and_then(|value| value.as_str())
        .map(|value| value.to_string())
        .ok_or_else(|| format!("missing '{}'", key))
}

fn number(args: &Value, key: &str) -> Option<f64> {
    args.get(key).and_then(|value| value.as_f64())
}

fn resolve_path(args: &Value, state: &ProjectState) -> Option<String> {
    if let Some(path) = args.get("path").and_then(|value| value.as_str()) {
        return Some(path.to_string());
    }
    let asset_id = args.get("asset_id").and_then(|value| value.as_str())?;
    state.assets.get(asset_id).map(|asset| asset.path.clone())
}

fn random_id() -> String {
    let mut bytes = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

fn app_port() -> Option<u16> {
    let dir = dirs::data_local_dir()?.join("clipper");
    let raw = std::fs::read_to_string(dir.join("mcp-port.txt")).ok()?;
    raw.trim().parse().ok()
}

fn connect_app() -> Option<TcpStream> {
    let port = app_port()?;
    let addr = format!("127.0.0.1:{}", port);
    TcpStream::connect(&addr).ok()
}

/// Forward stdin/stdout to the running app's bridge.
fn run_proxy(mut stream: TcpStream, stdout_tx: Sender<String>) {
    let mut reader = BufReader::new(stream.try_clone().expect("clone stream"));
    thread::spawn(move || {
        let mut line = String::new();
        while let Ok(n) = reader.read_line(&mut line) {
            if n == 0 {
                break;
            }
            if stdout_tx.send(line.clone()).is_err() {
                break;
            }
            line.clear();
        }
    });

    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        match line {
            Ok(l) if !l.trim().is_empty() => {
                if stream.write_all(l.as_bytes()).is_err() {
                    break;
                }
                if stream.write_all(b"\n").is_err() {
                    break;
                }
                if stream.flush().is_err() {
                    break;
                }
            }
            Ok(_) => {}
            Err(_) => break,
        }
    }
}

fn run_local(server: &mut LocalServer, stdout_tx: Sender<String>) {
    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(l) => l,
            Err(_) => break,
        };
        if line.trim().is_empty() {
            continue;
        }
        let request: JsonRpcRequest = match serde_json::from_str(&line) {
            Ok(request) => request,
            Err(error) => {
                let response =
                    mcp_tools::jsonrpc_error(None, -32700, format!("Parse error: {}", error));
                if let Ok(text) = serde_json::to_string(&response) {
                    let _ = stdout_tx.send(text);
                }
                continue;
            }
        };
        if let Some(text) = server.handle_request(request) {
            let _ = stdout_tx.send(text);
        }
    }
}

fn main() {
    let (stdout_tx, stdout_rx) = channel::<String>();

    thread::spawn(move || {
        let mut stdout = io::stdout().lock();
        while let Ok(line) = stdout_rx.recv() {
            let _ = stdout.write_all(line.as_bytes());
            let _ = stdout.write_all(b"\n");
            let _ = stdout.flush();
        }
    });

    if let Some(stream) = connect_app() {
        run_proxy(stream, stdout_tx);
    } else {
        let mut server = LocalServer::new();
        run_local(&mut server, stdout_tx);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(method: &str, params: Option<Value>) -> Value {
        let request = JsonRpcRequest {
            jsonrpc: "2.0".to_string(),
            id: Some(json!(1)),
            method: method.to_string(),
            params,
        };
        let mut server = LocalServer::new();
        let text = server
            .handle_request(request)
            .expect("method should return a response");
        serde_json::from_str(&text).expect("response should be JSON")
    }

    #[test]
    fn tools_list_matches_the_shared_manifest() {
        let response = call("tools/list", None);
        let tools = response["result"]["tools"].as_array().expect("tools array");
        assert_eq!(tools.len(), mcp_tools::tools().len());
    }

    #[test]
    fn unknown_method_is_a_jsonrpc_error() {
        let response = call("does/not/exist", None);
        assert_eq!(response["error"]["code"], json!(-32601));
    }

    #[test]
    fn app_only_tool_explains_that_the_app_is_required() {
        let response = call(
            "tools/call",
            Some(json!({ "name": "get_project_state", "arguments": {} })),
        );
        assert_eq!(response["result"]["isError"], json!(true));
        let text = response["result"]["content"][0]["text"]
            .as_str()
            .unwrap_or_default();
        assert!(text.contains("running Clipper app"), "{}", text);
        assert!(text.contains("get_media_metadata"), "{}", text);
    }

    #[test]
    fn invalid_arguments_are_rejected_before_dispatch() {
        let response = call(
            "tools/call",
            Some(json!({ "name": "get_media_metadata", "arguments": {} })),
        );
        assert_eq!(response["error"]["code"], json!(-32602));
        assert!(response["error"]["message"]
            .as_str()
            .unwrap_or_default()
            .contains("path"));
    }

    #[test]
    fn local_tools_report_the_standalone_project() {
        let response = call(
            "tools/call",
            Some(json!({ "name": "get_environment_status", "arguments": {} })),
        );
        assert_eq!(response["result"]["isError"], json!(false));
        let structured = &response["result"]["structuredContent"];
        assert_eq!(structured["project"]["source"], json!("standalone"));
        assert!(structured["encoders"].is_array());
    }

    #[test]
    fn ping_and_resource_probes_are_supported() {
        assert_eq!(call("ping", None)["result"], json!({}));
        assert_eq!(
            call("resources/list", None)["result"]["resources"],
            json!([])
        );
        assert_eq!(call("prompts/list", None)["result"]["prompts"], json!([]));
    }
}
