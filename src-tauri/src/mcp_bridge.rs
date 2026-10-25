use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Mutex};

/// Bridge that exposes the live Tauri app project state to a local MCP server over TCP.
#[derive(Clone)]
pub struct McpBridge {
    state: Arc<Mutex<Option<Value>>>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>,
    counter: Arc<AtomicU64>,
    app: AppHandle,
}

impl McpBridge {
    pub fn new(app: AppHandle) -> Self {
        Self {
            state: Arc::new(Mutex::new(None)),
            pending: Arc::new(Mutex::new(HashMap::new())),
            counter: Arc::new(AtomicU64::new(1)),
            app,
        }
    }

    /// Replace the cached project state from a JSON string sent by the frontend.
    pub async fn sync_state(&self, json: &str) -> Result<(), String> {
        let value: Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
        let mut guard = self.state.lock().await;
        *guard = Some(value);
        Ok(())
    }

    /// Fulfill a pending action request from the frontend.
    pub async fn action_response(&self, id: u64, result: Value) {
        let sender = self.pending.lock().await.remove(&id);
        if let Some(tx) = sender {
            let _ = tx.send(result);
        }
    }

    /// Start a local TCP MCP server and write the bound port to a known file.
    pub async fn start_server(&self) -> Result<u16, String> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("failed to bind mcp bridge: {}", e))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();

        self.write_port(port)?;

        let state = Arc::clone(&self.state);
        let pending = Arc::clone(&self.pending);
        let app = self.app.clone();
        let counter = Arc::clone(&self.counter);

        tokio::spawn(async move {
            loop {
                match listener.accept().await {
                    Ok((stream, _)) => {
                        let bridge_conn = BridgeConnection {
                            state: Arc::clone(&state),
                            pending: Arc::clone(&pending),
                            app: app.clone(),
                            counter: Arc::clone(&counter),
                        };
                        tokio::spawn(bridge_conn.handle(stream));
                    }
                    Err(e) => {
                        eprintln!("MCP bridge accept error: {}", e);
                    }
                }
            }
        });

        Ok(port)
    }

    fn write_port(&self, port: u16) -> Result<(), String> {
        let dir = dirs::data_local_dir()
            .ok_or("no local data dir")?
            .join("clipper");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        std::fs::write(dir.join("mcp-port.txt"), port.to_string()).map_err(|e| e.to_string())?;
        Ok(())
    }
}

struct BridgeConnection {
    state: Arc<Mutex<Option<Value>>>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>,
    app: AppHandle,
    counter: Arc<AtomicU64>,
}

impl BridgeConnection {
    async fn handle(self, stream: TcpStream) {
        let (reader, mut writer) = stream.into_split();
        let mut lines = BufReader::new(reader).lines();

        while let Ok(Some(line)) = lines.next_line().await {
            let response = self.process_line(&line).await;
            let response_line = match serde_json::to_string(&response) {
                Ok(s) => s,
                Err(_) => continue,
            };
            if writer.write_all(response_line.as_bytes()).await.is_err() {
                break;
            }
            if writer.write_all(b"\n").await.is_err() {
                break;
            }
            let _ = writer.flush().await;
        }
    }

    async fn process_line(&self, line: &str) -> Value {
        let request: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(e) => {
                return jsonrpc_error(None, -32700, format!("parse error: {}", e));
            }
        };

        let id = request.get("id").cloned();
        let method = request
            .get("method")
            .and_then(|m| m.as_str())
            .unwrap_or("")
            .to_string();

        match method.as_str() {
            "initialize" => jsonrpc_success(id, initialize_response()),
            "tools/list" => jsonrpc_success(id, tools_list_response()),
            "notifications/initialized" | "initialized" => jsonrpc_success(id, Value::Null),
            "tools/call" => match request.get("params").cloned() {
                Some(params) => self.handle_tool_call(id, params).await,
                None => jsonrpc_error(id, -32602, "missing params".to_string()),
            },
            "get_state" => self.handle_get_state(id).await,
            _ => jsonrpc_error(id, -32601, format!("method not found: {}", method)),
        }
    }

    async fn handle_get_state(&self, id: Option<Value>) -> Value {
        let guard = self.state.lock().await;
        match guard.as_ref() {
            Some(state) => jsonrpc_success(id, state.clone()),
            None => jsonrpc_error(id, -32000, "no project state synced".to_string()),
        }
    }

    async fn handle_tool_call(&self, id: Option<Value>, params: Value) -> Value {
        let name = params
            .get("name")
            .and_then(|n| n.as_str())
            .unwrap_or("")
            .to_string();
        let args = params.get("arguments").cloned().unwrap_or(json!({}));

        let req_id = self.counter.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel::<Value>();
        self.pending.lock().await.insert(req_id, tx);

        let event_payload = json!({
            "id": req_id,
            "tool": name,
            "args": args,
        });
        if let Err(e) = self.app.emit("mcp:tool-request", event_payload) {
            self.pending.lock().await.remove(&req_id);
            return jsonrpc_error(id, -32000, format!("emit failed: {}", e));
        }

        match tokio::time::timeout(Duration::from_secs(30), rx).await {
            Ok(Ok(result)) => jsonrpc_success(
                id,
                json!({
                    "content": [{ "type": "text", "text": result }],
                    "isError": false,
                }),
            ),
            Ok(Err(_)) => jsonrpc_error(id, -32000, "action response channel closed".to_string()),
            Err(_) => {
                self.pending.lock().await.remove(&req_id);
                jsonrpc_error(id, -32000, "action timed out".to_string())
            }
        }
    }
}

fn initialize_response() -> Value {
    json!({
        "protocolVersion": "2024-11-05",
        "capabilities": { "tools": {} },
        "serverInfo": {
            "name": "clipper-mcp-bridge",
            "version": env!("CARGO_PKG_VERSION"),
        }
    })
}

fn tools_list_response() -> Value {
    json!({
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
                "description": "Add a media asset to the live project.",
                "inputSchema": {
                    "type": "object",
                    "properties": { "path": { "type": "string" } },
                    "required": ["path"]
                }
            },
            {
                "name": "add_clip",
                "description": "Add a clip to the live timeline referencing an asset.",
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
                "description": "Render the current timeline to a video file.",
                "inputSchema": {
                    "type": "object",
                    "properties": { "output_path": { "type": "string" } },
                    "required": ["output_path"]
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
            },
            {
                "name": "generate_video_with_fal",
                "description": "Generate a video clip with fal.ai and add it to the timeline. Requires fal.ai to be enabled and an API key configured.",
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
                "description": "Generate a still image with fal.ai and import it into the media bin. Requires fal.ai to be enabled and an API key configured.",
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
                "description": "Modify the currently selected timeline clip. Use for 'this clip', 'here', or the selected clip.",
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
                "description": "Add a keyframe to the selected clip (or a specific clip by id).",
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
            }
        ]
    })
}

fn jsonrpc_success(id: Option<Value>, result: Value) -> Value {
    let mut out = json!({ "jsonrpc": "2.0", "result": result });
    if let Some(id) = id {
        out["id"] = id;
    }
    out
}

fn jsonrpc_error(id: Option<Value>, code: i32, message: String) -> Value {
    let mut out = json!({
        "jsonrpc": "2.0",
        "error": { "code": code, "message": message }
    });
    if let Some(id) = id {
        out["id"] = id;
    }
    out
}
