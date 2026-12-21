use crate::helpers::{strip_windows_verbatim, validate_clean_path_str};
use chrono::Utc;
use secpie_sandbox::canonical_jail;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSession {
    pub window_label: String,
    pub workspace_root: String,
    pub repo_id: String,
    pub git_root: Option<String>,
    pub current_branch: Option<String>,
    pub opened_at: String,
}

#[derive(Default)]
pub struct StudioWindowRegistry(pub RwLock<HashMap<String, WorkspaceSession>>);

impl StudioWindowRegistry {
    pub fn get(&self, label: &str) -> Option<WorkspaceSession> {
        self.0.read().ok()?.get(label).cloned()
    }

    pub fn insert(&self, session: WorkspaceSession) -> Result<(), String> {
        let mut guard = self
            .0
            .write()
            .map_err(|_| "Window registry lock poisoned".to_string())?;
        guard.insert(session.window_label.clone(), session);
        Ok(())
    }

    pub fn remove(&self, label: &str) {
        if let Ok(mut guard) = self.0.write() {
            guard.remove(label);
        }
    }

    pub fn list(&self) -> Vec<WorkspaceSession> {
        let Ok(guard) = self.0.read() else {
            return Vec::new();
        };
        let mut rows: Vec<WorkspaceSession> = guard.values().cloned().collect();
        rows.sort_by(|a, b| a.opened_at.cmp(&b.opened_at));
        rows
    }
}

pub fn deterministic_window_label(canon_path: &Path) -> String {
    let normalized = strip_windows_verbatim(canon_path)
        .replace('\\', "/")
        .to_ascii_lowercase();
    let mut hasher = Sha256::new();
    hasher.update(normalized.as_bytes());
    let hex_digest = hex::encode(hasher.finalize());
    format!("ws-{}", &hex_digest[..8])
}

fn compute_repo_id(canon_path: &Path) -> String {
    let normalized = strip_windows_verbatim(canon_path)
        .replace('\\', "/")
        .to_ascii_lowercase();
    let mut hasher = Sha256::new();
    hasher.update(normalized.as_bytes());
    let hex_digest = hex::encode(hasher.finalize());
    let dir_name = canon_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace");
    let slug: String = dir_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .take(24)
        .collect();
    format!("{}-{}", slug.trim_matches('-'), &hex_digest[..8])
}

fn detect_git_metadata(canon_path: &Path) -> (Option<String>, Option<String>) {
    for ancestor in canon_path.ancestors() {
        let dot_git = ancestor.join(".git");
        if !dot_git.exists() {
            continue;
        }
        let git_root = Some(strip_windows_verbatim(ancestor));
        let head_path = if dot_git.is_dir() {
            dot_git.join("HEAD")
        } else {
            return (git_root, None);
        };
        let Ok(raw) = fs::read_to_string(&head_path) else {
            return (git_root, None);
        };
        let trimmed = raw.trim();
        let branch = if let Some(ref_name) = trimmed.strip_prefix("ref: refs/heads/") {
            Some(ref_name.trim().to_string())
        } else if trimmed.len() >= 8 {
            Some(trimmed[..8].to_string())
        } else {
            None
        };
        return (git_root, branch);
    }
    (None, None)
}

pub fn build_workspace_session(label: &str, canon_path: &Path) -> WorkspaceSession {
    let (git_root, current_branch) = detect_git_metadata(canon_path);
    WorkspaceSession {
        window_label: label.to_string(),
        workspace_root: strip_windows_verbatim(canon_path),
        repo_id: compute_repo_id(canon_path),
        git_root,
        current_branch,
        opened_at: Utc::now().to_rfc3339(),
    }
}

pub fn validate_workspace_dir(raw: &str) -> Result<PathBuf, String> {
    let clean = validate_clean_path_str(raw)?;
    let canon = fs::canonicalize(Path::new(&clean))
        .map_err(|e| format!("Invalid workspace directory '{clean}': {e}"))?;
    if !canon.is_dir() {
        return Err(format!("Workspace path is not a directory: {}", canon.display()));
    }
    Ok(canon)
}

/// Resolves the workspace root for a window, rejecting cross-workspace/repo escapes
/// when the window is already bound to a different `WorkspaceSession`.
pub fn resolve_bound_workspace(
    window_label: &str,
    registry: &StudioWindowRegistry,
    requested: Option<&str>,
    fallback_root: &Path,
) -> Result<WorkspaceSession, String> {
    if let Some(session) = registry.get(window_label) {
        if let Some(req) = requested.map(str::trim).filter(|s| !s.is_empty()) {
            let clean = validate_clean_path_str(req)?;
            let bound_root = PathBuf::from(&session.workspace_root);
            let jailed = canonical_jail(&bound_root, Path::new(&clean)).map_err(|_| {
                format!(
                    "Cross-workspace access rejected: window '{}' is bound to '{}'.",
                    window_label, session.workspace_root
                )
            })?;
            if jailed != fs::canonicalize(&bound_root).map_err(|e| e.to_string())? {
                return Err(format!(
                    "Cross-workspace root mismatch rejected for window '{}'.",
                    window_label
                ));
            }
        }
        return Ok(session);
    }

    let chosen = match requested.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => validate_workspace_dir(raw)?,
        None => fs::canonicalize(fallback_root)
            .map_err(|e| format!("Invalid fallback workspace: {e}"))?,
    };
    Ok(build_workspace_session(window_label, &chosen))
}

#[tauri::command]
pub async fn open_workspace_window(
    app: AppHandle,
    registry: State<'_, StudioWindowRegistry>,
    workspace_root: String,
) -> Result<WorkspaceSession, String> {
    let canon = validate_workspace_dir(&workspace_root)?;
    let label = deterministic_window_label(&canon);

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        if let Some(session) = registry.get(&label) {
            return Ok(session);
        }
        let session = build_workspace_session(&label, &canon);
        registry.insert(session.clone())?;
        return Ok(session);
    }

    let session = build_workspace_session(&label, &canon);
    registry.insert(session.clone())?;

    let dir_name = canon
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Workspace");
    let title = format!("SecPie Studio \u{2014} {dir_name}");

    let built = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title(&title)
        .inner_size(1280.0, 820.0)
        .min_inner_size(960.0, 640.0)
        .resizable(true)
        .build();

    if let Err(err) = built {
        registry.remove(&label);
        return Err(format!("Failed opening workspace window: {err}"));
    }
    Ok(session)
}

#[tauri::command]
pub async fn pick_and_open_workspace_window(
    app: AppHandle,
    registry: State<'_, StudioWindowRegistry>,
) -> Result<Option<WorkspaceSession>, String> {
    let app_clone = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app_clone
            .dialog()
            .file()
            .set_title("Open Workspace in New Window")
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
    let session = open_workspace_window(app, registry, strip_windows_verbatim(&path)).await?;
    Ok(Some(session))
}

#[tauri::command]
pub fn list_open_windows(
    app: AppHandle,
    registry: State<'_, StudioWindowRegistry>,
) -> Result<Vec<WorkspaceSession>, String> {
    let active_labels = app.webview_windows();
    let sessions = registry.list();
    let mut live = Vec::new();
    for session in sessions {
        if active_labels.contains_key(&session.window_label) {
            live.push(session);
        } else {
            registry.remove(&session.window_label);
        }
    }
    Ok(live)
}

#[tauri::command]
pub fn get_window_session(
    window: WebviewWindow,
    registry: State<'_, StudioWindowRegistry>,
) -> Result<Option<WorkspaceSession>, String> {
    Ok(registry.get(window.label()))
}

#[tauri::command]
pub fn set_window_workspace(
    window: WebviewWindow,
    registry: State<'_, StudioWindowRegistry>,
    workspace_root: String,
) -> Result<WorkspaceSession, String> {
    let canon = validate_workspace_dir(&workspace_root)?;
    let session = build_workspace_session(window.label(), &canon);
    registry.insert(session.clone())?;
    let dir_name = canon
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Workspace");
    let _ = window.set_title(&format!("SecPie Studio \u{2014} {dir_name}"));
    Ok(session)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn generates_deterministic_lowercase_labels() {
        let a = deterministic_window_label(Path::new(r"\\?\H:\SGH\SecPie"));
        let b = deterministic_window_label(Path::new(r"h:/sgh/secpie"));
        assert_eq!(a, b);
        assert!(a.starts_with("ws-"));
        assert_eq!(a.len(), 11);
    }

    #[test]
    fn detects_duplicate_window_and_rejects_cross_repo_escape() -> Result<(), Box<dyn std::error::Error>> {
        let dir_a = tempfile::tempdir()?;
        let dir_b = tempfile::tempdir()?;
        let canon_a = fs::canonicalize(dir_a.path())?;
        let canon_b = fs::canonicalize(dir_b.path())?;

        let registry = StudioWindowRegistry::default();
        let label = deterministic_window_label(&canon_a);
        let session_a = build_workspace_session(&label, &canon_a);
        registry.insert(session_a)?;

        // Same workspace allowed
        let ok = resolve_bound_workspace(&label, &registry, Some(&canon_a.to_string_lossy()), &canon_a)?;
        assert_eq!(ok.window_label, label);

        // Cross-repo access rejected
        let err = resolve_bound_workspace(
            &label,
            &registry,
            Some(&canon_b.to_string_lossy()),
            &PathBuf::from("."),
        );
        assert!(err.is_err());
        Ok(())
    }
}
