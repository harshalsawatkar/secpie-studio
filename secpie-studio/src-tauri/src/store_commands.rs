use crate::fs_utils::sandbox_limits_with_env;
use crate::helpers::{
    core_dir, find_repo_root, load_active_env_map, mutable_data_dir, resolve_configured_path,
    resolve_target_dir, scrub_opt, secpie_exe_path, strip_windows_verbatim,
};
use crate::models::{AuditAndProvenance, MemoryItem, SubcommandResult};
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};
use secpie_sandbox::run_sandboxed_command;
use secpie_scrub::scrub_text;
use secpie_store::{FieldCipher, SqliteStore, StoreBackend};
use secpie_types::Finding;
use serde_json::Value;
use std::path::PathBuf;

fn configured_db_path() -> PathBuf {
    let repo_root = find_repo_root();
    let mutable = mutable_data_dir(&repo_root);
    let (_env_path, env_map) = load_active_env_map(&repo_root);
    resolve_configured_path(
        &mutable,
        &env_map,
        "SECPIE_SQLITE_PATH",
        mutable.join("data").join("secpie_local.db"),
    )
}

#[tauri::command]
pub fn list_findings() -> Result<Vec<Finding>, String> {
    let db_path = configured_db_path();
    if !db_path.is_file() || !db_path.with_extension("key.dpapi").is_file() {
        return Ok(Vec::new());
    }
    let store = SqliteStore::open(&db_path).map_err(|e| format!("Failed opening store: {e}"))?;
    let mut findings = store
        .list_findings(None, 200)
        .map_err(|e| format!("Failed reading findings: {e}"))?;
    for f in &mut findings {
        f.excerpt = scrub_opt(f.excerpt.take());
    }
    Ok(findings)
}

fn col_string(row: &rusqlite::Row<'_>, cols: &[String], names: &[&str]) -> Option<String> {
    let idx = cols.iter().position(|c| names.iter().any(|n| c == n))?;
    match row.get_ref(idx).ok()? {
        ValueRef::Text(bytes) => Some(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Integer(n) => Some(n.to_string()),
        _ => None,
    }
}

fn col_f32(row: &rusqlite::Row<'_>, cols: &[String], name: &str) -> f32 {
    let Some(idx) = cols.iter().position(|c| c == name) else {
        return 0.0;
    };
    match row.get_ref(idx).ok() {
        Some(ValueRef::Real(v)) => v as f32,
        Some(ValueRef::Integer(n)) => n as f32,
        _ => 0.0,
    }
}

fn col_u32(row: &rusqlite::Row<'_>, cols: &[String], name: &str) -> u32 {
    let Some(idx) = cols.iter().position(|c| c == name) else {
        return 0;
    };
    match row.get_ref(idx).ok() {
        Some(ValueRef::Integer(n)) => n.max(0) as u32,
        _ => 0,
    }
}

fn map_memory_row(
    row: &rusqlite::Row<'_>,
    cols: &[String],
    cipher: Option<&FieldCipher>,
) -> MemoryItem {
    let raw_content = col_string(row, cols, &["content_enc", "content"]).unwrap_or_default();
    let encrypted_at_rest = raw_content.starts_with("enc:v1:");
    let plain = if encrypted_at_rest {
        match cipher.and_then(|c| c.decrypt(&raw_content).ok()) {
            Some(text) => text,
            None => "[encrypted entry - key unavailable]".to_string(),
        }
    } else {
        raw_content
    };
    let tags_raw = col_string(row, cols, &["tags_json", "tags"]).unwrap_or_default();
    let tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
    MemoryItem {
        entry_id: col_string(row, cols, &["entry_id", "id"]).unwrap_or_default(),
        repo_id: col_string(row, cols, &["repo_id"]).unwrap_or_else(|| "local".to_string()),
        agent_id: col_string(row, cols, &["agent_id"]).unwrap_or_default(),
        kind: col_string(row, cols, &["kind"]).unwrap_or_else(|| "Lesson".to_string()),
        tags,
        content: scrub_text(&plain).text,
        confidence: col_f32(row, cols, "confidence"),
        hits: col_u32(row, cols, "hits"),
        created_at: col_string(row, cols, &["created_at"]).unwrap_or_default(),
        expires_at: col_string(row, cols, &["expires_at"]).filter(|s| !s.is_empty()),
        encrypted_at_rest,
        scrubbed_before_write: true,
    }
}

#[tauri::command]
pub fn list_memory() -> Result<Vec<MemoryItem>, String> {
    let db_path = configured_db_path();
    if !db_path.is_file() {
        return Ok(Vec::new());
    }
    let conn = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("Failed opening SQLite read-only: {e}"))?;
    let has_table: bool = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agent_memory' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .unwrap_or(false);
    if !has_table {
        return Ok(Vec::new());
    }
    let key_path = db_path.with_extension("key.dpapi");
    let cipher = if key_path.is_file() {
        FieldCipher::load_or_create(&key_path).ok()
    } else {
        None
    };
    let mut stmt = conn
        .prepare("SELECT * FROM agent_memory LIMIT 200")
        .map_err(|e| format!("Failed preparing agent_memory query: {e}"))?;
    let col_names: Vec<String> = stmt.column_names().map(str::to_string).collect();
    let mut rows = stmt
        .query([])
        .map_err(|e| format!("Failed querying agent_memory: {e}"))?;
    let mut items = Vec::new();
    while let Some(row) = rows
        .next()
        .map_err(|e| format!("Failed reading memory row: {e}"))?
    {
        items.push(map_memory_row(row, &col_names, cipher.as_ref()));
    }
    items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(items)
}

#[tauri::command]
pub fn list_audit_and_provenance() -> Result<AuditAndProvenance, String> {
    let db_path = configured_db_path();
    if !db_path.is_file() || !db_path.with_extension("key.dpapi").is_file() {
        return Ok(AuditAndProvenance {
            audit_events: Vec::new(),
            provenance_tags: Vec::new(),
        });
    }
    let store = SqliteStore::open(&db_path).map_err(|e| format!("Failed opening store: {e}"))?;
    let audit_events = store
        .list_audit_events(200)
        .map_err(|e| format!("Failed reading audit events: {e}"))?;
    let provenance_tags = store
        .list_provenance(None)
        .map_err(|e| format!("Failed reading provenance tags: {e}"))?;
    Ok(AuditAndProvenance {
        audit_events,
        provenance_tags,
    })
}

fn invoke_secpie_subcommand(
    args: Vec<String>,
    max_iterations: Option<u32>,
    missing_msg: &str,
) -> SubcommandResult {
    let repo_root = find_repo_root();
    let core = core_dir(&repo_root);
    let exe = secpie_exe_path(&core);
    if !exe.is_file() {
        return SubcommandResult {
            available: false,
            status: "secpie_exe_not_built".to_string(),
            max_iterations,
            message: missing_msg.to_string(),
            data: None,
        };
    }
    let limits = sandbox_limits_with_env(
        &[
            "SECPIE_ENV",
            "SECPIE_AIRGAP_MODE",
            "SECPIE_SQLITE_PATH",
            "SECPIE_RULES_DIR",
            "SECPIE_AGENTS_DIR",
            "SECPIE_WORKSPACE_ROOT",
        ],
        60,
    );
    match run_sandboxed_command(&exe.to_string_lossy(), &args, &core, &limits) {
        Ok(out) if out.timed_out => SubcommandResult {
            available: true,
            status: "timed_out".to_string(),
            max_iterations,
            message: "secpie.exe command timed out inside sandbox.".to_string(),
            data: None,
        },
        Ok(out) if out.exit_code == 0 => match serde_json::from_str::<Value>(&out.stdout) {
            Ok(data) => SubcommandResult {
                available: true,
                status: "ok".to_string(),
                max_iterations,
                message: "Completed cleanly.".to_string(),
                data: Some(data),
            },
            Err(_) => SubcommandResult {
                available: true,
                status: "non_json_output".to_string(),
                max_iterations,
                message: scrub_text(&out.stdout).text.chars().take(400).collect(),
                data: None,
            },
        },
        Ok(out) => {
            let detail = if out.stderr.trim().is_empty() {
                &out.stdout
            } else {
                &out.stderr
            };
            SubcommandResult {
                available: true,
                status: "unavailable".to_string(),
                max_iterations,
                message: scrub_text(detail).text.chars().take(400).collect(),
                data: None,
            }
        }
        Err(e) => SubcommandResult {
            available: true,
            status: "error".to_string(),
            max_iterations,
            message: scrub_text(&e.to_string()).text,
            data: None,
        },
    }
}

#[tauri::command]
pub async fn run_eval_scorecard() -> Result<SubcommandResult, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let repo_root = find_repo_root();
        let core = core_dir(&repo_root);
        let evals_dir = core.join("evals").join("golden");
        if !evals_dir.is_dir() {
            return SubcommandResult {
                available: false,
                status: "eval_fixtures_missing".to_string(),
                max_iterations: None,
                message: "Golden eval fixtures (evals/golden) are only included in the source repository; point SECPIE_REPO_ROOT to a SecPie clone to run live evals.".to_string(),
                data: None,
            };
        }
        invoke_secpie_subcommand(
            vec![
                "eval".to_string(),
                "--core-root".to_string(),
                strip_windows_verbatim(&core),
                "--format".to_string(),
                "json".to_string(),
            ],
            None,
            "Build secpie-core (cargo build --release --bin secpie) to run live 4-pillar evals.",
        )
    })
    .await
    .map_err(|e| format!("Eval task failed: {e}"))
}

fn validate_agent_id(raw: Option<String>) -> Result<String, String> {
    let trimmed = raw.as_deref().map(str::trim).unwrap_or("");
    if trimmed.is_empty() {
        return Ok("backend-expert".to_string());
    }
    if trimmed.len() > 64
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        return Err(format!("Invalid agent identifier: '{trimmed}'"));
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub async fn run_autofix_loop(
    target_path: String,
    max_iterations: Option<u32>,
    agent: Option<String>,
) -> Result<SubcommandResult, String> {
    let cap = max_iterations.unwrap_or(3).clamp(1, 5);
    let selected_agent = validate_agent_id(agent)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = find_repo_root();
        let (_env_path, env_map) = load_active_env_map(&repo_root);
        let validated = resolve_target_dir(&repo_root, &env_map, &target_path)?;
        Ok(invoke_secpie_subcommand(
            vec![
                "autofix".to_string(),
                "--agent".to_string(),
                selected_agent,
                "--path".to_string(),
                strip_windows_verbatim(&validated),
                "--max-iterations".to_string(),
                cap.to_string(),
                "--format".to_string(),
                "json".to_string(),
            ],
            Some(cap),
            "Build secpie-core (cargo build --release --bin secpie) to run the bounded self-fix loop.",
        ))
    })
    .await
    .map_err(|e| format!("Autofix task failed: {e}"))?
}
