use super::*;
use crate::LlmClient;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

struct MockRequest {
    method_path: String,
    body: String,
}

fn read_http_request(stream: &mut std::net::TcpStream) -> MockRequest {
    let mut reader = BufReader::new(stream);
    let mut head = String::new();
    let mut content_len = 0usize;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
            break;
        }
        if let Some(val) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            content_len = val.trim().parse::<usize>().unwrap_or(0);
        }
        head.push_str(&line);
    }
    let mut body_buf = vec![0u8; content_len];
    if content_len > 0 {
        let _ = reader.read_exact(&mut body_buf);
    }
    let first_line = head.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");
    MockRequest {
        method_path: format!("{method} {path}"),
        body: String::from_utf8_lossy(&body_buf).into_owned(),
    }
}

fn mock_response_body(req: &MockRequest, evicted: &Arc<Mutex<bool>>, log: &Arc<Mutex<Vec<String>>>) -> String {
    match req.method_path.as_str() {
        "GET /api/version" => r#"{"version":"0.5.7"}"#.to_string(),
        "GET /api/tags" => {
            r#"{"models":[{"name":"qwen2.5-coder:7b","size":4683075271,"digest":"abc","modified_at":"2026-01-01T00:00:00Z","details":{"family":"qwen2","parameter_size":"7.6B","quantization_level":"Q4_K_M"}}]}"#.to_string()
        }
        "GET /api/ps" => {
            if *evicted.lock().unwrap() {
                r#"{"models":[{"name":"qwen2.5-coder:7b","size":4683075271,"size_vram":0,"expires_at":"2026-01-01T00:00:00Z"}]}"#.to_string()
            } else {
                r#"{"models":[{"name":"qwen2.5-coder:7b","size":4683075271,"size_vram":4683075271,"expires_at":"2026-01-01T00:05:00Z"}]}"#.to_string()
            }
        }
        "POST /api/chat" => {
            if req.body.contains("\"keep_alive\":0") {
                *evicted.lock().unwrap() = true;
                log.lock().unwrap().push("UNLOAD_KEEP_ALIVE_0".to_string());
            }
            r#"{"message":{"role":"assistant","content":"ok-reply"},"prompt_eval_count":120,"eval_count":40,"prompt_eval_duration":250000000,"eval_duration":1000000000,"load_duration":50000000}"#.to_string()
        }
        _ => r#"{"status":"ok"}"#.to_string(),
    }
}

fn spawn_mock_ollama() -> (String, Arc<Mutex<Vec<String>>>, std::thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let log: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let log_c = Arc::clone(&log);
    let evicted = Arc::new(Mutex::new(false));
    let evicted_c = Arc::clone(&evicted);

    let handle = std::thread::spawn(move || {
        for stream in listener.incoming().take(10) {
            let Ok(mut s) = stream else { break };
            let req = read_http_request(&mut s);
            log_c.lock().unwrap().push(req.method_path.clone());
            let json_body = mock_response_body(&req, &evicted_c, &log_c);
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                json_body.len(),
                json_body
            );
            let _ = s.write_all(resp.as_bytes());
            let _ = s.flush();
        }
    });
    (format!("http://{addr}"), log, handle)
}

#[test]
fn tc27_loopback_tags_and_factory_slot_validation() {
    assert!(validate_ollama_loopback_url("http://127.0.0.1:11434").is_ok());
    assert!(validate_ollama_loopback_url("http://localhost:11434").is_ok());
    assert!(validate_ollama_loopback_url("http://[::1]:11434").is_ok());
    assert!(validate_ollama_loopback_url("http://192.168.1.50:11434").is_err());
    assert!(validate_ollama_loopback_url("https://ollama.example.com").is_err());
    assert!(validate_ollama_loopback_url("http://127.0.0.1@evil.com:11434").is_err());

    assert!(validate_ollama_tag("qwen2.5-coder:7b").is_ok());
    assert!(validate_ollama_tag("hf.co/org/model:Q4_K_M").is_ok());
    assert!(validate_ollama_tag("qwen3:8b; rm -rf /").is_err());
    assert!(validate_ollama_tag("../evil").is_err());
    assert!(validate_ollama_tag("").is_err());

    let mut slots = FactoryModelSlots::default();
    assert_eq!(
        validate_factory_slots(&slots, 10.0).unwrap(),
        VramSwapPolicy::SequentialSwap
    );
    assert_eq!(
        validate_factory_slots(&slots, 24.0).unwrap(),
        VramSwapPolicy::ConcurrentResident
    );
    assert_eq!(
        validate_factory_slots(&slots, 4.0).unwrap(),
        VramSwapPolicy::CpuOnly
    );

    slots.approver_model = slots.coding_model.clone();
    assert!(validate_factory_slots(&slots, 10.0).is_err());
    slots.allow_same_model_override = true;
    assert!(validate_factory_slots(&slots, 10.0).is_ok());
}

#[tokio::test]
async fn tc27_mock_ollama_client_and_eviction_order() {
    let (base_url, log, _srv) = spawn_mock_ollama();
    let client = OllamaClient::new(&base_url).unwrap();

    assert_eq!(client.version().await.unwrap(), "0.5.7");
    let tags = client.list_tags().await.unwrap();
    assert_eq!(tags.len(), 1);
    assert_eq!(tags[0].name, "qwen2.5-coder:7b");

    let ps_before = client.list_ps().await.unwrap();
    assert_eq!(ps_before[0].size_vram_bytes, 4_683_075_271);

    let msgs = [ChatMessage {
        role: "user".into(),
        content: "hi".into(),
    }];
    let (reply, metrics) = client
        .chat_with_metrics("qwen2.5-coder:7b", &msgs, Some("10m"), 16384)
        .await
        .unwrap();
    assert_eq!(reply, "ok-reply");
    assert_eq!(metrics.ttft_ms, 250);
    assert_eq!(metrics.load_duration_ms, 50);
    assert_eq!(metrics.prompt_tokens, 120);
    assert_eq!(metrics.completion_tokens, 40);
    assert!((metrics.tokens_per_sec - 40.0).abs() < 0.01);

    client.unload_model("qwen2.5-coder:7b").await.unwrap();
    let llm = LlmClient::new(base_url.clone(), base_url, None, true)
        .unwrap()
        .with_runtime(ModelRuntime::Ollama);
    let probe = llm.health_probe().await;
    assert_eq!(probe["reachable"], true);
    assert!(probe["url"].as_str().unwrap().ends_with("/api/version"));

    let trace = log.lock().unwrap();
    let unload_idx = trace.iter().position(|e| e == "UNLOAD_KEEP_ALIVE_0").unwrap();
    let post_ps_idx = trace[unload_idx..]
        .iter()
        .position(|e| e == "GET /api/ps")
        .unwrap();
    assert!(post_ps_idx > 0);
}
