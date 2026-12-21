#![forbid(unsafe_code)]
//! Zero-extra-dependency stdio JSON-RPC 2.0 servers for:
//! - Model Context Protocol (MCP): used by stock Zed, optional VSCodium, and Antigravity plugin
//! - Agent Client Protocol (ACP): exposes the 4 declarative SecPie agents natively inside stock Zed

use secpie_agent::{load_agent_specs, run_agent};
use secpie_llm::LlmClient;
use secpie_sandbox::canonical_jail;
use secpie_scanner::{check_package_name, default_packs, scan_path};
use secpie_store::StoreBackend;
use secpie_types::{ActorContext, ChatMessage, GatewayConfig, ProvenanceTag, Role};
use serde_json::{json, Value};
use std::path::Path;
use tokio::io::{self, AsyncBufReadExt, AsyncWriteExt, BufReader};

fn jsonrpc_ok(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn jsonrpc_err(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": message.into() }
    })
}

pub fn mcp_tools_manifest() -> Value {
    json!({
        "tools": [
            {
                "name": "secpie_list_agents",
                "description": "List declarative SecPie role agents and their tool allowlists.",
                "inputSchema": { "type": "object", "properties": {} }
            },
            {
                "name": "secpie_scan_path",
                "description": "Scan a file or folder with SecPie's 5 deterministic packs (Unicode backdoors, slopsquatting, PCI/HIPAA/OWASP, layering, best-practices).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative path inside workspace root (defaults to '.')" },
                        "repo_id": { "type": "string" }
                    }
                }
            },
            {
                "name": "secpie_check_package",
                "description": "Verify a package name against SecPie's offline allowlist and typosquatting guard.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "ecosystem": { "type": "string", "enum": ["npm", "pypi", "crates", "go"] },
                        "package": { "type": "string" }
                    },
                    "required": ["ecosystem", "package"]
                }
            },
            {
                "name": "secpie_search_code",
                "description": "Hybrid BM25 + vector search over indexed repository chunks scoped by architecture layer.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string" },
                        "repo_id": { "type": "string" },
                        "layers": { "type": "array", "items": { "type": "string" } }
                    },
                    "required": ["query"]
                }
            },
            {
                "name": "secpie_analyze_architecture",
                "description": "Run clean-architecture layering and cycle detection across the workspace.",
                "inputSchema": { "type": "object", "properties": { "repo_id": { "type": "string" } } }
            },
            {
                "name": "secpie_record_provenance",
                "description": "Record an AI-origin provenance tag for accepted agent edits.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "repo_id": { "type": "string" },
                        "file_path": { "type": "string" },
                        "agent_id": { "type": "string" }
                    },
                    "required": ["repo_id", "file_path", "agent_id"]
                }
            },
            {
                "name": "secpie_run_agent",
                "description": "Run one of the 4 SecPie declarative agents against the local llama-server/Ollama model with PHI/secret scrubbing.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "agent_id": { "type": "string" },
                        "prompt": { "type": "string" },
                        "repo_id": { "type": "string" }
                    },
                    "required": ["agent_id", "prompt"]
                }
            }
        ]
    })
}

pub async fn handle_mcp_request(
    msg: &Value,
    cfg: &GatewayConfig,
    store: &dyn StoreBackend,
) -> Option<Value> {
    let method = msg.get("method").and_then(Value::as_str)?;
    let id = msg.get("id").cloned()?;
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));

    let resp = match method {
        "initialize" => jsonrpc_ok(
            id,
            json!({
                "protocolVersion": "2024-11-05",
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "secpie-local", "version": env!("CARGO_PKG_VERSION") }
            }),
        ),
        "ping" => jsonrpc_ok(id, json!({})),
        "tools/list" => jsonrpc_ok(id, mcp_tools_manifest()),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let tool_out = dispatch_mcp_tool(name, &args, cfg, store).await;
            match tool_out {
                Ok(text) => jsonrpc_ok(id, json!({ "content": [{ "type": "text", "text": text }] })),
                Err(err) => jsonrpc_ok(
                    id,
                    json!({ "isError": true, "content": [{ "type": "text", "text": err }] }),
                ),
            }
        }
        other => jsonrpc_err(id, -32601, format!("Unknown MCP method: {other}")),
    };
    Some(resp)
}

async fn dispatch_mcp_tool(
    name: &str,
    args: &Value,
    cfg: &GatewayConfig,
    store: &dyn StoreBackend,
) -> std::result::Result<String, String> {
    match name {
        "secpie_list_agents" => {
            let agents = load_agent_specs(&cfg.agents_dir);
            serde_json::to_string_pretty(&agents.values().collect::<Vec<_>>())
                .map_err(|e| e.to_string())
        }
        "secpie_scan_path" => {
            let rel = args.get("path").and_then(Value::as_str).unwrap_or(".");
            let repo_id = args.get("repo_id").and_then(Value::as_str).unwrap_or("local");
            let safe = canonical_jail(&cfg.workspace_root, Path::new(rel)).map_err(|e| e.to_string())?;
            let report = scan_path(repo_id, &safe, &cfg.rules_dir, &default_packs())
                .map_err(|e| e.to_string())?;
            serde_json::to_string_pretty(&report).map_err(|e| e.to_string())
        }
        "secpie_check_package" => {
            let eco = args.get("ecosystem").and_then(Value::as_str).unwrap_or("npm");
            let pkg = args.get("package").and_then(Value::as_str).ok_or("Missing 'package'")?;
            match check_package_name(eco, pkg, &cfg.rules_dir) {
                Some(f) => serde_json::to_string_pretty(&f).map_err(|e| e.to_string()),
                None => Ok(json!({ "ok": true, "ecosystem": eco, "package": pkg }).to_string()),
            }
        }
        "secpie_search_code" => {
            let q = args.get("query").and_then(Value::as_str).ok_or("Missing 'query'")?;
            let repo_id = args.get("repo_id").and_then(Value::as_str).unwrap_or("local");
            let layers: Vec<String> = args
                .get("layers")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).map(ToString::to_string).collect())
                .unwrap_or_default();
            let hits = store
                .hybrid_search(repo_id, q, &[], &layers, 8)
                .map_err(|e| e.to_string())?;
            serde_json::to_string_pretty(&hits).map_err(|e| e.to_string())
        }
        "secpie_analyze_architecture" => {
            let repo_id = args.get("repo_id").and_then(Value::as_str).unwrap_or("local");
            let report = scan_path(
                repo_id,
                &cfg.workspace_root,
                &cfg.rules_dir,
                &["modularization".to_string()],
            )
            .map_err(|e| e.to_string())?;
            serde_json::to_string_pretty(&report).map_err(|e| e.to_string())
        }
        "secpie_record_provenance" => {
            let repo_id = args.get("repo_id").and_then(Value::as_str).ok_or("Missing 'repo_id'")?;
            let file_path = args.get("file_path").and_then(Value::as_str).ok_or("Missing 'file_path'")?;
            let agent_id = args.get("agent_id").and_then(Value::as_str).ok_or("Missing 'agent_id'")?;
            let tag = ProvenanceTag::new(
                repo_id.into(),
                file_path.into(),
                agent_id.into(),
                cfg.model_profile.clone(),
                cfg.local_default_user.clone(),
            );
            store.record_provenance(&tag).map_err(|e| e.to_string())?;
            serde_json::to_string_pretty(&tag).map_err(|e| e.to_string())
        }
        "secpie_run_agent" => {
            let agent_id = args.get("agent_id").and_then(Value::as_str).ok_or("Missing 'agent_id'")?;
            let prompt = args.get("prompt").and_then(Value::as_str).ok_or("Missing 'prompt'")?;
            let repo_id = args.get("repo_id").and_then(Value::as_str).unwrap_or("local");
            let agents = load_agent_specs(&cfg.agents_dir);
            let spec = agents.get(agent_id).ok_or_else(|| format!("Unknown agent '{agent_id}'"))?;
            let profile = cfg.active_profile().map_err(|e| e.to_string())?;
            let api_key = LlmClient::load_api_key(cfg.api_key_file.as_deref()).map_err(|e| e.to_string())?;
            let llm = LlmClient::new(cfg.inference_url.clone(), cfg.embedding_url.clone(), api_key, cfg.airgap_mode)
                .map_err(|e| e.to_string())?;
            let actor = ActorContext {
                user_id: cfg.local_default_user.clone(),
                role: Role::Admin,
                sso_groups: vec!["local".into()],
            };
            let res = run_agent(
                spec,
                &actor,
                repo_id,
                &[ChatMessage { role: "user".into(), content: prompt.into() }],
                &llm,
                &profile,
                store,
                &cfg.workspace_root,
                &cfg.rules_dir,
            )
            .await
            .map_err(|e| e.to_string())?;
            serde_json::to_string_pretty(&res).map_err(|e| e.to_string())
        }
        other => Err(format!("Unknown tool: {other}")),
    }
}

pub async fn run_mcp_stdio(cfg: GatewayConfig, store: &dyn StoreBackend) -> secpie_types::Result<()> {
    let stdin = BufReader::new(io::stdin());
    let mut lines = stdin.lines();
    let mut stdout = io::stdout();

    while let Some(line) = lines.next_line().await? {
        if line.trim().is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some(reply) = handle_mcp_request(&msg, &cfg, store).await {
            let mut out = serde_json::to_string(&reply)?;
            out.push('\n');
            stdout.write_all(out.as_bytes()).await?;
            stdout.flush().await?;
        }
    }
    Ok(())
}

pub async fn handle_acp_request(
    msg: &Value,
    agent_id: &str,
    cfg: &GatewayConfig,
    store: &dyn StoreBackend,
) -> Option<Value> {
    let method = msg.get("method").and_then(Value::as_str)?;
    let id = msg.get("id").cloned()?;
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));

    let resp = match method {
        "initialize" => jsonrpc_ok(
            id,
            json!({
                "protocolVersion": 1,
                "agentInfo": {
                    "name": format!("secpie-{agent_id}"),
                    "title": format!("SecPie ({agent_id})"),
                    "version": env!("CARGO_PKG_VERSION"),
                },
                "agentCapabilities": { "loadSession": false }
            }),
        ),
        "session/new" => jsonrpc_ok(id, json!({ "sessionId": format!("secpie-session-{agent_id}") })),
        "session/prompt" => {
            let prompt_text = params
                .get("prompt")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|p| p.get("text").and_then(Value::as_str))
                        .collect::<Vec<_>>()
                        .join("\n")
                })
                .or_else(|| params.get("text").and_then(Value::as_str).map(ToString::to_string))
                .unwrap_or_default();

            let agents = load_agent_specs(&cfg.agents_dir);
            let Some(spec) = agents.get(agent_id) else {
                return Some(jsonrpc_err(id, -32001, format!("Unknown agent '{agent_id}'")));
            };
            let profile = match cfg.active_profile() {
                Ok(p) => p,
                Err(e) => return Some(jsonrpc_err(id, -32002, e.to_string())),
            };
            let api_key = LlmClient::load_api_key(cfg.api_key_file.as_deref()).unwrap_or(None);
            let llm = match LlmClient::new(
                cfg.inference_url.clone(),
                cfg.embedding_url.clone(),
                api_key,
                cfg.airgap_mode,
            ) {
                Ok(c) => c,
                Err(e) => return Some(jsonrpc_err(id, -32003, e.to_string())),
            };
            let actor = ActorContext {
                user_id: cfg.local_default_user.clone(),
                role: Role::Admin,
                sso_groups: vec!["local".into()],
            };
            match run_agent(
                spec,
                &actor,
                "local",
                &[ChatMessage { role: "user".into(), content: prompt_text }],
                &llm,
                &profile,
                store,
                &cfg.workspace_root,
                &cfg.rules_dir,
            )
            .await
            {
                Ok(res) => jsonrpc_ok(
                    id,
                    json!({
                        "stopReason": "end_turn",
                        "content": res.response,
                        "proposedEdits": res.proposed_edits,
                        "hookFindings": res.hook_findings,
                        "redactions": res.redactions,
                    }),
                ),
                Err(e) => jsonrpc_err(id, -32004, e.to_string()),
            }
        }
        "session/cancel" => jsonrpc_ok(id, json!({})),
        other => jsonrpc_err(id, -32601, format!("Unknown ACP method: {other}")),
    };
    Some(resp)
}

pub async fn run_acp_stdio(
    agent_id: &str,
    cfg: GatewayConfig,
    store: &dyn StoreBackend,
) -> secpie_types::Result<()> {
    let stdin = BufReader::new(io::stdin());
    let mut lines = stdin.lines();
    let mut stdout = io::stdout();

    while let Some(line) = lines.next_line().await? {
        if line.trim().is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some(reply) = handle_acp_request(&msg, agent_id, &cfg, store).await {
            let mut out = serde_json::to_string(&reply)?;
            out.push('\n');
            stdout.write_all(out.as_bytes()).await?;
            stdout.flush().await?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use secpie_store::SqliteStore;

    #[tokio::test]
    async fn mcp_and_acp_handshakes_succeed() {
        let store = SqliteStore::open_in_memory().unwrap();
        let cfg = GatewayConfig::default();

        let mcp_init = handle_mcp_request(
            &json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}),
            &cfg,
            &store,
        )
        .await
        .unwrap();
        assert_eq!(mcp_init["result"]["serverInfo"]["name"], "secpie-local");

        let tools = handle_mcp_request(
            &json!({"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}),
            &cfg,
            &store,
        )
        .await
        .unwrap();
        assert!(tools["result"]["tools"].as_array().unwrap().len() >= 7);

        let acp_init = handle_acp_request(
            &json!({"jsonrpc":"2.0","id":3,"method":"initialize","params":{}}),
            "backend-expert",
            &cfg,
            &store,
        )
        .await
        .unwrap();
        assert_eq!(acp_init["result"]["agentInfo"]["name"], "secpie-backend-expert");
    }
}
