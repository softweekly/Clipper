use app::ai_engine::AiEngine;
use app::media_engine::{CaptionSegment, MediaEngine, RenderSegment};
use app::project_manager::{Asset, Clip, ProjectState};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::path::Path;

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

    fn send_response(&self, stdout: &mut io::StdoutLock, id: Option<Value>, result: Value) {
        let response = JsonRpcResponse {
            jsonrpc: "2.0".to_string(),
            id,
            result: Some(result),
            error: None,
        };
        let line = serde_json::to_string(&response).unwrap();
        let _ = stdout.write_all(line.as_bytes());
        let _ = stdout.write_all(b"\n");
        let _ = stdout.flush();
    }

    fn send_error(
        &self,
        stdout: &mut io::StdoutLock,
        id: Option<Value>,
        code: i32,
        message: String,
    ) {
        let response = JsonRpcResponse {
            jsonrpc: "2.0".to_string(),
            id,
            result: None,
            error: Some(JsonRpcError {
                code,
                message,
                data: None,
            }),
        };
        let line = serde_json::to_string(&response).unwrap();
        let _ = stdout.write_all(line.as_bytes());
        let _ = stdout.write_all(b"\n");
        let _ = stdout.flush();
    }

    fn handle_request(&mut self, stdout: &mut io::StdoutLock, request: JsonRpcRequest) {
        match request.method.as_str() {
            "initialize" => {
                self.send_response(
                    stdout,
                    request.id,
                    json!({
                        "protocolVersion": "2024-11-05",
                        "capabilities": {
                            "tools": {}
                        },
                        "serverInfo": {
                            "name": "clipper-mcp-server",
                            "version": env!("CARGO_PKG_VERSION")
                        }
                    }),
                );
            }
            "notifications/initialized" | "initialized" => {
                // No response for notifications.
            }
            "tools/list" => {
                self.send_response(stdout, request.id, json!({
                    "tools": [
                        {
                            "name": "get_media_metadata",
                            "description": "Extract metadata from a media file using ffprobe.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "path": { "type": "string", "description": "Absolute path to the media file" }
                                },
                                "required": ["path"]
                            }
                        },
                        {
                            "name": "add_asset",
                            "description": "Add a media asset to the project by path.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "path": { "type": "string", "description": "Absolute path to the media file" }
                                },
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
                            "name": "generate_captions",
                            "description": "Transcribe a video file and return caption segments.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "path": { "type": "string", "description": "Absolute path to the video file" }
                                },
                                "required": ["path"]
                            }
                        }
                    ]
                }));
            }
            "tools/call" => {
                let params = request.params.unwrap_or(json!({}));
                let name = params["name"].as_str().unwrap_or("");
                let args = params["arguments"].clone();
                let result = self.call_tool(name, &args);
                match result {
                    Ok(content) => {
                        self.send_response(
                            stdout,
                            request.id,
                            json!({
                                "content": [
                                    { "type": "text", "text": content }
                                ],
                                "isError": false
                            }),
                        );
                    }
                    Err(e) => {
                        self.send_response(
                            stdout,
                            request.id,
                            json!({
                                "content": [
                                    { "type": "text", "text": e }
                                ],
                                "isError": true
                            }),
                        );
                    }
                }
            }
            _ => {
                self.send_error(
                    stdout,
                    request.id,
                    -32601,
                    format!("Method not found: {}", request.method),
                );
            }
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
            _ => Err(format!("Unknown tool: {}", name)),
        }
    }
}

fn random_id() -> String {
    let mut bytes = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

fn main() {
    let mut server = McpServer::new();
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut lock = stdout.lock();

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
                let _ = serde_json::to_writer(&mut lock, &response);
                let _ = lock.write_all(b"\n");
                let _ = lock.flush();
                continue;
            }
        };
        server.handle_request(&mut lock, request);
    }
}
