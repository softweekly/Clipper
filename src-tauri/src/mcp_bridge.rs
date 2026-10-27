//! Bridge that exposes the live Tauri app (project state + credentials + media
//! engine) to a local MCP client over TCP.
//!
//! Tool discovery, argument validation, and error reporting all come from the
//! shared manifest in [`crate::mcp_tools`], which is also compiled into the
//! standalone `mcp_server` binary.

use crate::mcp_tools;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Mutex};

/// How long to wait for the frontend to finish a tool call.
///
/// Rendering and generation are legitimately slow, so they get generous budgets
/// instead of the flat 30 s timeout that used to abort long exports.
fn tool_timeout(name: &str) -> Duration {
    match name {
        "export_timeline" => Duration::from_secs(60 * 60),
        "generate_video_with_fal"
        | "generate_image_with_fal"
        | "generate_captions"
        | "suggest_cuts"
        | "auto_color"
        | "analyze_color"
        | "add_asset" => Duration::from_secs(20 * 60),
        _ => Duration::from_secs(120),
    }
}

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

    /// Fulfil a pending action request from the frontend.
    ///
    /// The frontend answers with `{ "ok": true, "result": … }` on success and
    /// `{ "ok": false, "error": "…" }` on failure; plain values are treated as a
    /// successful result for backwards compatibility.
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
            if line.trim().is_empty() {
                continue;
            }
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
            "tools/list" => jsonrpc_success(id, mcp_tools::tools_list()),
            "notifications/initialized" | "initialized" | "logging/setLevel" | "logging/set_level" => {
                jsonrpc_success(id, Value::Null)
            }
            "ping" => jsonrpc_success(id, json!({})),
            // Some clients probe these; answer with empty lists instead of an error.
            "resources/list" => jsonrpc_success(id, json!({ "resources": [] })),
            "resources/templates/list" => jsonrpc_success(id, json!({ "resourceTemplates": [] })),
            "prompts/list" => jsonrpc_success(id, json!({ "prompts": [] })),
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
        let raw_args = params.get("arguments").cloned().unwrap_or(json!({}));

        // Validate before doing anything else: clients get a precise error that
        // names the argument instead of a vague runtime failure.
        let args = match mcp_tools::validate_arguments(&name, &raw_args) {
            Ok(args) => args,
            Err(message) => return jsonrpc_error(id, -32602, message),
        };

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

        let timeout = tool_timeout(&name);
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(value)) => {
                let ok = value.get("ok").and_then(|v| v.as_bool()).unwrap_or(true);
                if ok {
                    let result = value.get("result").cloned().unwrap_or(value.clone());
                    jsonrpc_success(id, tool_success(result))
                } else {
                    let message = value
                        .get("error")
                        .and_then(|e| e.as_str())
                        .unwrap_or("tool execution failed")
                        .to_string();
                    jsonrpc_success(id, tool_error(&message))
                }
            }
            Ok(Err(_)) => jsonrpc_error(id, -32000, "action response channel closed".to_string()),
            Err(_) => {
                self.pending.lock().await.remove(&req_id);
                jsonrpc_success(
                    id,
                    tool_error(&format!(
                        "tool '{}' timed out after {}s. Long renders should be started with export_timeline and monitored in the app.",
                        name,
                        timeout.as_secs()
                    )),
                )
            }
        }
    }
}

/// MCP `tools/call` success payload.
fn tool_success(result: Value) -> Value {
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

/// MCP `tools/call` failure payload. Tool failures belong in the result (with
/// `isError`), not in a JSON-RPC error.
fn tool_error(message: &str) -> Value {
    json!({
        "content": [{ "type": "text", "text": message }],
        "isError": true,
    })
}

fn initialize_response() -> Value {
    json!({
        "protocolVersion": "2024-11-05",
        "capabilities": {
            "tools": { "listChanged": false },
        },
        "serverInfo": {
            "name": mcp_tools::server_name(),
            "version": env!("CARGO_PKG_VERSION"),
        },
        "instructions": mcp_tools::server_instructions(),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_running_tools_get_generous_timeouts() {
        assert!(tool_timeout("export_timeline") > Duration::from_secs(600));
        assert!(tool_timeout("generate_video_with_fal") > Duration::from_secs(600));
        assert_eq!(tool_timeout("set_playhead"), Duration::from_secs(120));
    }

    #[test]
    fn success_payload_embeds_structured_content() {
        let payload = tool_success(json!({ "added": 2 }));
        assert_eq!(payload["isError"], json!(false));
        assert_eq!(payload["structuredContent"]["added"], json!(2));
        assert_eq!(payload["content"][0]["type"], json!("text"));
        assert!(payload["content"][0]["text"]
            .as_str()
            .unwrap_or_default()
            .contains("added"));
    }

    #[test]
    fn error_payload_marks_is_error() {
        let payload = tool_error("no clip selected");
        assert_eq!(payload["isError"], json!(true));
        assert_eq!(payload["content"][0]["text"], json!("no clip selected"));
    }

    #[test]
    fn initialize_advertises_the_shared_manifest() {
        let response = initialize_response();
        assert_eq!(response["protocolVersion"], json!("2024-11-05"));
        assert_eq!(response["serverInfo"]["name"], json!(mcp_tools::server_name()));
        assert!(response["capabilities"]["tools"].is_object());
    }
}
