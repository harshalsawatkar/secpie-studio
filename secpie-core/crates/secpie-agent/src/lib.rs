#![forbid(unsafe_code)]
//! Declarative YAML specialized role agent runtime (~350 LOC).
//!
//! Security invariants:
//! - Hard deny-by-default tool allowlist + explicit `blocked_tools` check
//! - Canonical workspace path jail via `secpie-sandbox`
//! - Pre-flight PHI/secret scrubbing on every user prompt AND tool output before LLM calls
//! - Human-in-the-loop write gating: `write_file` produces proposed edits + `post_edit_hooks`
//!   scan findings without modifying disk until `apply_approved_edit` is explicitly invoked.

use secpie_llm::LlmClient;
use secpie_sandbox::canonical_jail;
use secpie_scanner::{check_package_name, default_packs, scan_virtual_files};
use secpie_scrub::{hash_prompt, scrub_messages, scrub_text};
use secpie_store::StoreBackend;
use secpie_types::{
    ActorContext, AgentSpec, AuditEvent, ChatMessage, Finding, ModelProfile, ProvenanceTag, Result,
    SecPieError,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;

pub fn load_agent_specs(agents_dir: &Path) -> BTreeMap<String, AgentSpec> {
    let mut map = BTreeMap::new();
    let Ok(entries) = std::fs::read_dir(agents_dir) else {
        return map;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("yaml") {
            continue;
        }
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(spec) = serde_yaml::from_str::<AgentSpec>(&raw) {
                map.insert(spec.id.clone(), spec);
            }
        }
    }
    map
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProposedEdit {
    pub file_path: String,
    pub content: String,
    pub hook_findings: Vec<Finding>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolTrace {
    pub step: usize,
    pub tool: String,
    pub allowed: bool,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentRunResult {
    pub agent_id: String,
    pub model_profile: String,
    pub response: String,
    pub redactions: BTreeMap<String, usize>,
    pub audit_event_id: String,
    pub trace: Vec<ToolTrace>,
    pub proposed_edits: Vec<ProposedEdit>,
    pub hook_findings: Vec<Finding>,
}

#[derive(Debug, Deserialize)]
struct ActionEnvelope {
    #[serde(default)]
    tool: Option<String>,
    #[serde(default)]
    args: Value,
    #[serde(default)]
    r#final: Option<String>,
}

pub fn is_tool_allowed(spec: &AgentSpec, tool_name: &str) -> bool {
    if spec.blocked_tools.iter().any(|b| b == tool_name) {
        return false;
    }
    spec.mcp_tools_allowlist.iter().any(|a| a == tool_name)
}

fn build_system_prompt(spec: &AgentSpec) -> String {
    let mut lines = vec![
        format!("You are {} (`{}`).", spec.display_name, spec.id),
        "Directives:".to_string(),
    ];
    for d in &spec.system_directives {
        lines.push(format!("- {d}"));
    }
    lines.push(format!(
        "Allowed tools: {}",
        spec.mcp_tools_allowlist.join(", ")
    ));
    lines.push(format!(
        "Blocked tools (forbidden): {}",
        spec.blocked_tools.join(", ")
    ));
    lines.push(
        "Respond with JSON either to call a tool: {\"tool\":\"<name>\",\"args\":{...}} \
         or with your final answer: {\"final\":\"<answer>\"}. \
         Never emit raw secrets, PANs, SSNs, or MRNs."
            .to_string(),
    );
    lines.join("\n")
}

#[allow(clippy::too_many_arguments)]
pub async fn execute_tool(
    spec: &AgentSpec,
    tool_name: &str,
    args: &Value,
    workspace_root: &Path,
    rules_dir: &Path,
    repo_id: &str,
    store: &dyn StoreBackend,
    proposed_edits: &mut Vec<ProposedEdit>,
) -> std::result::Result<String, String> {
    if !is_tool_allowed(spec, tool_name) {
        return Err(format!(
            "Tool '{tool_name}' is blocked or absent from allowlist for agent '{}'.",
            spec.id
        ));
    }

    match tool_name {
        "read_file" => {
            let rel = args
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| "Missing 'path'".to_string())?;
            let safe = canonical_jail(workspace_root, Path::new(rel))
                .map_err(|e| e.to_string())?;
            let raw = std::fs::read_to_string(&safe).map_err(|e| e.to_string())?;
            // Scrub file contents before returning to the LLM!
            Ok(scrub_text(&raw.chars().take(8000).collect::<String>()).text)
        }
        "write_file" | "write_adr_draft" => {
            let rel = args
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| "Missing 'path'".to_string())?;
            let content = args
                .get("content")
                .and_then(Value::as_str)
                .ok_or_else(|| "Missing 'content'".to_string())?;
            let _safe = canonical_jail(workspace_root, Path::new(rel))
                .map_err(|e| e.to_string())?;

            let packs: Vec<String> = if spec.post_edit_hooks.is_empty() {
                default_packs()
            } else {
                spec.post_edit_hooks.iter().map(|h| h.pack.clone()).collect()
            };
            let report = scan_virtual_files(
                repo_id,
                &[(rel.to_string(), content.to_string())],
                rules_dir,
                &packs,
            );
            let finding_count = report.findings.len();
            proposed_edits.push(ProposedEdit {
                file_path: rel.to_string(),
                content: content.to_string(),
                hook_findings: report.findings,
            });
            Ok(format!(
                "Proposed edit staged for '{rel}' (awaiting human approval). Post-edit scan findings: {finding_count}."
            ))
        }
        "code_search_pgvector" => {
            let q = args
                .get("query")
                .and_then(Value::as_str)
                .ok_or_else(|| "Missing 'query'".to_string())?;
            let hits = store
                .hybrid_search(repo_id, q, &[], &spec.retrieval_scope.layers, 5)
                .map_err(|e| e.to_string())?;
            Ok(serde_json::to_string(&hits).unwrap_or_else(|_| "[]".into()))
        }
        "check_package_exists" => {
            let ecosystem = args.get("ecosystem").and_then(Value::as_str).unwrap_or("npm");
            let pkg = args
                .get("package")
                .and_then(Value::as_str)
                .ok_or_else(|| "Missing 'package'".to_string())?;
            match check_package_name(ecosystem, pkg, rules_dir) {
                Some(f) => Ok(json!({ "ok": false, "finding": f }).to_string()),
                None => Ok(json!({ "ok": true, "package": pkg, "status": "allowlisted" }).to_string()),
            }
        }
        "analyze_dependency_graph" => {
            let report = secpie_scanner::scan_path(
                repo_id,
                workspace_root,
                rules_dir,
                &["modularization".to_string()],
            )
            .map_err(|e| e.to_string())?;
            Ok(serde_json::to_string(&report.findings).unwrap_or_else(|_| "[]".into()))
        }
        "propose_refactor_plan" => {
            let goal = args.get("goal").and_then(Value::as_str).unwrap_or("modularize");
            Ok(format!("Refactor plan noted for goal: {goal} (no files silently modified)."))
        }
        "inspect_openapi_spec" => {
            for candidate in ["openapi.yaml", "openapi.yml", "openapi.json"] {
                let p = workspace_root.join(candidate);
                if p.is_file() {
                    if let Ok(raw) = std::fs::read_to_string(&p) {
                        return Ok(scrub_text(&raw.chars().take(4000).collect::<String>()).text);
                    }
                }
            }
            Ok("No openapi.{yaml,yml,json} found in workspace root.".to_string())
        }
        "run_frontend_tests" | "run_backend_tests" | "run_a11y_lint" => {
            Err("Test execution requires explicit user approval outside the automated loop.".to_string())
        }
        other => Err(format!("Tool '{other}' has no registered handler.")),
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn run_agent(
    spec: &AgentSpec,
    actor: &ActorContext,
    repo_id: &str,
    user_messages: &[ChatMessage],
    llm: &LlmClient,
    profile: &ModelProfile,
    store: &dyn StoreBackend,
    workspace_root: &Path,
    rules_dir: &Path,
) -> Result<AgentRunResult> {
    let (mut scrubbed, mut redactions) = scrub_messages(user_messages);
    let prompt_sha = hash_prompt(&scrubbed);

    let mut conversation = vec![ChatMessage {
        role: "system".to_string(),
        content: build_system_prompt(spec),
    }];
    conversation.append(&mut scrubbed);

    let mut trace = Vec::new();
    let mut proposed_edits = Vec::new();
    let mut final_text = String::new();

    for step in 1..=spec.max_steps.max(1) {
        let resp = llm
            .chat_completions(profile, &conversation, spec.temperature, 1024)
            .await?;
        let content = resp
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();

        if let Ok(env) = serde_json::from_str::<ActionEnvelope>(content.trim()) {
            if let Some(done) = env.r#final {
                final_text = done;
                break;
            }
            if let Some(tool_name) = env.tool {
                let allowed = is_tool_allowed(spec, &tool_name);
                let result_text = match execute_tool(
                    spec,
                    &tool_name,
                    &env.args,
                    workspace_root,
                    rules_dir,
                    repo_id,
                    store,
                    &mut proposed_edits,
                )
                .await
                {
                    Ok(ok) => ok,
                    Err(err) => err,
                };
                let scrubbed_tool = scrub_text(&result_text);
                for (k, v) in scrubbed_tool.counts {
                    *redactions.entry(k).or_insert(0) += v;
                }
                trace.push(ToolTrace {
                    step,
                    tool: tool_name.clone(),
                    allowed,
                    summary: scrubbed_tool.text.chars().take(160).collect(),
                });
                conversation.push(ChatMessage {
                    role: "assistant".to_string(),
                    content,
                });
                conversation.push(ChatMessage {
                    role: "user".to_string(),
                    content: format!("TOOL_RESULT({tool_name}): {}", scrubbed_tool.text),
                });
                continue;
            }
        }

        final_text = content;
        break;
    }

    let hook_findings: Vec<Finding> = proposed_edits
        .iter()
        .flat_map(|e| e.hook_findings.clone())
        .collect();

    let sso_group = if actor.sso_groups.is_empty() {
        "unassigned".to_string()
    } else {
        actor.sso_groups.join(",")
    };
    let event = AuditEvent::new(
        actor.user_id.clone(),
        sso_group,
        profile.profile_id.clone(),
        Some(spec.id.clone()),
        Some(prompt_sha),
        redactions.clone(),
    );
    let audit_event_id = event.event_id.clone();
    store.record_audit_event(&event)?;

    Ok(AgentRunResult {
        agent_id: spec.id.clone(),
        model_profile: profile.profile_id.clone(),
        response: final_text,
        redactions,
        audit_event_id,
        trace,
        proposed_edits,
        hook_findings,
    })
}

/// Applies a user-approved edit strictly inside `workspace_root`, re-scans it,
/// and records an AI-origin provenance tag.
#[allow(clippy::too_many_arguments)]
pub fn apply_approved_edit(
    workspace_root: &Path,
    rules_dir: &Path,
    repo_id: &str,
    file_path: &str,
    content: &str,
    agent_id: &str,
    model_profile_id: &str,
    actor: &ActorContext,
    store: &dyn StoreBackend,
) -> Result<(ProvenanceTag, Vec<Finding>)> {
    let target = canonical_jail(workspace_root, Path::new(file_path))?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let report = scan_virtual_files(
        repo_id,
        &[(file_path.to_string(), content.to_string())],
        rules_dir,
        &default_packs(),
    );
    // Block applying edits containing hidden Unicode backdoors.
    if report.findings.iter().any(|f| f.rule_id == "SECPIE-SUP-001") {
        return Err(SecPieError::SecurityViolation(
            "Blocked edit write: hidden bidirectional/zero-width Unicode detected (SECPIE-SUP-001).".into(),
        ));
    }

    std::fs::write(&target, content)?;
    let line_count = content.lines().count().max(1) as u32;
    let mut tag = ProvenanceTag::new(
        repo_id.to_string(),
        file_path.to_string(),
        agent_id.to_string(),
        model_profile_id.to_string(),
        actor.user_id.clone(),
    );
    tag.line_ranges = vec![[1, line_count]];
    store.record_provenance(&tag)?;

    Ok((tag, report.findings))
}

#[cfg(test)]
mod tests {
    use super::*;
    use secpie_store::SqliteStore;
    use secpie_types::{PostEditHook, RetrievalScope, Role};

    fn demo_spec() -> AgentSpec {
        AgentSpec {
            id: "backend-expert".into(),
            version: "1.0.0".into(),
            display_name: "Backend Expert".into(),
            model_profile_tier: "reasoning".into(),
            temperature: 0.1,
            max_steps: 5,
            retrieval_scope: RetrievalScope {
                layers: vec!["api".into()],
                include_adrs: vec!["*".into()],
            },
            mcp_tools_allowlist: vec!["read_file".into(), "write_file".into()],
            blocked_tools: vec!["raw_shell_exec".into()],
            system_directives: vec!["Be safe.".into()],
            post_edit_hooks: vec![PostEditHook { pack: "supply-chain-backdoor".into() }],
        }
    }

    #[tokio::test]
    async fn blocks_forbidden_tool_and_stages_edits_without_mutating_disk() {
        let dir = tempfile::tempdir().unwrap();
        let store = SqliteStore::open_in_memory().unwrap();
        let spec = demo_spec();
        let mut staged = Vec::new();

        let denied = execute_tool(
            &spec,
            "raw_shell_exec",
            &json!({"cmd": "whoami"}),
            dir.path(),
            dir.path(),
            "demo",
            &store,
            &mut staged,
        )
        .await;
        assert!(denied.is_err());

        let ok = execute_tool(
            &spec,
            "write_file",
            &json!({"path": "api/new.rs", "content": "fn ok() {}"}),
            dir.path(),
            dir.path(),
            "demo",
            &store,
            &mut staged,
        )
        .await;
        assert!(ok.is_ok());
        assert_eq!(staged.len(), 1);
        assert!(!dir.path().join("api/new.rs").exists(), "write_file must not auto-mutate disk");

        let actor = ActorContext {
            user_id: "dev".into(),
            role: Role::Developer,
            sso_groups: vec!["eng".into()],
        };
        let (tag, _) = apply_approved_edit(
            dir.path(),
            dir.path(),
            "demo",
            "api/new.rs",
            "fn ok() {}",
            "backend-expert",
            "local-rtx3080",
            &actor,
            &store,
        )
        .unwrap();
        assert!(dir.path().join("api/new.rs").exists());
        assert_eq!(tag.agent_id, "backend-expert");

        // Hidden bidi Unicode must be blocked even on apply.
        let blocked = apply_approved_edit(
            dir.path(),
            dir.path(),
            "demo",
            "AGENTS.md",
            "bad \u{202E}file",
            "backend-expert",
            "local-rtx3080",
            &actor,
            &store,
        );
        assert!(blocked.is_err());
    }
}
