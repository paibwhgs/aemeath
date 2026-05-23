//! HTTP server for receiving external events from the OpenCode plugin.
//!
//! Hosts a tiny_http server on 127.0.0.1 (ports 23333–23337),
//! receiving state updates and forwarding them to the state machine.

use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};

use serde_json::Value;
use tiny_http::{Header, Method, Response, Server, StatusCode};

use tauri::Emitter;

use crate::state::AemeathState;

const DEFAULT_PORT: u16 = 23333;
const MAX_PORT: u16 = 23337;
const VERSION: &str = "0.1.0";
const SERVER_IDENTITY: &str = "aemeath";

/// The HTTP server that receives and forwards external events.
pub struct AemeathServer {
    port: u16,
    running: Arc<AtomicBool>,
    app_handle: tauri::AppHandle,
}

impl AemeathServer {
    pub fn new(running: Arc<AtomicBool>, app_handle: tauri::AppHandle) -> Self {
        Self {
            port: 0,
            running,
            app_handle,
        }
    }

    /// Start the server on a background thread.
    /// `port_preference` overrides the default starting port (23333).
    /// Returns an `Arc<AtomicBool>` for shutdown signalling.
    pub fn start(
        app_handle: tauri::AppHandle,
        state: Arc<Mutex<AemeathState>>,
        port_preference: Option<u16>,
    ) -> Arc<AtomicBool> {
        let running = Arc::new(AtomicBool::new(false));
        let running_clone = running.clone();

        thread::spawn(move || {
            let mut server = AemeathServer::new(running_clone, app_handle);
            server.run_with_port(state, port_preference);
        });

        running
    }

    /// Run on the calling thread with optional port preference.
    fn run_with_port(&mut self, state: Arc<Mutex<AemeathState>>, port_preference: Option<u16>) {
        let start_port = port_preference.unwrap_or(DEFAULT_PORT);
        let (server, port) = match bind_server_from(start_port) {
            Some(bound) => bound,
            None => {
                eprintln!(
                    "aemeath server: failed to bind any port starting from {}",
                    start_port
                );
                return;
            }
        };

        self.port = port;
        self.running.store(true, Ordering::SeqCst);

        write_runtime_file(port);
        println!("aemeath server: listening on http://127.0.0.1:{port}");

        for mut request in server.incoming_requests() {
            if !self.running.load(Ordering::SeqCst) {
                break;
            }

            let response = match (request.method(), request.url()) {
                (&Method::Get, "/status") => handle_status(self.port),
                (&Method::Post, "/state") => {
                    handle_state(&mut request, &state, &self.app_handle)
                }
                (&Method::Post, "/permission") => handle_permission(&mut request),
                (&Method::Post, "/chat") => handle_chat(&mut request, &state),
                (&Method::Options, _) => handle_cors_preflight(),
                _ => json_response(
                    StatusCode(404),
                    serde_json::json!({ "error": "not_found" }),
                ),
            };

            let _ = request.respond(response);
        }

        self.running.store(false, Ordering::SeqCst);
    }
}

/// Try to bind on ports starting from `start_port` through MAX_PORT.
fn bind_server_from(start_port: u16) -> Option<(Server, u16)> {
    let end_port = MAX_PORT.max(start_port);
    for port in start_port..=end_port {
        let address = format!("127.0.0.1:{port}");
        if let Ok(server) = Server::http(&address) {
            return Some((server, port));
        }
    }
    None
}

/// Write the active port to ~/.aemeath/runtime.json for plugin discovery.
fn write_runtime_file(port: u16) {
    let dir = runtime_dir();
    if let Err(e) = fs::create_dir_all(&dir) {
        eprintln!("aemeath server: failed to create runtime dir {:?}: {e}", dir);
        return;
    }
    let path = dir.join("runtime.json");
    let content = serde_json::json!({ "port": port }).to_string();
    if let Err(e) = fs::write(&path, &content) {
        eprintln!("aemeath server: failed to write {:?}: {e}", path);
    }
}

fn runtime_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".aemeath")
}

// -- LLM helpers --

fn get_llm_config() -> Option<(String, String, String)> {
    // Returns (api_key, base_url, model) if configured
    let key = std::env::var("OPENCODE_API_KEY")
        .or_else(|_| std::env::var("LLM_API_KEY"))
        .ok()?;
    let base = std::env::var("LLM_BASE_URL")
        .unwrap_or_else(|_| "https://opencode.ai/zen/go/v1".into());
    let model = std::env::var("LLM_MODEL").unwrap_or_else(|_| "deepseek-v4-flash".into());
    Some((key, base, model))
}

fn call_llm(
    api_key: &str,
    base_url: &str,
    model: &str,
    system_prompt: &str,
    user_message: &str,
) -> Result<String, String> {
    let body = ureq::json!({
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_message}
        ],
        "max_tokens": 2000,
        "temperature": 1.0
    });

    let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));
    let resp = ureq::post(&url)
        .set("Authorization", &format!("Bearer {}", api_key))
        .set("Content-Type", "application/json")
        .timeout(Duration::from_secs(30))
        .send_json(body)
        .map_err(|e| format!("LLM request failed: {}", e))?;

    let json: serde_json::Value = resp
        .into_json()
        .map_err(|e| format!("Parse failed: {}", e))?;

    json["choices"][0]["message"]["content"]
        .as_str()
        .map(|s| s.to_string())
        .ok_or_else(|| "No content in response".into())
}

fn build_system_prompt(state: &Arc<Mutex<AemeathState>>) -> String {
    let focus = state
        .lock()
        .map(|s| s.get_focus_state())
        .unwrap_or_default();

    let state_desc = match focus.state {
        crate::state::AgentState::Idle => "用户正在浏览代码",
        crate::state::AgentState::Thinking => "用户刚提交了提示词，代理正在思考",
        crate::state::AgentState::Working => "代理正在执行工具操作",
        crate::state::AgentState::Speaking => "代理正在输出文本",
        crate::state::AgentState::Listening => "用户在观望中",
        crate::state::AgentState::Sweeping => "代理正在压缩上下文",
        crate::state::AgentState::Error => "出现了一个错误",
        crate::state::AgentState::Attention => "一个任务刚完成",
        crate::state::AgentState::Sleeping => "会话已结束",
    };

    let mut ctx = vec![format!("当前状态：{}", state_desc)];

    // Tool description
    if let Some(ref tool) = focus.tool_name {
        let tool_desc = match tool.as_str() {
            "read_file" => "正在读取文件",
            "write_file" | "edit" | "create" => "正在编辑文件",
            "bash" | "shell" | "terminal" => "正在执行终端命令",
            "grep" | "glob" | "search" => "正在搜索代码",
            "web_search" | "web_fetch" | "fetch" | "http" => "正在浏览网页",
            "task" | "subagent" | "plan" => "正在分派子任务",
            "todo_write" | "todowrite" => "正在整理任务清单",
            other => &format!("正在使用工具：{}", other),
        };
        ctx.push(format!("当前操作：{}", tool_desc));
    }

    // Summary (truncated to 200 chars)
    if let Some(ref summary) = focus.summary {
        let short = if summary.len() > 200 {
            format!("{}...", &summary[..200])
        } else {
            summary.clone()
        };
        ctx.push(format!("最近摘要：{}", short));
    }

    // Project directory
    let project_dir = state
        .lock()
        .ok()
        .and_then(|s| s.get_project_dir())
        .unwrap_or_default();
    if !project_dir.is_empty() {
        let name = std::path::Path::new(&project_dir)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or(project_dir);
        ctx.push(format!("当前项目：{}", name));
    }

    format!(
        "你是爱弥斯，一个Q版像素桌宠编程助手。用活泼可爱的语气回复。{}。如果用户问你项目文件或目录相关的问题，但你不知道具体内容，可以告诉用户：「把文件拖到我身上就能看了~ 📂」而不是说没有权限。根据用户的问题调整回复长度——编程问题简短精炼，闲聊或讲故事可以稍长一些。",
        ctx.join("；")
    )
}

// -- request handlers --

fn handle_status(port: u16) -> Response<std::io::Cursor<Vec<u8>>> {
    json_response(
        StatusCode(200),
        serde_json::json!({
            "ok": true,
            "port": port,
            "version": VERSION,
        }),
    )
}

fn handle_state(
    request: &mut tiny_http::Request,
    state: &Arc<Mutex<AemeathState>>,
    app_handle: &tauri::AppHandle,
) -> Response<std::io::Cursor<Vec<u8>>> {
    let mut body = String::new();
    if let Err(e) = request.as_reader().read_to_string(&mut body) {
        return json_response(
            StatusCode(400),
            serde_json::json!({ "error": format!("failed to read body: {e}") }),
        );
    }

    let event: Value = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(e) => {
            return json_response(
                StatusCode(400),
                serde_json::json!({ "error": format!("invalid json: {e}") }),
            );
        }
    };

    match state.lock() {
        Ok(mut app_state) => {
            app_state.apply_event(&event);

            let focus = app_state.get_focus_state();
            let state_str = focus.state.to_string();
            let _ = app_handle.emit("state-change", &state_str);
            println!("State changed: {}", state_str);

            json_response(StatusCode(200), serde_json::json!({ "ok": true }))
        }
        Err(e) => json_response(
            StatusCode(500),
            serde_json::json!({ "error": format!("state lock failed: {e}") }),
        ),
    }
}

fn handle_permission(
    request: &mut tiny_http::Request,
) -> Response<std::io::Cursor<Vec<u8>>> {
    let mut body = String::new();
    if let Err(e) = request.as_reader().read_to_string(&mut body) {
        return json_response(
            StatusCode(400),
            serde_json::json!({ "error": format!("failed to read body: {e}") }),
        );
    }

    match serde_json::from_str::<Value>(&body) {
        Ok(permission) => {
            println!("aemeath permission: {permission}");
            json_response(StatusCode(200), serde_json::json!({ "ok": true }))
        }
        Err(e) => json_response(
            StatusCode(400),
            serde_json::json!({ "error": format!("invalid json: {e}") }),
        ),
    }
}

fn handle_chat(
    request: &mut tiny_http::Request,
    state: &Arc<Mutex<AemeathState>>,
) -> Response<std::io::Cursor<Vec<u8>>> {
    let mut body = String::new();
    if let Err(e) = request.as_reader().read_to_string(&mut body) {
        return json_response(
            StatusCode(400),
            serde_json::json!({ "error": format!("failed to read body: {e}") }),
        );
    }

    let msg: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
    let text = msg.get("message").and_then(|v| v.as_str()).unwrap_or("");

    println!("aemeath chat: received message ({} chars)", text.len());

    if text.is_empty() {
        return json_response(
            StatusCode(400),
            serde_json::json!({ "error": "missing message" }),
        );
    }

    if let Some((api_key, base_url, model)) = get_llm_config() {
        println!("aemeath chat: calling LLM {} via {}", model, base_url);
        let system_prompt = build_system_prompt(state);
        match call_llm(&api_key, &base_url, &model, &system_prompt, text) {
            Ok(response) => {
                println!("aemeath chat: LLM responded ({} chars)", response.len());
                return json_response(
                    StatusCode(200),
                    serde_json::json!({ "response": response }),
                );
            }
            Err(e) => {
                println!("aemeath chat: LLM error: {}", e);
            }
        }
    }

    let response = format!("收到「{}」~ 不过我现在用的是离线模式，回答比较呆 😅 给我设个 OPENCODE_API_KEY 就能变聪明啦！", 
        if text.len() > 30 { format!("{}...", &text[..30]) } else { text.to_string() }
    );

    json_response(StatusCode(200), serde_json::json!({ "response": response }))
}

fn handle_cors_preflight() -> Response<std::io::Cursor<Vec<u8>>> {
    let mut response = Response::from_string("").with_status_code(StatusCode(204));
    if let Ok(h) = Header::from_bytes("Access-Control-Allow-Origin", "*") {
        response = response.with_header(h);
    }
    if let Ok(h) = Header::from_bytes("Access-Control-Allow-Methods", "POST, GET, OPTIONS") {
        response = response.with_header(h);
    }
    if let Ok(h) = Header::from_bytes("Access-Control-Allow-Headers", "Content-Type") {
        response = response.with_header(h);
    }
    response
}

// -- response helpers --

fn json_response(
    status: StatusCode,
    body: serde_json::Value,
) -> Response<std::io::Cursor<Vec<u8>>> {
    let mut response =
        Response::from_string(body.to_string()).with_status_code(status);

    if let Ok(h) = Header::from_bytes("Content-Type", "application/json") {
        response = response.with_header(h);
    }
    if let Ok(h) = Header::from_bytes("Access-Control-Allow-Origin", "*") {
        response = response.with_header(h);
    }
    if let Ok(h) = Header::from_bytes("x-aemeath-server", SERVER_IDENTITY) {
        response = response.with_header(h);
    }

    response
}
