use app::ai_engine::AiEngine;
use app::media_engine::{CaptionSegment, MediaEngine, RenderSegment};
use app::project_manager::{Asset, Clip, ProjectState};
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

#[derive(Debug, Serialize)]
struct JsonRpcResponse {
    jsonrpc: String,
    id: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<JsonRpcError>,
}

#[derive(Debug, Serialize)]
struct JsonRpcError {
    code: i32,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Value>,
}

struct McpServer {
    state: ProjectState,
}

impl McpServer {
    fn new() -> Self {
        Self {
            state: ProjectState::new(),
        }
    }

    fn handle_request_to_string(&mut self, request: JsonRpcRequest) -> Option<String> {
        match request.method.as_str() {
            "initialize" => Some(
                serde_json::to_string(&JsonRpcResponse {
                    jsonrpc: "2.0".to_string(),
                    id: request.id,
                    result: Some(json!({
                        "protocolVersion": "2024-11-05",
                        "capabilities": { "tools": {} },
                        "serverInfo": {
                            "name": "clipper-mcp-server",
                            "version": env!("CARGO_PKG_VERSION")
                        }
                    })),
                    error: None,
                })
                .ok()?,
            ),
            "notifications/initialized" | "initialized" => None,
            "tools/list" => Some(
                serde_json::to_string(&JsonRpcResponse {
                    jsonrpc: "2.0".to_string(),
                    id: request.id,
                    result: Some(json!({
                        "tools": [
                            {
                                "name": "get_media_metadata",
                                "description": "Extract metadata from a media file using ffprobe.",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": { "path": { "type": "string" } },
                                    "required": ["path"]
                                }
                            },
                            {
                                "name": "add_asset",
                                "description": "Add a media asset to the project by path.",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": { "path": { "type": "string" } },
                                    "required": ["path"]
                                }
                            },
                            {
                                "name": "add_clip",
                                "description": "Add a clip to the timeline referencing an asset.",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": {
                                        "asset_id": { "type": "string" },
                                        "start_time": { "type": "number" },
                                        "duration": { "type": "number" },
                                        "offset": { "type": "number" }
                                    },
                                    "required": ["asset_id", "start_time", "duration"]
                                }
                            },
                            {
                                "name": "export_video",
                                "description": "Render the current timeline to an MP4 file.",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": {
                                        "output_path": { "type": "string" },
                                        "width": { "type": "integer" },
                                        "height": { "type": "integer" },
                                        "fps": { "type": "integer" }
                                    },
                                    "required": ["output_path"]
                                }
                            },
                            {
                                "name": "generate_video_with_fal",
                                "description": "Generate a video clip with fal.ai and add it to the timeline. Requires fal.ai to be enabled and an API key configured in the running Clipper app.",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": {
                                        "prompt": { "type": "string" },
                                        "mode": { "type": "string", "enum": ["text_to_video", "image_to_video"] },
                                        "image_asset_id": { "type": "string" },
                                        "image_path": { "type": "string" },
                                        "duration": { "type": "number" },
                                        "aspect_ratio": { "type": "string" },
                                        "model": { "type": "string" },
                                        "enhance_prompt": { "type": "boolean" }
                                    },
                                    "required": ["prompt"]
                                }
                            },
                            {
                                "name": "generate_image_with_fal",
                                "description": "Generate a still image with fal.ai and import it into the media bin. Requires fal.ai to be enabled and an API key configured in the running Clipper app.",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": {
                                        "prompt": { "type": "string" },
                                        "aspect_ratio": { "type": "string" },
                                        "model": { "type": "string" },
                                        "enhance_prompt": { "type": "boolean" }
                                    },
                                    "required": ["prompt"]
                                }
                            },
                            {
                                "name": "adjust_selected_clip",
                                "description": "Modify the currently selected timeline clip. Requires the running Clipper app where selection state lives.",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": {
                                        "action": { "type": "string", "enum": ["shorten_start", "shorten_end", "lengthen_start", "lengthen_end", "set_volume", "set_opacity", "set_scale", "set_rotation", "set_x", "set_y", "set_speed", "add_zoom", "fade_volume_in", "fade_volume_out", "add_effect"] },
                                        "value": { "type": "number" },
                                        "effect_id": { "type": "string" }
                                    },
                                    "required": ["action"]
                                }
                            },
                            {
                                "name": "add_keyframe",
                                "description": "Add a keyframe to the selected clip. Requires the running Clipper app.",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": {
                                        "clip_id": { "type": "string" },
                                        "property": { "type": "string" },
                                        "time": { "type": "number" },
                                        "value": { "type": "number" },
                                        "interpolation": { "type": "string", "enum": ["linear", "hold"] }
                                    },
                                    "required": ["property", "time", "value"]
                                }
                            },
                            {
                                "name": "generate_captions",
                                "description": "Transcribe a video file and return caption segments.",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": { "path": { "type": "string" } },
                                    "required": ["path"]
                                }
                            }
                        ]
                    })),
                    error: None,
                })
                .ok()?,
            ),
            "tools/call" => {
                let params = request.params.unwrap_or(json!({}));
                let name = params["name"].as_str().unwrap_or("");
                let args = params["arguments"].clone();
                let result = self.call_tool(name, &args);
                Some(
                    serde_json::to_string(&JsonRpcResponse {
                        jsonrpc: "2.0".to_string(),
                        id: request.id,
                        result: Some(match result {
                            Ok(content) => json!({
                                "content": [{ "type": "text", "text": content }],
                                "isError": false,
                            }),
                            Err(e) => json!({
                                "content": [{ "type": "text", "text": e }],
                                "isError": true,
                            }),
                        }),
                        error: None,
                    })
                    .ok()?,
                )
            }
            _ => Some(
                serde_json::to_string(&JsonRpcResponse {
                    jsonrpc: "2.0".to_string(),
                    id: request.id,
                    result: None,
                    error: Some(JsonRpcError {
                        code: -32601,
                        message: format!("Method not found: {}", request.method),
                        data: None,
                    }),
                })
                .ok()?,
            ),
        }
    }

    fn call_tool(&mut self, name: &str, args: &Value) -> Result<String, String> {
        match name {
            "get_media_metadata" => {
                let path = args["path"].as_str().ok_or("missing path")?;
                let meta = MediaEngine::get_metadata(Path::new(path))?;
                Ok(format!("Metadata: {}", meta))
            }
            "add_asset" => {
                let path = args["path"].as_str().ok_or("missing path")?;
                let meta = MediaEngine::get_metadata(Path::new(path))?;
                let format = meta["format"].as_object();
                let streams = meta["streams"].as_array();
                let duration = format
                    .and_then(|f| f["duration"].as_str())
                    .and_then(|d| d.parse::<f64>().ok())
                    .unwrap_or(0.0);
                let (width, height) = streams
                    .and_then(|s| s.first())
                    .map(|s| {
                        (
                            s["width"].as_u64().unwrap_or(0) as u32,
                            s["height"].as_u64().unwrap_or(0) as u32,
                        )
                    })
                    .unwrap_or((0, 0));
                let id = random_id();
                let name = Path::new(path)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or(path)
                    .to_string();
                let asset = Asset {
                    id: id.clone(),
                    path: path.to_string(),
                    name,
                    duration,
                    width,
                    height,
                };
                self.state.assets.insert(id.clone(), asset);
                Ok(format!("Asset added: {} (id={})", path, id))
            }
            "add_clip" => {
                let asset_id = args["asset_id"].as_str().ok_or("missing asset_id")?;
                let asset = self.state.assets.get(asset_id).ok_or("asset not found")?;
                let start_time = args["start_time"].as_f64().unwrap_or(0.0);
                let duration = args["duration"].as_f64().unwrap_or(asset.duration);
                let offset = args["offset"].as_f64().unwrap_or(0.0);
                let id = random_id();
                let clip = Clip {
                    id: id.clone(),
                    asset_id: asset_id.to_string(),
                    start_time,
                    trim_start: offset,
                    duration,
                    layer: 0,
                    x: 0.0,
                    y: 0.0,
                    width: asset.width as f32,
                    height: asset.height as f32,
                    effects: Vec::new(),
                };
                self.state.clips.insert(id.clone(), clip);
                Ok(format!(
                    "Clip added: id={} asset={} start={} duration={}",
                    id, asset_id, start_time, duration
                ))
            }
            "export_video" => {
                let output_path = args["output_path"].as_str().ok_or("missing output_path")?;
                let width = args["width"].as_u64().unwrap_or(1920) as u32;
                let height = args["height"].as_u64().unwrap_or(1080) as u32;
                let fps = args["fps"].as_u64().unwrap_or(30) as u32;

                let mut clips: Vec<&Clip> = self.state.clips.values().collect();
                clips.sort_by(|a, b| a.start_time.partial_cmp(&b.start_time).unwrap());

                let segments: Vec<RenderSegment> = clips
                    .iter()
                    .map(|c| {
                        let asset = self
                            .state
                            .assets
                            .get(&c.asset_id)
                            .ok_or("missing asset")
                            .map_err(|e| e.to_string())?;
                        Ok(RenderSegment {
                            duration: c.duration,
                            path: Some(asset.path.clone()),
                            offset: Some(c.trim_start),
                            filter: None,
                            layers: None,
                            transition: None,
                        })
                    })
                    .collect::<Result<Vec<_>, String>>()?;

                MediaEngine::render_timeline(
                    &segments,
                    Path::new(output_path),
                    (width, height),
                    fps,
                    &[] as &[CaptionSegment],
                    None,
                    None,
                    None,
                    None,
                )?;
                Ok(format!("Exported video to {}", output_path))
            }
            "generate_captions" => {
                let path = args["path"].as_str().ok_or("missing path")?;
                let runtime = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
                let segments = runtime
                    .block_on(AiEngine::transcribe(Path::new(path)))
                    .map_err(|e| e.to_string())?;
                let text = segments
                    .iter()
                    .map(|s| format!("[{} - {}] {}", s.start, s.end, s.text))
                    .collect::<Vec<_>>()
                    .join("\n");
                Ok(text)
            }
            "generate_video_with_fal" | "generate_image_with_fal" | "adjust_selected_clip" | "add_keyframe" => {
                Err("This tool must be run through the Clipper app where project state and credentials live. Please start the Clipper app and connect this MCP server to it.".to_string())
            }
            _ => Err(format!("Unknown tool: {}", name)),
        }
    }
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

fn run_local(server: &mut McpServer, stdout_tx: Sender<String>) {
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
            Ok(r) => r,
            Err(e) => {
                let response = JsonRpcResponse {
                    jsonrpc: "2.0".to_string(),
                    id: None,
                    result: None,
                    error: Some(JsonRpcError {
                        code: -32700,
                        message: format!("Parse error: {}", e),
                        data: None,
                    }),
                };
                if let Ok(s) = serde_json::to_string(&response) {
                    let _ = stdout_tx.send(s);
                }
                continue;
            }
        };
        if let Some(s) = server.handle_request_to_string(request) {
            let _ = stdout_tx.send(s);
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
        let mut server = McpServer::new();
        run_local(&mut server, stdout_tx);
    }
}
