//! The studio's own MCP server — lets an AI agent (Claude Code, any MCP client)
//! ask the running studio about projects, characters and ROM frames, and change
//! them.
//!
//! **Rust is a pipe here, not the brain.** Everything the studio knows lives in
//! TypeScript in the webview (the `api/` layer, the pure `@dth/rom` core), so
//! this module only speaks the protocol and forwards `tools/list` /
//! `tools/call` to a window, which answers through `mcp_respond`. The tool
//! table itself is `apps/web/src/lib/mcp/tools.ts` — one definition, no copy
//! here to drift.
//!
//! Transport: MCP "Streamable HTTP", reduced to the part a tools-only server
//! needs — every POST is answered with ONE `application/json` body, no SSE
//! stream is offered (GET → 405, which the spec allows). Bound to
//! `127.0.0.1` only.
//!
//! **Three checks stand between a web page and the studio**, because "bound to
//! loopback" stops other machines, not the browser on this one:
//! - the bearer token (Settings generates it; a page cannot know it),
//! - the `Origin` header, when present, must be a loopback origin,
//! - the `Host` header must be a loopback name — the DNS-rebinding guard (a
//!   rebound hostname still sends its own name as `Host`).

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The newest protocol revision this server answers with when the client asks
/// for one it does not know. The subset in use (initialize, ping, tools) is
/// identical across every revision listed in [`SUPPORTED_PROTOCOLS`].
const FALLBACK_PROTOCOL: &str = "2025-06-18";
const SUPPORTED_PROTOCOLS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/// The one path the server answers on.
const MCP_PATH: &str = "/mcp";

/// Largest request body accepted. A character definition with a few hundred
/// custom poses is a few hundred KB; this leaves room and still bounds a
/// runaway client.
const MAX_BODY_BYTES: u64 = 16 * 1024 * 1024;

/// How long a forwarded call may take before the HTTP request is answered with
/// an error. Generous on purpose: saving a character regenerates its scripts,
/// which on a network share is not instant. Long-running pipeline work must
/// never sit inside one call — it is started and then polled.
const BRIDGE_TIMEOUT: Duration = Duration::from_secs(300);

/// The event a window listens on (`lib/mcp/bridge.ts`).
pub(crate) const REQUEST_EVENT: &str = "mcp-request";

// --- wire types ----------------------------------------------------------------

/// What the webview asks for — `mcp_configure`'s argument.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpConfig {
    pub enabled: bool,
    pub port: u16,
    pub token: String,
}

/// What the Settings card shows — the return of `mcp_configure`/`mcp_status`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    /// The server is listening.
    pub running: bool,
    /// The port it listens on (0 when not running).
    pub port: u16,
    /// Why it is not running although it was asked to ('' otherwise) — a port
    /// already in use, most of the time.
    pub error: String,
}

/// Which half of the tool surface a forwarded request is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BridgeKind {
    List,
    Call,
}

impl BridgeKind {
    fn as_str(self) -> &'static str {
        match self {
            BridgeKind::List => "list",
            BridgeKind::Call => "call",
        }
    }
}

/// A forwarded request that could not be answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct BridgeError {
    /// JSON-RPC error code.
    pub code: i64,
    pub message: String,
}

impl BridgeError {
    fn internal(message: impl Into<String>) -> Self {
        Self { code: -32603, message: message.into() }
    }
    fn invalid_params(message: impl Into<String>) -> Self {
        Self { code: -32602, message: message.into() }
    }
}

/// Forwards one request to whoever owns the tools. Production: a studio window
/// ([`McpState::dispatch_to_window`]); tests: a closure.
pub(crate) type Dispatch =
    Arc<dyn Fn(BridgeKind, Value) -> Result<Value, BridgeError> + Send + Sync + 'static>;

// --- the HTTP server -----------------------------------------------------------

/// A listening server. Dropping it stops the accept loop.
pub(crate) struct Running {
    pub(crate) port: u16,
    token: String,
    server: Arc<tiny_http::Server>,
    stop: Arc<AtomicBool>,
    accept: Option<std::thread::JoinHandle<()>>,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        // Wakes the accept loop's blocking recv so the thread sees the flag now
        // rather than at its next timeout.
        self.server.unblock();
        // Wait for it, so this handle's `server` is the last reference and the
        // listener starts closing when the drop returns — not up to one
        // timeout later.
        if let Some(accept) = self.accept.take() {
            let _ = accept.join();
        }
    }
}

/// How long a call waits for a just-opened project window to start listening.
const WINDOW_READY_WAIT: Duration = Duration::from_secs(20);

/// How long a restart waits for the previous listener to let go of its port.
const REBIND_WAIT: Duration = Duration::from_secs(3);

/// [`start_server`] on a port a server of ours held a moment ago. Dropping a
/// [`Running`] only ASKS the listener to close: tiny_http closes the socket on
/// its own thread, so an immediate bind of the same port fails with "address
/// in use" (measured — replacing the access token left the server down, os
/// error 10048). Nobody else can own the port in that window, so retrying is
/// safe, and a failure past the wait is reported like any other.
pub(crate) fn restart_server(
    port: u16,
    token: &str,
    version: &str,
    dispatch: &Dispatch,
) -> Result<Running, String> {
    let deadline = Instant::now() + REBIND_WAIT;
    loop {
        match start_server(port, token, version, Arc::clone(dispatch)) {
            Err(_) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
            result => return result,
        }
    }
}

/// Bind `127.0.0.1:<port>` (0 = any free port, for tests) and serve until the
/// returned handle is dropped.
pub(crate) fn start_server(
    port: u16,
    token: &str,
    version: &str,
    dispatch: Dispatch,
) -> Result<Running, String> {
    let server = tiny_http::Server::http(("127.0.0.1", port))
        .map_err(|e| format!("could not listen on 127.0.0.1:{port}: {e}"))?;
    let bound = server
        .server_addr()
        .to_ip()
        .map(|addr| addr.port())
        .ok_or_else(|| "the server did not bind an IP address".to_string())?;
    let server = Arc::new(server);
    let stop = Arc::new(AtomicBool::new(false));

    let accept_server = Arc::clone(&server);
    let accept_stop = Arc::clone(&stop);
    let token_owned = token.to_string();
    let version_owned = version.to_string();
    let accept = std::thread::Builder::new()
        .name("dth-mcp-accept".into())
        .spawn(move || {
            while !accept_stop.load(Ordering::SeqCst) {
                let request = match accept_server.recv_timeout(Duration::from_millis(500)) {
                    Ok(Some(request)) => request,
                    Ok(None) => continue,
                    Err(_) => break,
                };
                // One thread per request: a call waits on a window for as long
                // as the tool takes, and must not hold up a second client.
                let token = token_owned.clone();
                let version = version_owned.clone();
                let dispatch = Arc::clone(&dispatch);
                let _ = std::thread::Builder::new().name("dth-mcp-request".into()).spawn(
                    move || {
                        handle_request(request, bound, &token, &version, &dispatch);
                    },
                );
            }
        })
        .map_err(|e| format!("could not start the server thread: {e}"))?;

    Ok(Running { port: bound, token: token.to_string(), server, stop, accept: Some(accept) })
}

fn header<'a>(request: &'a tiny_http::Request, name: &str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name))
        .map(|h| h.value.as_str())
}

/// Whether `host` (a `Host` header value, or the authority of an `Origin`) names
/// this machine's loopback interface. The port is not compared — only the name
/// matters to the rebinding guard.
fn is_loopback_authority(authority: &str) -> bool {
    let authority = authority.trim();
    let host = if let Some(rest) = authority.strip_prefix('[') {
        // [::1]:port
        rest.split(']').next().unwrap_or("")
    } else {
        authority.rsplit_once(':').map_or(authority, |(host, port)| {
            if port.chars().all(|c| c.is_ascii_digit()) {
                host
            } else {
                authority
            }
        })
    };
    matches!(host.to_ascii_lowercase().as_str(), "127.0.0.1" | "localhost" | "::1")
}

fn origin_is_loopback(origin: &str) -> bool {
    let Some((_, rest)) = origin.split_once("://") else { return false };
    is_loopback_authority(rest.split('/').next().unwrap_or(""))
}

/// Compare without an early exit, so the response time says nothing about how
/// much of a guessed token was right.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn respond(request: tiny_http::Request, status: u16, body: Option<Value>, extra: &[(&str, &str)]) {
    let text = body.map(|b| b.to_string()).unwrap_or_default();
    let mut response = tiny_http::Response::from_string(text).with_status_code(status);
    let mut add = |name: &str, value: &str| {
        if let Ok(h) = tiny_http::Header::from_bytes(name.as_bytes(), value.as_bytes()) {
            response.add_header(h);
        }
    };
    add("Content-Type", "application/json");
    add("Cache-Control", "no-store");
    for (name, value) in extra {
        add(name, value);
    }
    let _ = request.respond(response);
}

fn rpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// What a client shows its model about this server before any tool is called —
/// and, in a client that loads tools on demand, what decides WHETHER they are
/// loaded at all. So it names the topics that should bring an agent here, not
/// just the rules for once it has arrived.
///
/// Kept short on purpose: a client may truncate this field (2 KB is the cap this
/// is written against — an assumption, not a measured limit), and a cut-off
/// instruction is worse than a brief one. The knowledge itself is
/// behind `dth_guide` (`lib/mcp/guide.ts`), where it costs nothing until asked.
const INSTRUCTIONS: &str = concat!(
    "DTH Character Studio: the running desktop companion app for the DazToHue (DTH) ",
    "pipeline, which takes Daz Studio characters through Houdini into Unreal Engine. ",
    "Use this server whenever a task touches: DazToHue or DTH; a Daz Studio character ",
    "(Genesis 3, 8, 8.1, 9) headed for Houdini or Unreal; a ROM (range of motion), its ",
    "JCM / facial / expression / FBM morph poses or its frame numbers; a PoseAsset CSV; ",
    "Golden Palace or Dicktator; a DTH Export; a .dcsp project, a .dth export, or a ",
    "DazToHue Houdini project (.hip / .hiplc) and its $JOB, paths, textures or wiring; ",
    "a DazToHue character in Unreal whose joints deform wrongly (JCMs, DQS, post-process ",
    "anim blueprint, mesh deformer). ",
    "It can read and change character definitions, compute the ROM timeline, generate ",
    "the Daz scripts and the PoseAsset CSV, run and follow exports, and check and ",
    "repair Houdini projects. Before your first task call dth_guide with topic ",
    "\"overview\": it explains the vocabulary and maps goals to tools, and dth_guide ",
    "serves the whole user guide. A project is a FOLDER (the one holding its .dcsp ",
    "file) and is always passed as that folder's absolute path. ROM frame numbers are ",
    "never stored anywhere: ask get_rom_frames, never count poses yourself. Start with ",
    "studio_info."
);

fn handle_request(
    mut request: tiny_http::Request,
    port: u16,
    token: &str,
    version: &str,
    dispatch: &Dispatch,
) {
    let _ = port;
    // The guards run before anything is read from the body.
    if !header(&request, "Host").is_some_and(is_loopback_authority) {
        return respond(request, 403, Some(json!({ "error": "forbidden host" })), &[]);
    }
    if header(&request, "Origin").is_some_and(|origin| !origin_is_loopback(origin)) {
        return respond(request, 403, Some(json!({ "error": "forbidden origin" })), &[]);
    }
    let path = request.url().split('?').next().unwrap_or("").trim_end_matches('/').to_string();
    if path != MCP_PATH {
        return respond(request, 404, Some(json!({ "error": "not found" })), &[]);
    }
    let authorized = header(&request, "Authorization")
        .and_then(|value| {
            let (scheme, given) = value.split_once(' ')?;
            scheme.eq_ignore_ascii_case("bearer").then_some(given.trim())
        })
        .is_some_and(|given| !token.is_empty() && constant_time_eq(given.as_bytes(), token.as_bytes()));
    if !authorized {
        return respond(
            request,
            401,
            Some(json!({ "error": "missing or wrong bearer token" })),
            &[("WWW-Authenticate", "Bearer")],
        );
    }
    if *request.method() != tiny_http::Method::Post {
        // No SSE stream and no sessions: POST is the whole transport.
        return respond(
            request,
            405,
            Some(json!({ "error": "method not allowed" })),
            &[("Allow", "POST")],
        );
    }

    let mut body = String::new();
    let read = request.as_reader().take(MAX_BODY_BYTES + 1).read_to_string(&mut body);
    if read.is_err() {
        return respond(request, 400, Some(rpc_error(Value::Null, -32700, "unreadable body")), &[]);
    }
    if body.len() as u64 > MAX_BODY_BYTES {
        return respond(request, 413, Some(rpc_error(Value::Null, -32600, "request too large")), &[]);
    }
    let message: Value = match serde_json::from_str(&body) {
        Ok(value) => value,
        Err(_) => {
            return respond(request, 400, Some(rpc_error(Value::Null, -32700, "parse error")), &[])
        }
    };

    match handle_message(&message, version, dispatch) {
        Some(reply) => respond(request, 200, Some(reply), &[]),
        // A notification or a client's response: accepted, nothing to say.
        None => respond(request, 202, None, &[]),
    }
}

/// One JSON-RPC message in, at most one out. `None` = nothing to answer (a
/// notification, or a response the client sent us). Pure apart from `dispatch`,
/// which is what the tests drive.
pub(crate) fn handle_message(message: &Value, version: &str, dispatch: &Dispatch) -> Option<Value> {
    let Some(object) = message.as_object() else {
        // Batches were dropped from the protocol in 2025-06-18; never needed here.
        return Some(rpc_error(Value::Null, -32600, "expected a single JSON-RPC message"));
    };
    let Some(method) = object.get("method").and_then(Value::as_str) else {
        // No method: a response to something — we never send requests, so ignore.
        return None;
    };
    // No id: a notification (`notifications/initialized`, `notifications/cancelled`).
    let id = object.get("id").filter(|id| !id.is_null())?.clone();
    let params = object.get("params").cloned().unwrap_or_else(|| json!({}));

    let result = match method {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(Value::as_str).unwrap_or("");
            let protocol =
                if SUPPORTED_PROTOCOLS.contains(&asked) { asked } else { FALLBACK_PROTOCOL };
            Ok(json!({
                "protocolVersion": protocol,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": {
                    "name": "dth-character-studio",
                    "title": "DTH Character Studio",
                    "version": version,
                },
                "instructions": INSTRUCTIONS,
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => dispatch(BridgeKind::List, params),
        "tools/call" => dispatch(BridgeKind::Call, params),
        _ => Err(BridgeError { code: -32601, message: format!("method not found: {method}") }),
    };
    Some(match result {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err(error) => rpc_error(id, error.code, &error.message),
    })
}

// --- the bridge to the webview ---------------------------------------------------

/// A window's answer to a forwarded request.
type BridgeReply = Result<Value, BridgeError>;

struct Pending {
    /// The window asked — so a closing window can fail what it still owes.
    label: String,
    reply: mpsc::Sender<BridgeReply>,
}

/// App-managed state: the server (when on), the windows that can answer, and
/// the requests waiting on one.
#[derive(Default)]
pub(crate) struct McpState {
    server: Mutex<Option<Running>>,
    /// The last start failure, for the Settings card.
    last_error: Mutex<String>,
    /// Labels of windows whose bridge is listening.
    ready: Mutex<HashSet<String>>,
    pending: Mutex<HashMap<u64, Pending>>,
    next_id: AtomicU64,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

impl McpState {
    fn status(&self) -> McpStatus {
        let server = lock(&self.server);
        McpStatus {
            running: server.is_some(),
            port: server.as_ref().map_or(0, |s| s.port),
            error: lock(&self.last_error).clone(),
        }
    }

    /// A window went away: it can answer nothing any more, and whatever it was
    /// asked fails now instead of at the timeout.
    pub(crate) fn window_closed(&self, label: &str) {
        lock(&self.ready).remove(label);
        // Dropping the sender is the failure signal (the waiter's recv errors).
        lock(&self.pending).retain(|_, pending| pending.label != label);
    }

    /// Pick the window that should answer: the one showing the project the call
    /// names (it has the editor that must be refreshed, and it is the window
    /// whose saves the call must not race), else any window that is listening.
    fn pick_window(&self, app: &tauri::AppHandle, project_dir: Option<&str>) -> Option<String> {
        use tauri::Manager;
        if let Some(dir) = project_dir {
            let projects = app.state::<crate::windows::WindowProjects>();
            // A window that shows the project but is not listening yet was
            // opened a moment ago (`open_project` returns when the window is
            // created, not when its page has loaded). Wait for it: handing the
            // call to another window meanwhile answers "that project is not
            // open" to the very call that follows open_project (measured).
            let deadline = Instant::now() + WINDOW_READY_WAIT;
            while let Some(label) = crate::windows::window_showing_project_dir(&projects, dir) {
                if app.get_webview_window(&label).is_none() {
                    break;
                }
                if lock(&self.ready).contains(&label) {
                    return Some(label);
                }
                if Instant::now() >= deadline {
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
        let ready = lock(&self.ready).clone();
        let alive = |label: &String| ready.contains(label) && app.get_webview_window(label).is_some();
        // Deterministic: the same window answers every project-less call.
        let mut labels: Vec<String> = ready.iter().filter(|l| alive(l)).cloned().collect();
        labels.sort();
        labels.into_iter().next()
    }

    /// Forward one request to a window and wait for `mcp_respond`.
    fn dispatch_to_window(
        &self,
        app: &tauri::AppHandle,
        kind: BridgeKind,
        params: Value,
    ) -> Result<Value, BridgeError> {
        use tauri::Emitter;
        let project = (kind == BridgeKind::Call)
            .then(|| params.get("arguments")?.get("project")?.as_str().map(str::to_string))
            .flatten();
        let label = self.pick_window(app, project.as_deref()).ok_or_else(|| {
            BridgeError::internal("no DTH Character Studio window is ready to answer yet")
        })?;

        let id = self.next_id.fetch_add(1, Ordering::SeqCst) + 1;
        let (tx, rx) = mpsc::channel();
        lock(&self.pending).insert(id, Pending { label: label.clone(), reply: tx });
        let payload = json!({ "id": id, "kind": kind.as_str(), "params": params });
        if let Err(e) = app.emit_to(&label, REQUEST_EVENT, payload) {
            lock(&self.pending).remove(&id);
            return Err(BridgeError::internal(format!("could not reach the studio window: {e}")));
        }
        match rx.recv_timeout(BRIDGE_TIMEOUT) {
            Ok(reply) => reply,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                lock(&self.pending).remove(&id);
                Err(BridgeError::internal(format!(
                    "the studio did not answer within {}s",
                    BRIDGE_TIMEOUT.as_secs()
                )))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(BridgeError::internal(
                "the studio window handling this call was closed",
            )),
        }
    }
}

// --- commands --------------------------------------------------------------------

/// Bring the server in line with the settings: start, stop, or restart on a
/// changed port/token. Idempotent — every window calls it at startup with the
/// same settings.json, and only the first call does anything.
#[tauri::command(async)]
pub fn mcp_configure(
    app: tauri::AppHandle,
    state: tauri::State<McpState>,
    config: McpConfig,
) -> McpStatus {
    use tauri::Manager;
    {
        let mut server = lock(&state.server);
        let unchanged = match server.as_ref() {
            Some(running) => {
                config.enabled && running.port == config.port && running.token == config.token
            }
            None => !config.enabled,
        };
        if !unchanged {
            // Stop first. A restart on the SAME port (a new token) then has to
            // wait for the old listener to let go — `restart_server`.
            let same_port = server.as_ref().is_some_and(|running| running.port == config.port);
            *server = None;
            *lock(&state.last_error) = String::new();
            if config.enabled {
                if config.token.trim().is_empty() {
                    *lock(&state.last_error) = "no access token is set".into();
                } else {
                    let handle = app.clone();
                    let dispatch: Dispatch = Arc::new(move |kind, params| {
                        handle.state::<McpState>().dispatch_to_window(&handle, kind, params)
                    });
                    let version = app.package_info().version.to_string();
                    let started = if same_port {
                        restart_server(config.port, &config.token, &version, &dispatch)
                    } else {
                        start_server(config.port, &config.token, &version, dispatch)
                    };
                    match started {
                        Ok(running) => *server = Some(running),
                        Err(e) => *lock(&state.last_error) = e,
                    }
                }
            }
        }
    }
    state.status()
}

/// The server's current state, for the Settings card.
#[tauri::command]
pub fn mcp_status(state: tauri::State<McpState>) -> McpStatus {
    state.status()
}

/// A window's bridge is listening — it may be handed requests from here on.
#[tauri::command]
pub fn mcp_bridge_ready(window: tauri::Window, state: tauri::State<McpState>) {
    lock(&state.ready).insert(window.label().to_string());
}

/// A window's answer to one forwarded request. `ok: false` carries
/// `{ message }` and becomes a JSON-RPC error (an unknown tool, a malformed
/// call); a tool that RAN and failed answers `ok: true` with an `isError`
/// result, which is how MCP reports tool failures.
#[tauri::command]
pub fn mcp_respond(state: tauri::State<McpState>, id: u64, ok: bool, payload: Value) {
    let Some(pending) = lock(&state.pending).remove(&id) else { return };
    let reply = if ok {
        Ok(payload)
    } else {
        let message = payload.get("message").and_then(Value::as_str).unwrap_or("the call failed");
        Err(BridgeError::invalid_params(message))
    };
    let _ = pending.reply.send(reply);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpStream;

    const TOKEN: &str = "test-token";

    fn echo_dispatch() -> Dispatch {
        Arc::new(|kind, params| match kind {
            BridgeKind::List => Ok(json!({ "tools": [{ "name": "studio_info" }] })),
            BridgeKind::Call => {
                if params.get("name").and_then(Value::as_str) == Some("nope") {
                    Err(BridgeError::invalid_params("unknown tool: nope"))
                } else {
                    Ok(json!({ "content": [{ "type": "text", "text": params.to_string() }] }))
                }
            }
        })
    }

    /// One raw HTTP exchange — no client crate, so the test sees exactly what
    /// is on the wire. Returns (status, body).
    fn http(port: u16, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> (u16, String) {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        let mut request = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\n");
        if !headers.iter().any(|(name, _)| name.eq_ignore_ascii_case("host")) {
            request.push_str(&format!("Host: 127.0.0.1:{port}\r\n"));
        }
        for (name, value) in headers {
            request.push_str(&format!("{name}: {value}\r\n"));
        }
        request.push_str(&format!("Content-Length: {}\r\n\r\n{body}", body.len()));
        stream.write_all(request.as_bytes()).unwrap();
        let mut raw = String::new();
        let _ = stream.read_to_string(&mut raw);
        let status = raw.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
        let body = raw.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
        (status, body)
    }

    fn auth() -> (&'static str, &'static str) {
        ("Authorization", "Bearer test-token")
    }

    fn post(port: u16, message: &Value) -> (u16, Value) {
        let (status, body) = http(
            port,
            "POST",
            "/mcp",
            &[auth(), ("Content-Type", "application/json")],
            &message.to_string(),
        );
        (status, serde_json::from_str(&body).unwrap_or(Value::Null))
    }

    #[test]
    fn instructions_name_the_trigger_topics_and_fit_a_clients_limit() {
        // The last sentences are the calling rules, so a client that cuts a
        // long text would lose exactly those.
        assert!(INSTRUCTIONS.len() < 2000, "{} bytes", INSTRUCTIONS.len());
        for topic in ["DazToHue", "Genesis", "ROM", "PoseAsset", "Houdini", "Unreal", "dth_guide"] {
            assert!(INSTRUCTIONS.contains(topic), "missing {topic}");
        }
        assert!(INSTRUCTIONS.ends_with("Start with studio_info."));
    }

    #[test]
    fn initialize_echoes_a_known_protocol_and_falls_back_on_an_unknown_one() {
        let dispatch = echo_dispatch();
        let ask = |version: &str| {
            let message = json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize",
                "params": { "protocolVersion": version } });
            handle_message(&message, "1.2.3", &dispatch).unwrap()
        };
        let known = ask("2025-03-26");
        assert_eq!(known["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(known["result"]["serverInfo"]["version"], "1.2.3");
        assert!(known["result"]["capabilities"]["tools"].is_object());
        assert_eq!(ask("1999-01-01")["result"]["protocolVersion"], FALLBACK_PROTOCOL);
    }

    #[test]
    fn notifications_and_responses_get_no_reply() {
        let dispatch = echo_dispatch();
        let notification = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
        assert!(handle_message(&notification, "1", &dispatch).is_none());
        let response = json!({ "jsonrpc": "2.0", "id": 4, "result": {} });
        assert!(handle_message(&response, "1", &dispatch).is_none());
    }

    #[test]
    fn unknown_methods_batches_and_failed_calls_are_json_rpc_errors() {
        let dispatch = echo_dispatch();
        let unknown = json!({ "jsonrpc": "2.0", "id": 2, "method": "resources/list" });
        assert_eq!(handle_message(&unknown, "1", &dispatch).unwrap()["error"]["code"], -32601);
        let batch = json!([{ "jsonrpc": "2.0", "id": 1, "method": "ping" }]);
        assert_eq!(handle_message(&batch, "1", &dispatch).unwrap()["error"]["code"], -32600);
        let bad_tool = json!({ "jsonrpc": "2.0", "id": "a", "method": "tools/call",
            "params": { "name": "nope" } });
        let reply = handle_message(&bad_tool, "1", &dispatch).unwrap();
        assert_eq!(reply["id"], "a", "the id is echoed verbatim, strings included");
        assert_eq!(reply["error"]["code"], -32602);
    }

    #[test]
    fn serves_tools_over_http_with_the_token() {
        let server = start_server(0, TOKEN, "9.9.9", echo_dispatch()).unwrap();
        let (status, list) =
            post(server.port, &json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }));
        assert_eq!(status, 200);
        assert_eq!(list["result"]["tools"][0]["name"], "studio_info");

        let (status, call) = post(
            server.port,
            &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call",
                "params": { "name": "studio_info", "arguments": {} } }),
        );
        assert_eq!(status, 200);
        assert_eq!(call["result"]["content"][0]["type"], "text");

        // A notification is accepted with no body.
        let (status, body) = http(
            server.port,
            "POST",
            "/mcp",
            &[auth()],
            &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }).to_string(),
        );
        assert_eq!((status, body.as_str()), (202, ""));
    }

    #[test]
    fn refuses_everything_that_is_not_an_authorized_loopback_post() {
        let server = start_server(0, TOKEN, "1", echo_dispatch()).unwrap();
        let port = server.port;
        let ping = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }).to_string();

        assert_eq!(http(port, "POST", "/mcp", &[], &ping).0, 401, "no token");
        let wrong = [("Authorization", "Bearer nope")];
        assert_eq!(http(port, "POST", "/mcp", &wrong, &ping).0, 401, "wrong token");
        // A web page that somehow learned the token is still refused by origin…
        let evil_origin = [auth(), ("Origin", "https://evil.example")];
        assert_eq!(http(port, "POST", "/mcp", &evil_origin, &ping).0, 403);
        // …and a DNS-rebound hostname by its Host header.
        let rebound = [auth(), ("Host", "evil.example:4000")];
        assert_eq!(http(port, "POST", "/mcp", &rebound, &ping).0, 403);
        assert_eq!(http(port, "GET", "/mcp", &[auth()], "").0, 405, "no SSE stream offered");
        assert_eq!(http(port, "POST", "/other", &[auth()], &ping).0, 404);
        assert_eq!(http(port, "POST", "/mcp", &[auth()], "{not json").0, 400);

        let local_origin = [auth(), ("Origin", "http://localhost:5173")];
        assert_eq!(http(port, "POST", "/mcp", &local_origin, &ping).0, 200);
        let by_name = [auth(), ("Host", "localhost:1")];
        assert_eq!(http(port, "POST", "/mcp", &by_name, &ping).0, 200);
    }

    #[test]
    fn a_restart_on_the_same_port_binds_again() {
        // What replacing the access token in Settings does: stop, then start on
        // the port just released. The call under test is the ONE the command
        // makes — an earlier version of this test retried in the test itself,
        // which hid that the command did not.
        let server = start_server(0, TOKEN, "1", echo_dispatch()).unwrap();
        let port = server.port;
        drop(server);
        let restarted = restart_server(port, "another-token", "1", &echo_dispatch());
        assert_eq!(restarted.map(|running| running.port), Ok(port));
    }

    #[test]
    fn loopback_authorities() {
        for ok in ["127.0.0.1", "127.0.0.1:4337", "localhost:80", "LOCALHOST", "[::1]:9"] {
            assert!(is_loopback_authority(ok), "{ok}");
        }
        for bad in ["evil.example", "127.0.0.1.evil.example", "evil.example:127", ""] {
            assert!(!is_loopback_authority(bad), "{bad}");
        }
        assert!(origin_is_loopback("http://127.0.0.1:3000"));
        assert!(!origin_is_loopback("null"));
        assert!(!origin_is_loopback("https://localhost.evil.example"));
    }
}
