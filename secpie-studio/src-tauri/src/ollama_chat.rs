use crate::helpers::DEFAULT_OLLAMA_URL;
use crate::ollama_commands::{find_ollama_binary, get_ollama_status};
use reqwest::Client;
use secpie_llm::ollama::{validate_ollama_loopback_url, validate_ollama_tag, OllamaClient};
use secpie_scrub::scrub_text;
use secpie_types::{ChatMessage, OllamaChatMetrics, OllamaStatus};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::process::{Command, Stdio};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const MAX_CHAT_MESSAGES: usize = 64;
const DEFAULT_NUM_CTX: u32 = 8192;
const MIN_NUM_CTX: u32 = 2048;
const MAX_NUM_CTX: u32 = 32768;
const CHAT_TIMEOUT_SECS: u64 = 300;
const DAEMON_POLL_ATTEMPTS: usize = 20;
const DAEMON_POLL_MS: u64 = 250;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaChatRequest {
    pub base_url: Option<String>,
    pub model: String,
    pub messages: Vec<ChatMessage>,
    pub num_ctx: Option<u32>,
    pub keep_alive: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaChatChunkEvent {
    pub model: String,
    pub delta: String,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaChatResponse {
    pub model: String,
    pub content: String,
    pub metrics: OllamaChatMetrics,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ParsedChatChunk {
    pub delta: String,
    pub done: bool,
    pub metrics: Option<OllamaChatMetrics>,
}

fn scrub_err(msg: impl AsRef<str>) -> String {
    scrub_text(msg.as_ref()).text
}

fn resolve_base_url(base_url: Option<&str>) -> String {
    base_url.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(DEFAULT_OLLAMA_URL).to_string()
}

fn normalize_ollama_base(raw_url: &str) -> String {
    let trimmed = raw_url.trim().trim_end_matches('/');
    trimmed.strip_suffix("/v1").unwrap_or(trimmed).to_string()
}

pub(crate) fn validate_chat_request(request: &OllamaChatRequest) -> Result<String, String> {
    let raw_url = resolve_base_url(request.base_url.as_deref());
    validate_ollama_loopback_url(&raw_url).map_err(|e| scrub_err(e.to_string()))?;
    validate_ollama_tag(&request.model).map_err(|e| scrub_err(e.to_string()))?;
    if request.messages.is_empty() {
        return Err(scrub_err("Chat request must contain at least one message."));
    }
    if request.messages.len() > MAX_CHAT_MESSAGES {
        return Err(scrub_err(format!("Chat request exceeds maximum of {MAX_CHAT_MESSAGES} messages.")));
    }
    Ok(raw_url)
}

fn build_chat_body(request: &OllamaChatRequest) -> Value {
    let num_ctx = request.num_ctx.unwrap_or(DEFAULT_NUM_CTX).clamp(MIN_NUM_CTX, MAX_NUM_CTX);
    let mut body = json!({
        "model": request.model,
        "messages": request.messages,
        "stream": true,
        "options": { "num_ctx": num_ctx },
    });
    if let Some(ka) = request.keep_alive.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        body["keep_alive"] = if ka == "0" { json!(0) } else { json!(ka) };
    }
    body
}

fn extract_chat_metrics(val: &Value) -> OllamaChatMetrics {
    let prompt_eval_ns = val.get("prompt_eval_duration").and_then(Value::as_u64).unwrap_or(0);
    let load_ns = val.get("load_duration").and_then(Value::as_u64).unwrap_or(0);
    let eval_ns = val.get("eval_duration").and_then(Value::as_u64).unwrap_or(0);
    let prompt_tokens = val.get("prompt_eval_count").and_then(Value::as_u64).unwrap_or(0);
    let completion_tokens = val.get("eval_count").and_then(Value::as_u64).unwrap_or(0);
    let tokens_per_sec = if eval_ns > 0 { (completion_tokens as f64) / (eval_ns as f64 / 1_000_000_000.0) } else { 0.0 };
    OllamaChatMetrics {
        ttft_ms: prompt_eval_ns / 1_000_000,
        tokens_per_sec,
        prompt_tokens,
        completion_tokens,
        load_duration_ms: load_ns / 1_000_000,
    }
}

pub(crate) fn parse_chat_stream_line(line: &str) -> Result<ParsedChatChunk, String> {
    let val: Value = serde_json::from_str(line).map_err(|e| scrub_err(format!("Invalid Ollama chat stream line: {e}")))?;
    if let Some(err) = val.get("error").and_then(Value::as_str) {
        return Err(scrub_err(format!("Ollama chat error: {err}")));
    }
    let delta = val.get("message").and_then(|m| m.get("content")).and_then(Value::as_str).unwrap_or("").to_string();
    let done = val.get("done").and_then(Value::as_bool).unwrap_or(false);
    Ok(ParsedChatChunk { delta, done, metrics: done.then(|| extract_chat_metrics(&val)) })
}

fn process_stream_line(
    app: &AppHandle, model: &str, line: &str, content: &mut String, metrics: &mut OllamaChatMetrics,
) -> Result<(), String> {
    let parsed = parse_chat_stream_line(line)?;
    if !parsed.delta.is_empty() {
        content.push_str(&parsed.delta);
    }
    if let Some(m) = parsed.metrics {
        *metrics = m;
    }
    if !parsed.delta.is_empty() || parsed.done {
        let _ = app.emit(
            "ollama:chat-chunk",
            &OllamaChatChunkEvent { model: model.to_string(), delta: parsed.delta, done: parsed.done },
        );
    }
    Ok(())
}

#[tauri::command]
pub async fn ollama_chat(
    app: AppHandle,
    request: OllamaChatRequest,
) -> Result<OllamaChatResponse, String> {
    let raw_url = validate_chat_request(&request)?;
    let chat_url = format!("{}/api/chat", normalize_ollama_base(&raw_url));
    let client = Client::builder()
        .timeout(Duration::from_secs(CHAT_TIMEOUT_SECS))
        .no_proxy()
        .build()
        .map_err(|e| scrub_err(format!("Failed building Ollama HTTP client: {e}")))?;
    let mut resp = client
        .post(&chat_url)
        .json(&build_chat_body(&request))
        .send()
        .await
        .map_err(|e| scrub_err(format!("Ollama /api/chat request failed: {e}")))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(scrub_err(format!("Ollama /api/chat returned {code}: {body}")));
    }

    let mut pending: Vec<u8> = Vec::new();
    let mut content = String::new();
    let mut metrics = OllamaChatMetrics::default();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| scrub_err(format!("Failed reading Ollama chat stream: {e}")))?
    {
        pending.extend_from_slice(&chunk);
        while let Some(idx) = pending.iter().position(|&b| b == b'\n') {
            let raw_line: Vec<u8> = pending.drain(..=idx).collect();
            let line = String::from_utf8_lossy(&raw_line);
            if !line.trim().is_empty() {
                process_stream_line(&app, &request.model, line.trim(), &mut content, &mut metrics)?;
            }
        }
    }
    let tail = String::from_utf8_lossy(&pending);
    if !tail.trim().is_empty() {
        process_stream_line(&app, &request.model, tail.trim(), &mut content, &mut metrics)?;
    }
    Ok(OllamaChatResponse { model: request.model, content, metrics })
}

#[tauri::command]
pub async fn start_ollama_daemon(base_url: Option<String>) -> Result<OllamaStatus, String> {
    let raw_url = resolve_base_url(base_url.as_deref());
    validate_ollama_loopback_url(&raw_url).map_err(|e| scrub_err(e.to_string()))?;
    let status = get_ollama_status(base_url.clone()).await?;
    if status.running {
        return Ok(status);
    }
    let Some(bin) = find_ollama_binary() else {
        return Err("Ollama is not installed. Install with: winget install Ollama.Ollama".to_string());
    };
    let mut cmd = Command::new(&bin);
    cmd.arg("serve").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn().map_err(|e| scrub_err(format!("Failed to start Ollama daemon: {e}")))?;

    let client = OllamaClient::new(&raw_url).map_err(|e| scrub_err(e.to_string()))?;
    for _ in 0..DAEMON_POLL_ATTEMPTS {
        let _ = tauri::async_runtime::spawn_blocking(|| {
            std::thread::sleep(Duration::from_millis(DAEMON_POLL_MS));
        })
        .await;
        if client.version().await.is_ok() {
            break;
        }
    }
    get_ollama_status(base_url).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_req(base_url: Option<&str>, model: &str, count: usize) -> OllamaChatRequest {
        let messages = (0..count)
            .map(|i| ChatMessage { role: "user".into(), content: format!("msg {i}") })
            .collect();
        OllamaChatRequest {
            base_url: base_url.map(ToString::to_string),
            model: model.to_string(),
            messages,
            num_ctx: None,
            keep_alive: None,
        }
    }

    #[test]
    fn validates_loopback_tag_and_message_bounds() {
        assert!(validate_chat_request(&sample_req(Some("https://api.openai.com"), "qwen2.5-coder:7b", 1)).is_err());
        assert!(validate_chat_request(&sample_req(None, "../evil", 1)).is_err());
        assert!(validate_chat_request(&sample_req(None, "qwen2.5-coder:7b", 0)).is_err());
        assert!(validate_chat_request(&sample_req(None, "qwen2.5-coder:7b", 65)).is_err());
        assert!(validate_chat_request(&sample_req(Some("http://127.0.0.1:11434/v1/"), "qwen2.5-coder:7b", 2)).is_ok());
    }

    #[test]
    fn parses_delta_done_metrics_and_scrubbed_error_chunks() {
        let delta = parse_chat_stream_line(r#"{"message":{"role":"assistant","content":"hi "},"done":false}"#);
        assert_eq!(delta, Ok(ParsedChatChunk { delta: "hi ".into(), done: false, metrics: None }));

        let done_json = r#"{"message":{"content":"!"},"done":true,"prompt_eval_duration":120000000,"load_duration":500000000,"eval_duration":2000000000,"prompt_eval_count":100,"eval_count":80}"#;
        let done = parse_chat_stream_line(done_json).expect("done line parses");
        let metrics = done.metrics.expect("metrics present on done");
        assert!(done.done && done.delta == "!");
        assert_eq!((metrics.ttft_ms, metrics.load_duration_ms, metrics.prompt_tokens, metrics.completion_tokens), (120, 500, 100, 80));
        assert!((metrics.tokens_per_sec - 40.0).abs() < 1e-6);

        let synthetic_token = format!("{}_{}_{}", "sk", "live", "0000000000abcdefghijklmnop");
        let err_payload = format!(r#"{{"error":"bad key {synthetic_token}"}}"#);
        let err = parse_chat_stream_line(&err_payload).unwrap_err();
        assert!(!err.contains(&synthetic_token));
        assert!(err.contains("[REDACTED_PAYMENT_KEY]"));
    }
}
