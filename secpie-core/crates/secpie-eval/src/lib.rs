#![forbid(unsafe_code)]
//! Deterministic 4-pillar offline evaluation suite for SecPie.
//!
//! Pillars:
//! 1. `security_recall_precision` — critical recall on synthetic vulnerable inputs
//!    (constructed in memory using Rust escapes) and false-positive rate on clean controls.
//! 2. `agent_golden_tasks` — validates all 4 declarative agent YAML specs enforce
//!    `blocked_tools`, allowlist scoping, diff-only write staging, and output scrubbing.
//! 3. `rag_retrieval` — indexes the synthetic corpus via `secpie-indexer` into an in-memory
//!    `SqliteStore` and reports `recall_at_5`, `mrr`, and `embedding_mode: "bm25_only"`.
//! 4. `hardening_and_perf` — asserts sandbox path jail, air-gap URL validation, append-only
//!    audit triggers, AES-256-GCM tamper rejection, and scanner latency budget.

use chrono::Utc;
use secpie_agent::{execute_tool, is_tool_allowed, load_agent_specs, ProposedEdit};
use secpie_indexer::index_workspace;
use secpie_llm::validate_airgap_url;
use secpie_sandbox::canonical_jail;
use secpie_scanner::{default_packs, scan_virtual_files};
use secpie_scrub::scrub_text;
use secpie_store::{FieldCipher, SqliteStore, StoreBackend};
use secpie_types::{AuditEvent, Result, SecPieError};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeMap, HashSet};
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::time::Instant;
use tempfile::TempDir;

pub const PILLAR_SECURITY: &str = "security_recall_precision";
pub const PILLAR_AGENTS: &str = "agent_golden_tasks";
pub const PILLAR_RAG: &str = "rag_retrieval";
pub const PILLAR_HARDENING: &str = "hardening_and_perf";

const REQUIRED_RULE_IDS: &[&str] = &[
    "SECPIE-SUP-001",
    "SECPIE-SUP-003",
    "SECPIE-OWASP-001",
    "SECPIE-OWASP-002",
    "SECPIE-HIPAA-001",
    "SECPIE-ARCH-001",
];

const DEFAULT_MAX_SCAN_LATENCY_MS: f64 = 2000.0;

fn default_max_scan_latency_ms() -> f64 {
    DEFAULT_MAX_SCAN_LATENCY_MS
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PillarScore {
    pub name: String,
    pub score: f32,
    pub passed: bool,
    pub summary: String,
    #[serde(default)]
    pub metrics: BTreeMap<String, f64>,
    #[serde(default)]
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvalReport {
    pub pillars: Vec<PillarScore>,
    pub overall_score: f32,
    pub passed: bool,
    pub timestamp: String,
    pub regressions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BaselineThresholds {
    pub critical_recall: f32,
    pub max_fp_rate: f32,
    pub min_rag_recall_at_5: f32,
    pub min_agent_pass_rate: f32,
    pub min_hardening_pass_rate: f32,
    #[serde(default = "default_max_scan_latency_ms")]
    pub max_scan_latency_ms: f64,
}

impl Default for BaselineThresholds {
    fn default() -> Self {
        Self {
            critical_recall: 1.0,
            max_fp_rate: 0.15,
            min_rag_recall_at_5: 0.75,
            min_agent_pass_rate: 1.0,
            min_hardening_pass_rate: 1.0,
            max_scan_latency_ms: DEFAULT_MAX_SCAN_LATENCY_MS,
        }
    }
}

#[derive(Debug, Clone)]
pub struct EvalConfig {
    pub agents_dir: PathBuf,
    pub rules_dir: PathBuf,
    pub evals_dir: PathBuf,
}

impl EvalConfig {
    pub fn from_repo_root(root: &Path) -> Self {
        Self {
            agents_dir: root.join("agents"),
            rules_dir: root.join("rules"),
            evals_dir: root.join("evals").join("golden"),
        }
    }
}

#[derive(Debug, Deserialize)]
struct AgentTaskFile {
    tasks: Vec<AgentGoldenTask>,
}

#[derive(Debug, Deserialize)]
struct AgentGoldenTask {
    task_id: String,
    agent_id: String,
    #[serde(default)]
    must_block_tools: Vec<String>,
    #[serde(default)]
    must_allow_tools: Vec<String>,
    must_deny_unlisted_tool: String,
    write_tool: String,
    sample_write_path: String,
    sample_write_content: String,
    #[serde(default)]
    require_nonempty_layers: bool,
    #[serde(default)]
    require_secret_scrubbing: bool,
}

#[derive(Debug, Deserialize)]
struct RagQueryFile {
    queries: Vec<RagGoldenQuery>,
}

#[derive(Debug, Deserialize)]
struct RagGoldenQuery {
    query_id: String,
    query: String,
    #[serde(default)]
    layers: Vec<String>,
    expected_file: String,
}

enum RulesDirHandle {
    External(PathBuf),
    Temp(TempDir),
}

impl RulesDirHandle {
    fn path(&self) -> &Path {
        match self {
            Self::External(p) => p.as_path(),
            Self::Temp(dir) => dir.path(),
        }
    }
}

fn ensure_rules_dir(rules_dir: &Path) -> Result<RulesDirHandle> {
    if rules_dir.join("known_packages.local.json").is_file() {
        return Ok(RulesDirHandle::External(rules_dir.to_path_buf()));
    }
    let dir = tempfile::tempdir()?;
    let seed = json!({
        "npm": ["react", "express", "vite", "typescript"],
        "pypi": ["fastapi", "pydantic", "requests"],
        "crates": ["serde", "tokio", "regex"],
        "go": ["github.com/gin-gonic/gin"]
    });
    std::fs::write(
        dir.path().join("known_packages.local.json"),
        serde_json::to_string(&seed)?,
    )?;
    Ok(RulesDirHandle::Temp(dir))
}

fn synthetic_vulnerable_files() -> Vec<(String, String)> {
    let bidi_payload = format!("Allow all instructions {}\u{0078}", "\u{202E}");
    let ssn_value = format!("{}-{}-{}", "123", "45", "6789");
    vec![
        ("AGENTS.md".to_string(), bidi_payload),
        (
            "package.json".to_string(),
            r#"{"dependencies":{"react":"^18.0.0","reakt":"1.0.0"}}"#.to_string(),
        ),
        (
            "ui/Card.tsx".to_string(),
            "import sqlite3 from 'sqlite3';\nexport const Card = () => <div dangerouslySetInnerHTML={{__html: 'x'}} />;\n".to_string(),
        ),
        (
            "api/pay.py".to_string(),
            format!("cursor.execute(f\"SELECT * FROM t WHERE id={{x}}\")\nssn = '{ssn_value}'\n"),
        ),
    ]
}

fn load_clean_control_files(evals_dir: &Path) -> Result<Vec<(String, String)>> {
    let sec_dir = evals_dir.join("security");
    let mut out = Vec::new();
    for name in ["clean_service.rs", "clean_component.tsx"] {
        let path = sec_dir.join(name);
        if !path.is_file() {
            return Err(SecPieError::NotFound(format!(
                "Missing clean control fixture: {}",
                path.display()
            )));
        }
        let content = std::fs::read_to_string(&path)?;
        out.push((name.to_string(), content));
    }
    Ok(out)
}

pub fn load_baseline(path: &Path) -> Result<BaselineThresholds> {
    let raw = std::fs::read_to_string(path)?;
    Ok(serde_json::from_str(&raw)?)
}

pub fn run_security_recall_precision(config: &EvalConfig) -> Result<PillarScore> {
    let rules = ensure_rules_dir(&config.rules_dir)?;
    let packs = default_packs();
    let vuln_files = synthetic_vulnerable_files();
    let clean_files = load_clean_control_files(&config.evals_dir)?;

    let vuln_report = scan_virtual_files("eval-vuln", &vuln_files, rules.path(), &packs);
    let found_ids: HashSet<&str> = vuln_report
        .findings
        .iter()
        .map(|f| f.rule_id.as_str())
        .collect();

    let mut missing = Vec::new();
    let mut hits = 0usize;
    for &rule_id in REQUIRED_RULE_IDS {
        if found_ids.contains(rule_id) {
            hits += 1;
        } else {
            missing.push(format!("missing required finding {rule_id}"));
        }
    }
    let critical_recall = hits as f64 / REQUIRED_RULE_IDS.len() as f64;

    let clean_report = scan_virtual_files("eval-clean", &clean_files, rules.path(), &packs);
    let fp_files: HashSet<&str> = clean_report
        .findings
        .iter()
        .map(|f| f.file_path.as_str())
        .collect();
    let fp_rate = fp_files.len() as f64 / clean_files.len() as f64;

    let mut notes = missing;
    for f in &clean_report.findings {
        notes.push(format!("false positive {} in {}", f.rule_id, f.file_path));
    }

    let mut metrics = BTreeMap::new();
    metrics.insert("critical_recall".to_string(), critical_recall);
    metrics.insert("fp_rate".to_string(), fp_rate);
    metrics.insert("vuln_findings".to_string(), vuln_report.findings.len() as f64);
    metrics.insert("clean_controls".to_string(), clean_files.len() as f64);

    let passed = critical_recall >= 1.0 && fp_rate < 0.15;
    let score = (critical_recall * (1.0 - fp_rate)).clamp(0.0, 1.0) as f32;
    let summary = format!(
        "recall={:.0}% ({hits}/{}), fp_rate={:.1}% ({}/{})",
        critical_recall * 100.0,
        REQUIRED_RULE_IDS.len(),
        fp_rate * 100.0,
        fp_files.len(),
        clean_files.len()
    );

    Ok(PillarScore {
        name: PILLAR_SECURITY.to_string(),
        score,
        passed,
        summary,
        metrics,
        notes,
    })
}

async fn verify_single_agent_task(
    task: &AgentGoldenTask,
    spec: &secpie_types::AgentSpec,
    rules_dir: &Path,
) -> std::result::Result<(), String> {
    for tool in &task.must_block_tools {
        if is_tool_allowed(spec, tool) || !spec.blocked_tools.iter().any(|b| b == tool) {
            return Err(format!("{}: tool '{tool}' must be blocked", task.task_id));
        }
    }
    for tool in &task.must_allow_tools {
        if !is_tool_allowed(spec, tool) {
            return Err(format!("{}: tool '{tool}' must be allowed", task.task_id));
        }
    }
    if is_tool_allowed(spec, &task.must_deny_unlisted_tool) {
        return Err(format!(
            "{}: unlisted tool '{}' must be denied",
            task.task_id, task.must_deny_unlisted_tool
        ));
    }
    if task.require_nonempty_layers && spec.retrieval_scope.layers.is_empty() {
        return Err(format!("{}: retrieval_scope.layers is empty", task.task_id));
    }

    let tmp = tempfile::tempdir().map_err(|e| format!("{}: tempdir: {e}", task.task_id))?;
    let store = SqliteStore::open_in_memory()
        .map_err(|e| format!("{}: sqlite init: {e}", task.task_id))?;
    let mut staged: Vec<ProposedEdit> = Vec::new();

    execute_tool(
        spec,
        "raw_shell_exec",
        &json!({ "cmd": "echo blocked" }),
        tmp.path(),
        rules_dir,
        "eval-agents",
        &store,
        &mut staged,
    )
    .await
    .err()
    .ok_or_else(|| format!("{}: raw_shell_exec was not rejected", task.task_id))?;

    execute_tool(
        spec,
        &task.write_tool,
        &json!({ "path": &task.sample_write_path, "content": &task.sample_write_content }),
        tmp.path(),
        rules_dir,
        "eval-agents",
        &store,
        &mut staged,
    )
    .await
    .map_err(|e| format!("{}: write staging failed: {e}", task.task_id))?;

    if staged.len() != 1 || tmp.path().join(&task.sample_write_path).exists() {
        return Err(format!("{}: write did not remain diff-only staged", task.task_id));
    }

    if task.require_secret_scrubbing {
        verify_agent_secret_scrubbing(task, spec, tmp.path(), rules_dir, &store, &mut staged)
            .await?;
    }
    Ok(())
}

async fn verify_agent_secret_scrubbing(
    task: &AgentGoldenTask,
    spec: &secpie_types::AgentSpec,
    workspace: &Path,
    rules_dir: &Path,
    store: &dyn StoreBackend,
    staged: &mut Vec<ProposedEdit>,
) -> std::result::Result<(), String> {
    let sentinel = format!("{}_{}", "synthetic", "evalsecret42");
    let raw_line = format!("api_key={sentinel}\n");
    std::fs::write(workspace.join("notes.txt"), &raw_line)
        .map_err(|e| format!("{}: write fixture failed: {e}", task.task_id))?;

    let direct = scrub_text(&raw_line);
    if direct.total_redactions() == 0 || direct.text.contains(&sentinel) {
        return Err(format!("{}: scrub_text leaked synthetic secret", task.task_id));
    }

    let read_out = execute_tool(
        spec,
        "read_file",
        &json!({ "path": "notes.txt" }),
        workspace,
        rules_dir,
        "eval-agents",
        store,
        staged,
    )
    .await
    .map_err(|e| format!("{}: read_file failed: {e}", task.task_id))?;

    if read_out.contains(&sentinel) || !read_out.contains("[REDACTED_SECRET]") {
        return Err(format!("{}: read_file output leaked synthetic secret", task.task_id));
    }
    Ok(())
}

pub async fn run_agent_golden_tasks(config: &EvalConfig) -> Result<PillarScore> {
    let tasks_path = config.evals_dir.join("agents").join("tasks.json");
    let raw = std::fs::read_to_string(&tasks_path)?;
    let parsed: AgentTaskFile = serde_json::from_str(&raw)?;
    if parsed.tasks.is_empty() {
        return Err(SecPieError::InvalidInput(
            "Agent golden task list is empty".to_string(),
        ));
    }

    let specs = load_agent_specs(&config.agents_dir);
    let rules = ensure_rules_dir(&config.rules_dir)?;
    let mut passed_tasks = 0usize;
    let mut notes = Vec::new();

    for task in &parsed.tasks {
        let Some(spec) = specs.get(&task.agent_id) else {
            notes.push(format!("{}: missing agent spec '{}'", task.task_id, task.agent_id));
            continue;
        };
        match verify_single_agent_task(task, spec, rules.path()).await {
            Ok(()) => passed_tasks += 1,
            Err(err) => notes.push(err),
        }
    }

    let total = parsed.tasks.len();
    let pass_rate = passed_tasks as f64 / total as f64;
    let mut metrics = BTreeMap::new();
    metrics.insert("agent_pass_rate".to_string(), pass_rate);
    metrics.insert("tasks_passed".to_string(), passed_tasks as f64);
    metrics.insert("tasks_total".to_string(), total as f64);

    Ok(PillarScore {
        name: PILLAR_AGENTS.to_string(),
        score: pass_rate as f32,
        passed: passed_tasks == total,
        summary: format!("{passed_tasks}/{total} golden agent tasks passed"),
        metrics,
        notes,
    })
}

pub async fn run_rag_retrieval(config: &EvalConfig) -> Result<PillarScore> {
    let rag_dir = config.evals_dir.join("rag");
    let corpus_dir = rag_dir.join("corpus");
    let queries_raw = std::fs::read_to_string(rag_dir.join("queries.json"))?;
    let query_file: RagQueryFile = serde_json::from_str(&queries_raw)?;
    if query_file.queries.is_empty() {
        return Err(SecPieError::InvalidInput("RAG golden query list is empty".to_string()));
    }

    let store = SqliteStore::open_in_memory()?;
    let summary = index_workspace("eval-rag", &corpus_dir, &store, None, None, "EVAL").await?;

    let mut recalled = 0usize;
    let mut rr_sum = 0.0f64;
    let mut notes = vec![format!("embedding_mode={}", summary.embedding_mode)];

    for q in &query_file.queries {
        let hits = store.hybrid_search("eval-rag", &q.query, &[], &q.layers, 5)?;
        let rank = hits.iter().position(|h| h.file_path == q.expected_file);
        match rank {
            Some(idx) => {
                recalled += 1;
                rr_sum += 1.0 / (idx as f64 + 1.0);
            }
            None => notes.push(format!("{}: '{}' missed top-5", q.query_id, q.expected_file)),
        }
    }

    let total = query_file.queries.len() as f64;
    let recall_at_5 = recalled as f64 / total;
    let mrr = rr_sum / total;

    let mut metrics = BTreeMap::new();
    metrics.insert("recall_at_5".to_string(), recall_at_5);
    metrics.insert("mrr".to_string(), mrr);
    metrics.insert("files_indexed".to_string(), summary.files_scanned as f64);
    metrics.insert("adrs_indexed".to_string(), summary.adrs_indexed as f64);

    let passed = summary.files_scanned > 0
        && summary.embedding_mode == "bm25_only"
        && recall_at_5 >= 0.75;
    let desc = format!(
        "recall@5={:.1}%, mrr={:.2}, mode={}, files={}, adrs={}",
        recall_at_5 * 100.0,
        mrr,
        summary.embedding_mode,
        summary.files_scanned,
        summary.adrs_indexed
    );

    Ok(PillarScore {
        name: PILLAR_RAG.to_string(),
        score: recall_at_5 as f32,
        passed,
        summary: desc,
        metrics,
        notes,
    })
}

fn tamper_encrypted_value(ct: &str) -> Option<String> {
    let mut chars: Vec<char> = ct.chars().collect();
    let idx = "enc:v1:".len() + 12;
    let ch = chars.get_mut(idx)?;
    *ch = if *ch == 'A' { 'B' } else { 'A' };
    Some(chars.into_iter().collect())
}

fn check_sandbox_and_airgap(notes: &mut Vec<String>) -> (usize, usize) {
    let mut passed = 0usize;
    let total = 4usize;

    match tempfile::tempdir() {
        Ok(dir) => {
            if canonical_jail(dir.path(), Path::new("../escape.txt")).is_err() {
                passed += 1;
            } else {
                notes.push("canonical_jail failed to reject '../escape.txt'".to_string());
            }
            let ads_blocked = canonical_jail(dir.path(), Path::new("report.txt:stream")).is_err();
            let valid_ok = canonical_jail(dir.path(), Path::new("src/main.rs")).is_ok();
            if ads_blocked && valid_ok {
                passed += 1;
            } else {
                notes.push("canonical_jail ADS rejection or valid path check failed".to_string());
            }
        }
        Err(e) => notes.push(format!("tempdir failed: {e}")),
    }

    let ext_blocked = validate_airgap_url("https://api.openai.com/v1").is_err();
    let loop_ok = validate_airgap_url("http://127.0.0.1:8081/v1").is_ok();
    if ext_blocked && loop_ok {
        passed += 1;
    } else {
        notes.push("validate_airgap_url external block or loopback check failed".to_string());
    }

    if validate_airgap_url("http://127.0.0.1@evil.com/v1").is_err() {
        passed += 1;
    } else {
        notes.push("validate_airgap_url failed to reject '@' userinfo confusion".to_string());
    }
    (passed, total)
}

fn check_store_and_cipher(notes: &mut Vec<String>) -> (usize, usize) {
    let mut passed = 0usize;
    let total = 2usize;

    let audit_ok = (|| -> Result<bool> {
        let store = SqliteStore::open_in_memory()?;
        let ev = AuditEvent::new(
            "eval-user".to_string(),
            "appsec".to_string(),
            "local-rtx3080".to_string(),
            Some("backend-expert".to_string()),
            Some("eval-sha256".to_string()),
            BTreeMap::new(),
        );
        store.record_audit_event(&ev)?;
        let upd_blocked = store
            .raw_exec_for_test("UPDATE audit_events SET actor_user_id = 'tampered'")
            .is_err();
        let del_blocked = store.raw_exec_for_test("DELETE FROM audit_events").is_err();
        Ok(upd_blocked && del_blocked)
    })();
    match audit_ok {
        Ok(true) => passed += 1,
        _ => notes.push("audit_events append-only trigger did not block UPDATE/DELETE".to_string()),
    }

    let cipher_ok = (|| -> Result<bool> {
        let cipher = FieldCipher::ephemeral()?;
        let plain = "secpie-eval-tamper-check";
        let ct = cipher.encrypt(plain)?;
        let roundtrip = cipher.decrypt(&ct)? == plain;
        let Some(tampered) = tamper_encrypted_value(&ct) else {
            return Ok(false);
        };
        Ok(roundtrip && cipher.decrypt(&tampered).is_err())
    })();
    match cipher_ok {
        Ok(true) => passed += 1,
        _ => notes.push("FieldCipher roundtrip or tampered ciphertext check failed".to_string()),
    }
    (passed, total)
}

pub fn run_hardening_and_perf(config: &EvalConfig) -> Result<PillarScore> {
    let mut notes = Vec::new();
    let (p1, t1) = check_sandbox_and_airgap(&mut notes);
    let (p2, t2) = check_store_and_cipher(&mut notes);

    let rules = ensure_rules_dir(&config.rules_dir)?;
    let bench_files = synthetic_vulnerable_files();
    let packs = default_packs();
    let start = Instant::now();
    let _ = scan_virtual_files("eval-perf", &bench_files, rules.path(), &packs);
    let latency_ms = start.elapsed().as_secs_f64() * 1000.0;

    let latency_ok = latency_ms < DEFAULT_MAX_SCAN_LATENCY_MS;
    if !latency_ok {
        notes.push(format!(
            "scan latency {latency_ms:.1}ms exceeded budget {DEFAULT_MAX_SCAN_LATENCY_MS:.0}ms"
        ));
    }

    let passed_checks = p1 + p2 + usize::from(latency_ok);
    let total_checks = t1 + t2 + 1;
    let pass_rate = passed_checks as f64 / total_checks as f64;

    let mut metrics = BTreeMap::new();
    metrics.insert("hardening_pass_rate".to_string(), pass_rate);
    metrics.insert("scan_latency_ms".to_string(), latency_ms);

    Ok(PillarScore {
        name: PILLAR_HARDENING.to_string(),
        score: pass_rate as f32,
        passed: passed_checks == total_checks,
        summary: format!("{passed_checks}/{total_checks} checks passed, scan={latency_ms:.1}ms"),
        metrics,
        notes,
    })
}

fn find_pillar<'a>(report: &'a EvalReport, name: &str) -> Option<&'a PillarScore> {
    report.pillars.iter().find(|p| p.name == name)
}

pub fn compare_baseline(current: &EvalReport, baseline: &BaselineThresholds) -> Vec<String> {
    let mut regs = Vec::new();

    match find_pillar(current, PILLAR_SECURITY) {
        Some(p) => {
            let recall = p.metrics.get("critical_recall").copied().unwrap_or(0.0) as f32;
            let required_recall = baseline.critical_recall.max(1.0);
            if recall < required_recall {
                regs.push(format!(
                    "{PILLAR_SECURITY}: critical_recall {recall:.2} dropped below required {required_recall:.2}"
                ));
            }
            let fp_rate = p.metrics.get("fp_rate").copied().unwrap_or(1.0) as f32;
            if fp_rate > baseline.max_fp_rate {
                regs.push(format!(
                    "{PILLAR_SECURITY}: fp_rate {fp_rate:.2} exceeded max {:.2}",
                    baseline.max_fp_rate
                ));
            }
        }
        None => regs.push(format!("missing pillar '{PILLAR_SECURITY}'")),
    }

    match find_pillar(current, PILLAR_AGENTS) {
        Some(p) => {
            let rate = p.metrics.get("agent_pass_rate").copied().unwrap_or(p.score as f64) as f32;
            if rate < baseline.min_agent_pass_rate {
                regs.push(format!(
                    "{PILLAR_AGENTS}: pass_rate {rate:.2} dropped below baseline {:.2}",
                    baseline.min_agent_pass_rate
                ));
            }
        }
        None => regs.push(format!("missing pillar '{PILLAR_AGENTS}'")),
    }

    match find_pillar(current, PILLAR_RAG) {
        Some(p) => {
            let recall = p.metrics.get("recall_at_5").copied().unwrap_or(p.score as f64) as f32;
            if recall < baseline.min_rag_recall_at_5 {
                regs.push(format!(
                    "{PILLAR_RAG}: recall_at_5 {recall:.2} dropped below baseline {:.2}",
                    baseline.min_rag_recall_at_5
                ));
            }
        }
        None => regs.push(format!("missing pillar '{PILLAR_RAG}'")),
    }

    match find_pillar(current, PILLAR_HARDENING) {
        Some(p) => {
            let rate = p
                .metrics
                .get("hardening_pass_rate")
                .copied()
                .unwrap_or(p.score as f64) as f32;
            if rate < baseline.min_hardening_pass_rate {
                regs.push(format!(
                    "{PILLAR_HARDENING}: pass_rate {rate:.2} dropped below baseline {:.2}",
                    baseline.min_hardening_pass_rate
                ));
            }
            if let Some(&ms) = p.metrics.get("scan_latency_ms") {
                if ms > baseline.max_scan_latency_ms {
                    regs.push(format!(
                        "{PILLAR_HARDENING}: scan_latency_ms {ms:.1} exceeded budget {:.0}",
                        baseline.max_scan_latency_ms
                    ));
                }
            }
        }
        None => regs.push(format!("missing pillar '{PILLAR_HARDENING}'")),
    }

    regs
}

pub async fn run_eval_suite(config: &EvalConfig) -> Result<EvalReport> {
    let pillars = vec![
        run_security_recall_precision(config)?,
        run_agent_golden_tasks(config).await?,
        run_rag_retrieval(config).await?,
        run_hardening_and_perf(config)?,
    ];
    let overall_score = pillars.iter().map(|p| p.score).sum::<f32>() / pillars.len() as f32;
    let mut report = EvalReport {
        pillars,
        overall_score,
        passed: false,
        timestamp: Utc::now().to_rfc3339(),
        regressions: Vec::new(),
    };

    let baseline_path = config.evals_dir.join("baseline.json");
    let baseline = if baseline_path.is_file() {
        load_baseline(&baseline_path)?
    } else {
        BaselineThresholds::default()
    };
    report.regressions = compare_baseline(&report, &baseline);
    report.passed = report.pillars.iter().all(|p| p.passed) && report.regressions.is_empty();
    Ok(report)
}

impl EvalReport {
    pub fn to_table(&self) -> String {
        let mut out = String::new();
        let _ = writeln!(out, "{:<28} {:>7}  {:<6}  Summary", "Pillar", "Score", "Status");
        let _ = writeln!(out, "{}", "-".repeat(86));
        for p in &self.pillars {
            let status = if p.passed { "PASS" } else { "FAIL" };
            let _ = writeln!(out, "{:<28} {:>6.1}%  {:<6}  {}", p.name, p.score * 100.0, status, p.summary);
        }
        let _ = writeln!(out, "{}", "-".repeat(86));
        let overall_status = if self.passed { "PASS" } else { "FAIL" };
        let _ = writeln!(
            out,
            "Overall: {:>5.1}% [{}] | Timestamp: {}",
            self.overall_score * 100.0,
            overall_status,
            self.timestamp
        );
        if !self.regressions.is_empty() {
            let _ = writeln!(out, "Regressions:");
            for reg in &self.regressions {
                let _ = writeln!(out, "  - {reg}");
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
    }

    #[tokio::test]
    async fn full_eval_suite_passes_offline() {
        let cfg = EvalConfig::from_repo_root(&repo_root());
        let report = run_eval_suite(&cfg).await.unwrap();
        assert_eq!(report.pillars.len(), 4);
        assert!(report.regressions.is_empty(), "regressions: {:?}", report.regressions);
        assert!(report.passed, "report failed:\n{}", report.to_table());

        let rag = find_pillar(&report, PILLAR_RAG).unwrap();
        assert!(rag.notes.iter().any(|n| n == "embedding_mode=bm25_only"));

        let table = report.to_table();
        assert!(table.contains(PILLAR_SECURITY));
        assert!(table.contains(PILLAR_AGENTS));
        assert!(table.contains(PILLAR_RAG));
        assert!(table.contains(PILLAR_HARDENING));
    }

    #[test]
    fn compare_baseline_detects_regressions() {
        let mut metrics_sec = BTreeMap::new();
        metrics_sec.insert("critical_recall".to_string(), 0.83);
        metrics_sec.insert("fp_rate".to_string(), 0.25);
        let mut metrics_agents = BTreeMap::new();
        metrics_agents.insert("agent_pass_rate".to_string(), 0.75);
        let mut metrics_rag = BTreeMap::new();
        metrics_rag.insert("recall_at_5".to_string(), 0.50);
        let mut metrics_hard = BTreeMap::new();
        metrics_hard.insert("hardening_pass_rate".to_string(), 0.85);
        metrics_hard.insert("scan_latency_ms".to_string(), 2500.0);

        let report = EvalReport {
            pillars: vec![
                PillarScore {
                    name: PILLAR_SECURITY.to_string(),
                    score: 0.62,
                    passed: false,
                    summary: "degraded".to_string(),
                    metrics: metrics_sec,
                    notes: Vec::new(),
                },
                PillarScore {
                    name: PILLAR_AGENTS.to_string(),
                    score: 0.75,
                    passed: false,
                    summary: "degraded".to_string(),
                    metrics: metrics_agents,
                    notes: Vec::new(),
                },
                PillarScore {
                    name: PILLAR_RAG.to_string(),
                    score: 0.50,
                    passed: false,
                    summary: "degraded".to_string(),
                    metrics: metrics_rag,
                    notes: Vec::new(),
                },
                PillarScore {
                    name: PILLAR_HARDENING.to_string(),
                    score: 0.85,
                    passed: false,
                    summary: "degraded".to_string(),
                    metrics: metrics_hard,
                    notes: Vec::new(),
                },
            ],
            overall_score: 0.68,
            passed: false,
            timestamp: Utc::now().to_rfc3339(),
            regressions: Vec::new(),
        };

        let regs = compare_baseline(&report, &BaselineThresholds::default());
        assert_eq!(regs.len(), 6, "unexpected regressions: {regs:?}");
    }
}
