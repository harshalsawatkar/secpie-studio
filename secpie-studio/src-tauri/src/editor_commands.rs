use crate::fs_utils::{atomic_write_text, sha256_bytes};
use crate::helpers::{
    core_dir, find_repo_root, load_active_env_map, resolve_configured_path, strip_windows_verbatim,
    to_forward_slashes, validate_clean_path_str,
};
use crate::models::TimedScanReport;
use crate::studio_state::{load_studio_prefs_sync, save_studio_prefs_sync};
use crate::window_manager::{resolve_bound_workspace, set_window_workspace, StudioWindowRegistry};
use secpie_sandbox::canonical_jail;
use secpie_scanner::{default_packs, scan_virtual_files};
use secpie_types::ScanReport;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use walkdir::WalkDir;

const MAX_FILE_BYTES: usize = 2 * 1024 * 1024;
const DEFAULT_MAX_DEPTH: usize = 8;
const HARD_MAX_DEPTH: usize = 10;
const HARD_MAX_ENTRIES: usize = 5000;
const SKIP_TREE_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".venv",
    "dist",
    "build",
    "models",
    "data",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTreeEntry {
    pub rel_path: String,
    pub name: String,
    pub is_dir: bool,
    pub depth: usize,
    pub size_bytes: u64,
    pub language: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTree {
    pub root: String,
    pub repo_id: String,
    pub entries: Vec<WorkspaceTreeEntry>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileContent {
    pub rel_path: String,
    pub content: String,
    pub sha256: String,
    pub language: String,
    pub size_bytes: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteFileResult {
    pub sha256: String,
    pub bytes_written: usize,
    pub scan_report: ScanReport,
    pub scan_duration_ms: u64,
}

pub fn infer_language(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "rs" => "rust",
        "ts" | "tsx" => "typescript",
        "js" | "jsx" | "mjs" | "cjs" => "javascript",
        "py" => "python",
        "json" => "json",
        "md" | "markdown" => "markdown",
        "yml" | "yaml" => "yaml",
        "css" => "css",
        "html" | "htm" => "html",
        "toml" => "toml",
        _ => "plaintext",
    }
}

fn is_sensitive_or_blocked(rel_posix: &str, allow_write: bool) -> bool {
    let lower = rel_posix.to_ascii_lowercase();
    let file_name = lower.rsplit('/').next().unwrap_or(&lower);
    if lower.ends_with(".dpapi") || file_name == "llama.api_key" {
        return true;
    }
    if file_name == ".env.local" && (lower.contains("secpie-core") || lower == ".env.local") {
        return true;
    }
    if allow_write && (lower == ".git" || lower.starts_with(".git/") || lower.contains("/.git/")) {
        return true;
    }
    false
}

fn default_fallback_workspace() -> PathBuf {
    let repo_root = find_repo_root();
    let core = core_dir(&repo_root);
    let (_env_path, env_map) = load_active_env_map(&repo_root);
    resolve_configured_path(&core, &env_map, "SECPIE_WORKSPACE_ROOT", repo_root)
}

fn jail_workspace_file(root_path: &Path, rel_path: &str, allow_write: bool) -> Result<(PathBuf, String), String> {
    let clean_rel = validate_clean_path_str(rel_path)?;
    let jailed = canonical_jail(root_path, Path::new(&clean_rel))
        .map_err(|e| format!("Path rejected by workspace jail: {e}"))?;
    let canon_root = fs::canonicalize(root_path).map_err(|e| e.to_string())?;
    let rel_actual = jailed
        .strip_prefix(&canon_root)
        .map(to_forward_slashes)
        .map_err(|_| "Resolved path escaped workspace root.".to_string())?;
    if is_sensitive_or_blocked(&rel_actual, allow_write) {
        return Err(format!("Access to protected file '{rel_actual}' is blocked."));
    }
    Ok((jailed, rel_actual))
}

fn read_text_file_bounded(path: &Path) -> Result<(String, usize), String> {
    let meta = fs::metadata(path)
        .map_err(|e| format!("Failed reading file metadata '{}': {e}", path.display()))?;
    if !meta.is_file() {
        return Err(format!("Path is not a file: {}", path.display()));
    }
    if meta.len() > MAX_FILE_BYTES as u64 {
        return Err(format!("File exceeds 2 MiB editor cap ({} bytes).", meta.len()));
    }
    let bytes = fs::read(path).map_err(|e| format!("Failed reading file: {e}"))?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err("File exceeds 2 MiB editor cap.".to_string());
    }
    if bytes.contains(&0) {
        return Err("Binary file (contains NUL bytes) cannot be opened in text editor.".to_string());
    }
    let len = bytes.len();
    let content = String::from_utf8(bytes)
        .map_err(|_| "File is not valid UTF-8 text.".to_string())?;
    Ok((content, len))
}

#[tauri::command]
pub async fn pick_workspace_folder(
    app: AppHandle,
    window: WebviewWindow,
    registry: State<'_, StudioWindowRegistry>,
) -> Result<Option<String>, String> {
    let app_clone = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app_clone
            .dialog()
            .file()
            .set_title("Open Workspace Folder")
            .blocking_pick_folder()
    })
    .await
    .map_err(|e| format!("Folder picker task failed: {e}"))?;

    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("Selected path unavailable: {e}"))?;
    let session = set_window_workspace(window, registry, strip_windows_verbatim(&path))?;
    let mut prefs = load_studio_prefs_sync();
    prefs.last_workspace_root = Some(session.workspace_root.clone());
    let _ = save_studio_prefs_sync(prefs);
    Ok(Some(session.workspace_root))
}

fn build_tree_sync(root_str: String, repo_id: String, depth_cap: usize, entry_cap: usize) -> WorkspaceTree {
    let root_path = PathBuf::from(&root_str);
    let mut entries = Vec::new();
    let mut truncated = false;
    let walker = WalkDir::new(&root_path)
        .follow_links(false)
        .max_depth(depth_cap)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            !(e.file_type().is_dir() && SKIP_TREE_DIRS.iter().any(|skip| *skip == name))
        });

    for item in walker.flatten() {
        if item.depth() == 0 {
            continue;
        }
        if entries.len() >= entry_cap {
            truncated = true;
            break;
        }
        let Ok(rel) = item.path().strip_prefix(&root_path) else { continue };
        let rel_posix = to_forward_slashes(rel);
        if is_sensitive_or_blocked(&rel_posix, false) {
            continue;
        }
        let is_dir = item.file_type().is_dir();
        let size_bytes = if is_dir { 0 } else { item.metadata().map(|m| m.len()).unwrap_or(0) };
        entries.push(WorkspaceTreeEntry {
            name: item.file_name().to_string_lossy().into_owned(),
            rel_path: rel_posix,
            is_dir,
            depth: item.depth(),
            size_bytes,
            language: if is_dir { "folder".to_string() } else { infer_language(item.path()).to_string() },
        });
    }
    entries.sort_by(|a, b| (!a.is_dir).cmp(&!b.is_dir).then(a.rel_path.cmp(&b.rel_path)));
    WorkspaceTree { root: root_str, repo_id, entries, truncated }
}

#[tauri::command]
pub async fn list_workspace_tree(
    window: WebviewWindow,
    registry: State<'_, StudioWindowRegistry>,
    workspace_root: Option<String>,
    max_depth: Option<usize>,
    max_entries: Option<usize>,
) -> Result<WorkspaceTree, String> {
    let session = resolve_bound_workspace(
        window.label(),
        &registry,
        workspace_root.as_deref(),
        &default_fallback_workspace(),
    )?;
    let depth_cap = max_depth.unwrap_or(DEFAULT_MAX_DEPTH).clamp(1, HARD_MAX_DEPTH);
    let entry_cap = max_entries.unwrap_or(HARD_MAX_ENTRIES).clamp(1, HARD_MAX_ENTRIES);
    tauri::async_runtime::spawn_blocking(move || {
        build_tree_sync(session.workspace_root, session.repo_id, depth_cap, entry_cap)
    })
    .await
    .map_err(|e| format!("Workspace tree task failed: {e}"))
}

#[tauri::command]
pub fn read_workspace_file(
    window: WebviewWindow,
    registry: State<'_, StudioWindowRegistry>,
    workspace_root: Option<String>,
    rel_path: String,
) -> Result<WorkspaceFileContent, String> {
    let session = resolve_bound_workspace(
        window.label(),
        &registry,
        workspace_root.as_deref(),
        &default_fallback_workspace(),
    )?;
    let (jailed, rel_actual) = jail_workspace_file(Path::new(&session.workspace_root), &rel_path, false)?;
    let (content, size_bytes) = read_text_file_bounded(&jailed)?;
    Ok(WorkspaceFileContent {
        rel_path: rel_actual,
        sha256: sha256_bytes(content.as_bytes()),
        language: infer_language(&jailed).to_string(),
        size_bytes,
        content,
    })
}

fn scan_virtual_timed(repo_id: &str, rel_actual: String, content: String) -> (ScanReport, u64) {
    let repo_root = find_repo_root();
    let core = core_dir(&repo_root);
    let (_env_path, env_map) = load_active_env_map(&repo_root);
    let rules_dir = resolve_configured_path(&core, &env_map, "SECPIE_RULES_DIR", core.join("rules"));
    let start = Instant::now();
    let report = scan_virtual_files(repo_id, &[(rel_actual, content)], &rules_dir, &default_packs());
    (report, start.elapsed().as_millis() as u64)
}

#[tauri::command]
pub fn write_workspace_file(
    window: WebviewWindow,
    registry: State<'_, StudioWindowRegistry>,
    workspace_root: Option<String>,
    rel_path: String,
    content: String,
    expected_sha256: Option<String>,
) -> Result<WriteFileResult, String> {
    if content.len() > MAX_FILE_BYTES {
        return Err("Content exceeds 2 MiB editor cap.".to_string());
    }
    let session = resolve_bound_workspace(
        window.label(),
        &registry,
        workspace_root.as_deref(),
        &default_fallback_workspace(),
    )?;
    let (jailed, rel_actual) = jail_workspace_file(Path::new(&session.workspace_root), &rel_path, true)?;
    if let Some(expected) = expected_sha256.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if jailed.is_file() {
            let (existing, _) = read_text_file_bounded(&jailed)?;
            if sha256_bytes(existing.as_bytes()) != expected {
                return Err("File modified on disk since last read (SHA-256 mismatch).".to_string());
            }
        }
    }
    atomic_write_text(&jailed, &content)?;
    let sha256 = sha256_bytes(content.as_bytes());
    let bytes_written = content.len();
    let (scan_report, scan_duration_ms) = scan_virtual_timed(&session.repo_id, rel_actual, content);
    Ok(WriteFileResult {
        sha256,
        bytes_written,
        scan_report,
        scan_duration_ms,
    })
}

#[tauri::command]
pub fn scan_single_file(
    window: WebviewWindow,
    registry: State<'_, StudioWindowRegistry>,
    workspace_root: Option<String>,
    rel_path: String,
    content_override: Option<String>,
) -> Result<TimedScanReport, String> {
    let session = resolve_bound_workspace(
        window.label(),
        &registry,
        workspace_root.as_deref(),
        &default_fallback_workspace(),
    )?;
    let (jailed, rel_actual) = jail_workspace_file(Path::new(&session.workspace_root), &rel_path, false)?;
    let text = match content_override {
        Some(raw) => {
            if raw.len() > MAX_FILE_BYTES {
                return Err("Buffer exceeds 2 MiB scan cap.".to_string());
            }
            raw
        }
        None => read_text_file_bounded(&jailed)?.0,
    };
    let (report, duration_ms) = scan_virtual_timed(&session.repo_id, rel_actual, text);
    Ok(TimedScanReport { report, duration_ms })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal_unc_ads_and_sensitive_files() -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let root = dir.path();
        assert!(canonical_jail(root, Path::new("../outside.rs")).is_err());
        assert!(validate_clean_path_str(r"\\evil\share\file.rs").is_err());
        assert!(validate_clean_path_str(r"\\?\UNC\evil\share\file.rs").is_err());
        assert!(validate_clean_path_str("src/main.rs:ads").is_err());
        assert!(is_sensitive_or_blocked("secpie_local.key.dpapi", false));
        assert!(is_sensitive_or_blocked("data/llama.api_key", false));
        assert!(is_sensitive_or_blocked(".env.local", false));
        assert!(is_sensitive_or_blocked(".git/HEAD", true));
        Ok(())
    }

    #[test]
    fn detects_synthetic_sqli_unicode_and_unwrap_offline() {
        let sample_ts = "const q = \"SELECT * FROM users WHERE id = '\" + uid;\nconst x: any = 1;\n";
        let sample_rs = "pub fn f() -> u16 { // \u{202E}hidden\u{200B}\n \"80\".parse::<u16>().unwrap() }\n";
        let rules_dir = find_repo_root().join("secpie-core").join("rules");
        let report = scan_virtual_files(
            "demo",
            &[
                ("src/auth_handler.ts".to_string(), sample_ts.to_string()),
                ("src/unicode_check.rs".to_string(), sample_rs.to_string()),
            ],
            &rules_dir,
            &default_packs(),
        );
        assert!(report.findings.iter().any(|f| f.rule_id == "SECPIE-SUP-001"));
        assert!(report.findings.iter().any(|f| f.rule_id.starts_with("SECPIE-BP-")));
    }
}
