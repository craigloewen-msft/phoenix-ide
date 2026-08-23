//! API-boundary end-to-end tests against a real server process.
//!
//! Spawns the built `phoenix_ide` binary on an ephemeral port with an isolated
//! `SQLite` database and `PHOENIX_ENABLE_MOCK_MODEL=1`, then drives it over the
//! same HTTP surface the browser uses. Scenarios select scripted mock
//! responses with the `[[scenario:NAME]]` / `[[perf:N]]` / `[[retry:…]]`
//! markers defined in `phoenix-llm`'s `mock` module.
//!
//! One server serves every scenario: startup dominates the runtime, and the
//! scenarios are independent because each creates its own conversation.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const SCENARIO_TIMEOUT: Duration = Duration::from_secs(45);
const STARTUP_TIMEOUT: Duration = Duration::from_secs(60);
/// 1x1 transparent PNG.
const TINY_PNG_B64: &str =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

#[tokio::test(flavor = "multi_thread")]
async fn api_boundary_scenarios() {
    let server = Server::start().await;
    let client = Client {
        http: reqwest::Client::new(),
        base: server.base_url.clone(),
        repo_root: server.repo_root.clone(),
    };

    list_models(&client).await;
    text_streaming(&client).await;
    multi_tool(&client).await;
    think_tool(&client).await;
    read_file(&client).await;
    patch(&client).await;
    continuation(&client).await;
    mid_stream_cancel(&client).await;
    image_roundtrip(&client).await;
    bad_request_is_recoverable(&client).await;
}

// ----------------------------------------------------------------- scenarios

/// The mock model must be advertised, and one model must be the default —
/// every other scenario depends on the server naming a usable model.
async fn list_models(client: &Client) {
    let models = client.get("/api/models").await;
    let names = models["models"].as_array().expect("models array");
    assert!(
        names.iter().any(|m| m["id"] == "mock"),
        "mock model not advertised: {models}"
    );
    assert!(
        models["default"].as_str().is_some_and(|d| !d.is_empty()),
        "no default model advertised: {models}"
    );
}

/// A streamed turn persists exactly the tokens it streamed.
async fn text_streaming(client: &Client) {
    let conv = client
        .new_conversation("[[perf:8]] stream this turn", None)
        .await;
    let final_state = client
        .poll_idle(&conv, |messages| !agent_text(messages).is_empty())
        .await;
    let words = agent_text(&messages(&final_state))
        .split_whitespace()
        .count();
    assert_eq!(words, 8, "streamed word count did not survive persistence");
}

/// Two tool calls in one turn both execute and both report success.
async fn multi_tool(client: &Client) {
    let conv = client
        .new_conversation("[[scenario:multi_tool]] go", None)
        .await;
    let final_state = client
        .poll_idle(&conv, |messages| count_tool_use(messages, "bash") == 2)
        .await;
    assert_tool_results_ok(&messages(&final_state), "bash");
}

/// Catches input-schema drift between a mock `ToolUse` payload and the real tool.
async fn think_tool(client: &Client) {
    let conv = client
        .new_conversation("[[scenario:think]] explain", None)
        .await;
    let final_state = client
        .poll_idle(&conv, |messages| has_tool_use(messages, "think"))
        .await;
    assert_tool_results_ok(&messages(&final_state), "think");
}

async fn read_file(client: &Client) {
    let conv = client
        .new_conversation("[[scenario:read_file]] inspect", None)
        .await;
    let final_state = client
        .poll_idle(&conv, |messages| has_tool_use(messages, "read_file"))
        .await;
    assert_tool_results_ok(&messages(&final_state), "read_file");
}

/// The patch tool's write reaches the filesystem, not just the transcript.
async fn patch(client: &Client) {
    let work_dir = tempfile::tempdir().expect("patch work dir");
    let conv = client
        .new_conversation(
            "[[scenario:patch]] write",
            Some(&work_dir.path().to_string_lossy()),
        )
        .await;
    let final_state = client
        .poll_idle(&conv, |messages| has_tool_use(messages, "patch"))
        .await;
    assert_tool_results_ok(&messages(&final_state), "patch");

    let written = work_dir.path().join("e2e-mock-patch-out.txt");
    let body = std::fs::read_to_string(&written)
        .unwrap_or_else(|e| panic!("patch tool did not write {}: {e}", written.display()));
    assert_eq!(body, "hello from mock patch scenario\n");
}

/// A second turn in the same conversation appends rather than replacing, and a
/// completed turn releases ownership so the next message is accepted directly.
async fn continuation(client: &Client) {
    let conv = client
        .new_conversation("[[scenario:plain_text]] one", None)
        .await;
    client
        .poll_idle(&conv, |messages| {
            agent_text(messages).contains("analyzed the situation")
        })
        .await;

    let accepted = client
        .post(
            &format!("/api/conversations/{conv}/chat"),
            &chat_body("[[scenario:markdown]] two"),
        )
        .await;
    assert_ne!(
        accepted["steering"],
        json!(true),
        "a completed turn queued the next message as steering instead of accepting it"
    );

    let final_state = client
        .poll_idle(&conv, |messages| {
            agent_text(messages).contains("## Analysis")
        })
        .await;
    let all = messages(&final_state);
    let users = all.iter().filter(|m| m["message_type"] == "user").count();
    assert!(users >= 2, "second user message was not persisted");
    assert!(
        agent_text(&all).contains("analyzed the situation"),
        "first turn's response was lost by the second turn"
    );
}

/// Cancelling mid-stream converges to idle rather than stranding the state.
async fn mid_stream_cancel(client: &Client) {
    let conv = client
        .new_conversation("[[scenario:long]] start streaming", None)
        .await;
    // Creation returns an instant provisioning shell; wait for the worker to
    // submit the turn, or the cancel is a no-op against an idle conversation.
    client
        .poll_until(
            "turn started",
            |snapshot| !matches!(state_kind(snapshot), "idle" | "provisioning"),
            &conv,
        )
        .await;

    let cancelled = client
        .post(&format!("/api/conversations/{conv}/cancel"), &json!({}))
        .await;
    assert_ne!(cancelled["no_op"], json!(true), "cancel was a no-op");

    client
        .poll_until("idle after cancel", |s| state_kind(s) == "idle", &conv)
        .await;
}

/// Images survive the create-conversation round trip into the transcript.
async fn image_roundtrip(client: &Client) {
    let body = json!({
        "cwd": client.repo_root,
        "model": "mock",
        "text": "[[scenario:plain_text]] describe",
        "images": [{ "media_type": "image/png", "data": TINY_PNG_B64 }],
        "message_id": uuid::Uuid::new_v4().to_string(),
    });
    let created = client.post("/api/conversations/new", &body).await;
    let conv = created["conversation"]["id"]
        .as_str()
        .expect("conversation id")
        .to_string();

    let final_state = client
        .poll_idle(&conv, |messages| !agent_text(messages).is_empty())
        .await;
    let stored = messages(&final_state);
    let user = stored
        .iter()
        .find(|m| m["message_type"] == "user")
        .expect("user message");
    let images = user["content"]["images"].as_array();
    assert!(
        images.is_some_and(|i| i.len() == 1),
        "image was dropped from the persisted user message: {user}"
    );
}

/// A bad request must not strand the task: the error is dismissible and the
/// conversation accepts a follow-up turn afterwards.
/// See specs/adrs/034_persisted-conversation-errors-are-resumable-by-construction.md.
async fn bad_request_is_recoverable(client: &Client) {
    let conv = client
        .new_conversation("[[retry:invalid_request,1]] go", None)
        .await;
    let errored = client
        .poll_until_with(
            "error state",
            |s| state_kind(s) == "error",
            &conv,
            OnError::Tolerate,
        )
        .await;
    assert_eq!(
        errored["conversation"]["state"]["error_kind"], "invalid_request",
        "expected an invalid_request error"
    );

    client
        .post(
            &format!("/api/conversations/{conv}/dismiss-error"),
            &json!({}),
        )
        .await;
    client
        .poll_until_with(
            "idle after dismiss",
            |s| state_kind(s) == "idle",
            &conv,
            OnError::Tolerate,
        )
        .await;

    client
        .post(
            &format!("/api/conversations/{conv}/chat"),
            &chat_body("[[scenario:plain_text]] continue the task"),
        )
        .await;
    let resumed = client
        .poll_idle(&conv, |messages| !agent_text(messages).is_empty())
        .await;
    assert!(
        !agent_text(&messages(&resumed)).is_empty(),
        "resumed turn produced no response"
    );
}

// -------------------------------------------------------------------- harness

struct Server {
    process: Child,
    base_url: String,
    repo_root: String,
    log: PathBuf,
    _tmp: tempfile::TempDir,
}

impl Server {
    async fn start() -> Self {
        let tmp = tempfile::tempdir().expect("server tmpdir");
        let repo_root = repo_root();
        let port = free_port();
        let log = tmp.path().join("phoenix.log");
        let log_file = std::fs::File::create(&log).expect("log file");

        let mut command = Command::new(env!("CARGO_BIN_EXE_phoenix_ide"));
        command
            .current_dir(tmp.path())
            .stdin(Stdio::null())
            .stdout(Stdio::from(log_file.try_clone().expect("log handle")))
            .stderr(Stdio::from(log_file));
        isolate_env(&mut command, tmp.path(), port);
        let process = command.spawn().expect("spawn phoenix_ide");

        let base_url = format!("http://127.0.0.1:{port}");
        let server = Self {
            process,
            base_url,
            repo_root,
            log,
            _tmp: tmp,
        };
        server.await_ready().await;
        server
    }

    async fn await_ready(&self) {
        let client = reqwest::Client::new();
        let deadline = Instant::now() + STARTUP_TIMEOUT;
        while Instant::now() < deadline {
            if let Ok(response) = client
                .get(format!("{}/version", self.base_url))
                .send()
                .await
            {
                if response.status().is_success() {
                    return;
                }
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!(
            "phoenix_ide did not become healthy in {STARTUP_TIMEOUT:?}\n--- log ---\n{}",
            std::fs::read_to_string(&self.log).unwrap_or_default()
        );
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

/// Point every home/config/credential lookup at an empty per-run root, so the
/// developer's real providers, credentials, and MCP config cannot leak in.
fn isolate_env(command: &mut Command, tmp: &Path, port: u16) {
    for (key, dir) in [
        ("HOME", "home"),
        ("XDG_CONFIG_HOME", "config"),
        ("CODEX_HOME", "codex"),
        ("PHOENIX_DATA_DIR", "data"),
    ] {
        let path = tmp.join(dir);
        std::fs::create_dir_all(&path).expect("isolated dir");
        command.env(key, path);
    }
    command
        .env("PHOENIX_PORT", port.to_string())
        .env("PHOENIX_DB_PATH", tmp.join("phoenix.db"))
        .env("PHOENIX_BIND_ADDR", "127.0.0.1")
        .env("PHOENIX_ENABLE_MOCK_MODEL", "1")
        .env("PHOENIX_DISABLE_OLLAMA", "1")
        .env("DEFAULT_MODEL", "mock")
        .env("PHOENIX_LOG_STDOUT", "true")
        .env("PHOENIX_TRACE_EXPORTER", "none")
        .env("RUST_LOG", "warn");
    for key in [
        "ANTHROPIC_API_KEY",
        "OPENAI_API_KEY",
        "LLM_API_KEY_HELPER",
        "OPENAI_USE_CODEX_AUTH",
        "PHOENIX_LLM_MODELS",
        "PHOENIX_LLM_MODELS_ONLY",
        "OLLAMA_CHAT_COMPLETIONS_BASE_URL",
        "OLLAMA_MODEL",
        "PHOENIX_PASSWORD",
        "PHOENIX_TLS",
        "PHOENIX_TLS_CERT_PATH",
        "PHOENIX_TLS_KEY_PATH",
        "PHOENIX_LOG_FILE",
    ] {
        command.env_remove(key);
    }
}

struct Client {
    http: reqwest::Client,
    base: String,
    repo_root: String,
}

impl Client {
    async fn get(&self, path: &str) -> Value {
        let response = self
            .http
            .get(format!("{}{path}", self.base))
            .send()
            .await
            .unwrap_or_else(|e| panic!("GET {path}: {e}"));
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        assert!(status.is_success(), "GET {path} -> {status}: {body}");
        serde_json::from_str(&body).unwrap_or_else(|e| panic!("GET {path} body: {e}"))
    }

    async fn post(&self, path: &str, body: &Value) -> Value {
        let response = self
            .http
            .post(format!("{}{path}", self.base))
            .json(body)
            .send()
            .await
            .unwrap_or_else(|e| panic!("POST {path}: {e}"));
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        assert!(status.is_success(), "POST {path} -> {status}: {text}");
        serde_json::from_str(&text).unwrap_or(Value::Null)
    }

    async fn new_conversation(&self, text: &str, cwd: Option<&str>) -> String {
        let body = json!({
            "cwd": cwd.unwrap_or(&self.repo_root),
            "model": "mock",
            "text": text,
            "images": [],
            "message_id": uuid::Uuid::new_v4().to_string(),
        });
        let created = self.post("/api/conversations/new", &body).await;
        created["conversation"]["id"]
            .as_str()
            .expect("conversation id")
            .to_string()
    }

    /// Poll until the conversation is idle *and* the transcript satisfies
    /// `predicate`. Idle alone is not evidence: a conversation is idle both
    /// before its turn starts and after it finishes.
    async fn poll_idle(&self, conv: &str, predicate: impl Fn(&[Value]) -> bool) -> Value {
        self.poll_until(
            "idle with expected transcript",
            |snapshot| state_kind(snapshot) == "idle" && predicate(&messages(snapshot)),
            conv,
        )
        .await
    }

    async fn poll_until(
        &self,
        label: &str,
        predicate: impl Fn(&Value) -> bool,
        conv: &str,
    ) -> Value {
        self.poll_until_with(label, predicate, conv, OnError::Abort)
            .await
    }

    async fn poll_until_with(
        &self,
        label: &str,
        predicate: impl Fn(&Value) -> bool,
        conv: &str,
        on_error: OnError,
    ) -> Value {
        let deadline = Instant::now() + SCENARIO_TIMEOUT;
        let mut last = Value::Null;
        while Instant::now() < deadline {
            last = self.get(&format!("/api/conversations/{conv}")).await;
            if predicate(&last) {
                return last;
            }
            assert!(
                state_kind(&last) != "error" || on_error == OnError::Tolerate,
                "conversation errored while waiting for {label}: {}",
                last["conversation"]["state"]
            );
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!(
            "timed out waiting for {label} (last state: {})",
            state_kind(&last)
        );
    }
}

/// Whether a poll aborts when the conversation enters `error`.
///
/// A conversation that errored will never satisfy a success predicate, so
/// aborting reports the cause instead of a timeout. Waits that are *about* the
/// error lifecycle tolerate it: `error` is a state they legally observe on the
/// way to their target.
#[derive(Clone, Copy, PartialEq, Eq)]
enum OnError {
    Abort,
    Tolerate,
}

// -------------------------------------------------------------------- helpers

fn chat_body(text: &str) -> Value {
    json!({
        "text": text,
        "images": [],
        "message_id": uuid::Uuid::new_v4().to_string(),
    })
}

fn repo_root() -> String {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("workspace root")
        .to_string_lossy()
        .into_owned()
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .expect("bind ephemeral port")
        .local_addr()
        .expect("local addr")
        .port()
}

fn messages(snapshot: &Value) -> Vec<Value> {
    snapshot["messages"].as_array().cloned().unwrap_or_default()
}

fn state_kind(snapshot: &Value) -> &str {
    snapshot["conversation"]["state"]["type"]
        .as_str()
        .unwrap_or("unknown")
}

/// Concatenated text blocks of every assistant message.
fn agent_text(messages: &[Value]) -> String {
    messages
        .iter()
        .filter(|m| m["message_type"] == "agent")
        .filter_map(|m| m["content"].as_array())
        .flatten()
        .filter(|block| block["type"] == "text")
        .filter_map(|block| block["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n")
}

fn count_tool_use(messages: &[Value], name: &str) -> usize {
    messages
        .iter()
        .filter(|m| m["message_type"] == "agent")
        .filter_map(|m| m["content"].as_array())
        .flatten()
        .filter(|block| block["type"] == "tool_use" && block["name"] == name)
        .count()
}

fn has_tool_use(messages: &[Value], name: &str) -> bool {
    count_tool_use(messages, name) > 0
}

fn assert_tool_results_ok(messages: &[Value], tool: &str) {
    assert!(
        has_tool_use(messages, tool),
        "expected a '{tool}' tool use in the transcript"
    );
    let results: Vec<&Value> = messages
        .iter()
        .filter(|m| m["message_type"] == "tool")
        .collect();
    assert!(!results.is_empty(), "expected a {tool} tool result message");
    for result in results {
        assert_eq!(
            result["content"]["is_error"],
            json!(false),
            "{tool} tool result reported an error: {result}"
        );
    }
}
