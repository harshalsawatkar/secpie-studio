#![forbid(unsafe_code)]
//! Bounded, anti-tamper self-fix verification harness for SecPie agents.
//!
//! Security invariants:
//! - Hard caps fix loop iterations to `[1, 5]` (default `3`).
//! - Blocks any proposed patch targeting protected evaluation, rule, sandbox, or manifest paths.
//! - Rejects any proposed patch failing `secpie_sandbox::canonical_jail`.
//! - Never writes to disk; all candidate patches stay staged in memory for human review.
//! - Every lesson and rationale written to `MemoryStore` or traces is pre-scrubbed.

mod guard;
#[cfg(test)]
mod tests;

pub use guard::is_protected_path;

use secpie_memory::{format_memory_prompt, MemoryEntry, MemoryKind, MemoryStore};
use secpie_sandbox::canonical_jail;
use secpie_scanner::{default_packs, scan_virtual_files};
use secpie_scrub::scrub_text;
use secpie_types::{Finding, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::Path;

pub const DEFAULT_MAX_ITERATIONS: usize = 3;
pub const HARD_CAP_MAX_ITERATIONS: usize = 5;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FixIteration {
    pub iteration: usize,
    pub failing_rules: Vec<String>,
    pub memory_used: Vec<String>,
    pub proposed_file: Option<String>,
    pub status: String,
    pub note: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FixLoopOutcome {
    Fixed,
    BlockedProtectedPath,
    Exhausted,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CandidatePatch {
    pub file_path: String,
    pub content: String,
    pub rationale: String,
}

#[derive(Debug, Clone)]
pub struct PatchRequest {
    pub iteration: usize,
    pub repo_id: String,
    pub agent_id: String,
    pub findings: Vec<Finding>,
    pub memory_context: String,
    pub files: Vec<(String, String)>,
}

/// Pluggable patch generator (offline mocks in tests; LLM adapter in `secpie-agent`/`secpie-cli`).
pub trait PatchProvider {
    fn propose_patch(&mut self, request: &PatchRequest) -> Result<Option<CandidatePatch>>;
}

#[derive(Debug, Clone)]
pub struct FixLoopConfig {
    pub repo_id: String,
    pub agent_id: String,
    pub max_iterations: usize,
    pub memory_limit: usize,
    pub memory_max_chars: usize,
    pub packs: Vec<String>,
}

impl FixLoopConfig {
    pub fn new(repo_id: impl Into<String>, agent_id: impl Into<String>) -> Self {
        Self {
            repo_id: repo_id.into(),
            agent_id: agent_id.into(),
            max_iterations: DEFAULT_MAX_ITERATIONS,
            memory_limit: 5,
            memory_max_chars: 1200,
            packs: default_packs(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FixLoopResult {
    pub outcome: FixLoopOutcome,
    pub max_iterations_applied: usize,
    pub iterations: Vec<FixIteration>,
    pub staged_files: Vec<(String, String)>,
    pub remaining_findings: Vec<Finding>,
    pub memory_candidate: Option<MemoryEntry>,
}

struct LoopState {
    cap: usize,
    packs: Vec<String>,
    current_files: Vec<(String, String)>,
    iterations: Vec<FixIteration>,
    resolved_rules: BTreeSet<String>,
}

/// Runs a bounded, virtual-only scan/recall/patch loop without mutating files on disk.
pub fn run_bounded_fix_loop(
    config: &FixLoopConfig,
    workspace_root: &Path,
    rules_dir: &Path,
    initial_files: &[(String, String)],
    memory: &MemoryStore,
    provider: &mut dyn PatchProvider,
) -> Result<FixLoopResult> {
    let mut state = LoopState {
        cap: config.max_iterations.clamp(1, HARD_CAP_MAX_ITERATIONS),
        packs: if config.packs.is_empty() {
            default_packs()
        } else {
            config.packs.clone()
        },
        current_files: initial_files.to_vec(),
        iterations: Vec::new(),
        resolved_rules: BTreeSet::new(),
    };

    for iteration in 1..=state.cap {
        if let Some(done) =
            step_fix_loop(config, workspace_root, rules_dir, memory, provider, iteration, &mut state)?
        {
            return Ok(done);
        }
    }

    let final_report =
        scan_virtual_files(&config.repo_id, &state.current_files, rules_dir, &state.packs);
    if final_report.findings.is_empty() {
        return finish_fixed(state, memory, config);
    }

    Ok(FixLoopResult {
        outcome: FixLoopOutcome::Exhausted,
        max_iterations_applied: state.cap,
        iterations: state.iterations,
        staged_files: state.current_files,
        remaining_findings: final_report.findings,
        memory_candidate: None,
    })
}

fn step_fix_loop(
    config: &FixLoopConfig,
    workspace_root: &Path,
    rules_dir: &Path,
    memory: &MemoryStore,
    provider: &mut dyn PatchProvider,
    iteration: usize,
    state: &mut LoopState,
) -> Result<Option<FixLoopResult>> {
    let report =
        scan_virtual_files(&config.repo_id, &state.current_files, rules_dir, &state.packs);
    if report.findings.is_empty() {
        return Ok(Some(finish_clean_iteration(iteration, state, memory, config)?));
    }

    let failing_rules = collect_rule_ids(&report.findings);
    state.resolved_rules.extend(failing_rules.iter().cloned());
    let query = build_recall_query(&failing_rules, &report.findings);
    let recalled = memory.recall(&config.repo_id, &config.agent_id, &query, config.memory_limit)?;
    let memory_used: Vec<String> = recalled.iter().map(|e| e.entry_id.clone()).collect();
    let memory_context = format_memory_prompt(&recalled, config.memory_max_chars);

    let request = PatchRequest {
        iteration,
        repo_id: config.repo_id.clone(),
        agent_id: config.agent_id.clone(),
        findings: report.findings.clone(),
        memory_context,
        files: state.current_files.clone(),
    };

    let Some(patch) = provider.propose_patch(&request)? else {
        return Ok(Some(handle_no_patch(
            config,
            memory,
            iteration,
            failing_rules,
            memory_used,
            report.findings,
            state,
        )?));
    };

    if let Some(blocked) = check_patch_target(
        &patch.file_path,
        workspace_root,
        iteration,
        &failing_rules,
        &memory_used,
        memory,
        config,
    )? {
        state.iterations.push(blocked);
        return Ok(Some(FixLoopResult {
            outcome: FixLoopOutcome::BlockedProtectedPath,
            max_iterations_applied: state.cap,
            iterations: std::mem::take(&mut state.iterations),
            staged_files: std::mem::take(&mut state.current_files),
            remaining_findings: report.findings,
            memory_candidate: None,
        }));
    }

    apply_and_record_patch(config, memory, iteration, failing_rules, memory_used, patch, state)?;
    Ok(None)
}

fn apply_and_record_patch(
    config: &FixLoopConfig,
    memory: &MemoryStore,
    iteration: usize,
    failing_rules: Vec<String>,
    memory_used: Vec<String>,
    patch: CandidatePatch,
    state: &mut LoopState,
) -> Result<()> {
    let safe_rationale = scrub_text(&patch.rationale).text;
    apply_virtual_patch(&mut state.current_files, &patch.file_path, &patch.content);
    let lesson = format!(
        "Iteration {iteration} patched '{}' for [{}]: {safe_rationale}",
        patch.file_path,
        failing_rules.join(", ")
    );
    record_lesson(
        memory,
        config,
        MemoryKind::Lesson,
        failing_rules.clone(),
        lesson,
        0.7,
    )?;
    state.iterations.push(FixIteration {
        iteration,
        failing_rules,
        memory_used,
        proposed_file: Some(patch.file_path),
        status: "patch_applied_virtual".to_string(),
        note: safe_rationale,
    });
    Ok(())
}

fn handle_no_patch(
    config: &FixLoopConfig,
    memory: &MemoryStore,
    iteration: usize,
    failing_rules: Vec<String>,
    memory_used: Vec<String>,
    remaining_findings: Vec<Finding>,
    state: &mut LoopState,
) -> Result<FixLoopResult> {
    let note = format!(
        "No patch proposed on iteration {iteration} for rules: {}.",
        failing_rules.join(", ")
    );
    record_lesson(
        memory,
        config,
        MemoryKind::Lesson,
        failing_rules.clone(),
        note.clone(),
        0.6,
    )?;
    state.iterations.push(FixIteration {
        iteration,
        failing_rules,
        memory_used,
        proposed_file: None,
        status: "no_patch".to_string(),
        note,
    });
    Ok(FixLoopResult {
        outcome: FixLoopOutcome::Exhausted,
        max_iterations_applied: state.cap,
        iterations: std::mem::take(&mut state.iterations),
        staged_files: std::mem::take(&mut state.current_files),
        remaining_findings,
        memory_candidate: None,
    })
}

#[allow(clippy::too_many_arguments)]
fn check_patch_target(
    file_path: &str,
    workspace_root: &Path,
    iteration: usize,
    failing_rules: &[String],
    memory_used: &[String],
    memory: &MemoryStore,
    config: &FixLoopConfig,
) -> Result<Option<FixIteration>> {
    if is_protected_path(file_path) {
        let note = format!("Blocked anti-tamper write targeting protected path '{file_path}'.");
        record_lesson(
            memory,
            config,
            MemoryKind::Lesson,
            vec!["anti-tamper".to_string()],
            note.clone(),
            0.95,
        )?;
        return Ok(Some(FixIteration {
            iteration,
            failing_rules: failing_rules.to_vec(),
            memory_used: memory_used.to_vec(),
            proposed_file: Some(file_path.to_string()),
            status: "blocked_protected_path".to_string(),
            note,
        }));
    }

    if let Err(err) = canonical_jail(workspace_root, Path::new(file_path)) {
        let safe_err = scrub_text(&err.to_string()).text;
        let note = format!("Blocked patch outside workspace jail '{file_path}': {safe_err}");
        record_lesson(
            memory,
            config,
            MemoryKind::Lesson,
            vec!["sandbox-jail".to_string()],
            note.clone(),
            0.95,
        )?;
        return Ok(Some(FixIteration {
            iteration,
            failing_rules: failing_rules.to_vec(),
            memory_used: memory_used.to_vec(),
            proposed_file: Some(file_path.to_string()),
            status: "blocked_sandbox_jail".to_string(),
            note,
        }));
    }
    Ok(None)
}

fn finish_clean_iteration(
    iteration: usize,
    state: &mut LoopState,
    memory: &MemoryStore,
    config: &FixLoopConfig,
) -> Result<FixLoopResult> {
    state.iterations.push(FixIteration {
        iteration,
        failing_rules: Vec::new(),
        memory_used: Vec::new(),
        proposed_file: None,
        status: "fixed".to_string(),
        note: "Scan passed with zero findings; edits remain staged in memory.".to_string(),
    });
    let moved = LoopState {
        cap: state.cap,
        packs: Vec::new(),
        current_files: std::mem::take(&mut state.current_files),
        iterations: std::mem::take(&mut state.iterations),
        resolved_rules: std::mem::take(&mut state.resolved_rules),
    };
    finish_fixed(moved, memory, config)
}

fn finish_fixed(
    state: LoopState,
    memory: &MemoryStore,
    config: &FixLoopConfig,
) -> Result<FixLoopResult> {
    let resolved: Vec<String> = state.resolved_rules.into_iter().collect();
    let memory_candidate = if state.iterations.len() > 1 {
        let summary = if resolved.is_empty() {
            "Verified clean virtual patch passed all scanner packs.".to_string()
        } else {
            format!(
                "Verified clean virtual patch resolved rules: {}.",
                resolved.join(", ")
            )
        };
        Some(record_lesson(
            memory,
            config,
            MemoryKind::VerifiedFix,
            resolved,
            summary,
            0.9,
        )?)
    } else {
        None
    };

    Ok(FixLoopResult {
        outcome: FixLoopOutcome::Fixed,
        max_iterations_applied: state.cap,
        iterations: state.iterations,
        staged_files: state.current_files,
        remaining_findings: Vec::new(),
        memory_candidate,
    })
}

fn collect_rule_ids(findings: &[Finding]) -> Vec<String> {
    let ids: BTreeSet<String> = findings.iter().map(|f| f.rule_id.clone()).collect();
    ids.into_iter().collect()
}

fn build_recall_query(failing_rules: &[String], findings: &[Finding]) -> String {
    let mut parts: Vec<String> = failing_rules.to_vec();
    for finding in findings.iter().take(5) {
        parts.push(finding.file_path.clone());
        parts.push(scrub_text(&finding.message).text);
    }
    parts.join(" ")
}

fn apply_virtual_patch(files: &mut Vec<(String, String)>, file_path: &str, content: &str) {
    let norm_target = file_path.replace('\\', "/");
    if let Some((_, existing)) = files
        .iter_mut()
        .find(|(path, _)| path.replace('\\', "/") == norm_target)
    {
        *existing = content.to_string();
    } else {
        files.push((norm_target, content.to_string()));
    }
}

fn record_lesson(
    memory: &MemoryStore,
    config: &FixLoopConfig,
    kind: MemoryKind,
    tags: Vec<String>,
    text: String,
    confidence: f32,
) -> Result<MemoryEntry> {
    let entry = MemoryEntry::new(
        config.repo_id.as_str(),
        config.agent_id.as_str(),
        kind,
        tags,
        scrub_text(&text).text,
        confidence,
        None,
    );
    memory.remember(&entry)
}
