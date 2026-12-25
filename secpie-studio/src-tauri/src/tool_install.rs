use crate::helpers::{find_binary_in_path, find_zed_binary, strip_windows_verbatim};
use crate::ollama_commands::{find_ollama_binary, get_ollama_status};
use secpie_sandbox::canonical_jail;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::SystemTime;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

const MAX_DOWNLOAD_ENTRIES: usize = 512;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolDownloadAction {
    pub tool_name: String,
    pub url: String,
    pub opened: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolInstallProbe {
    pub tool_name: String,
    pub installed: bool,
    pub binary_path: Option<String>,
    pub installer_downloaded: bool,
    pub installer_path: Option<String>,
    pub running: bool,
    pub status_label: String,
}

pub fn tool_download_url(tool_name: &str) -> Option<&'static str> {
    match tool_name.trim().to_ascii_lowercase().as_str() {
        "ollama" => Some(if cfg!(windows) {
            "https://ollama.com/download/OllamaSetup.exe"
        } else {
            "https://ollama.com/download"
        }),
        "zed" => Some("https://zed.dev/download"),
        "llama-server" => Some("https://github.com/ggml-org/llama.cpp/releases"),
        "cargo" => Some("https://rustup.rs/"),
        "opengrep" => Some("https://github.com/opengrep/opengrep/releases"),
        "gitleaks" => Some("https://github.com/gitleaks/gitleaks/releases"),
        "osv-scanner" => Some("https://github.com/google/osv-scanner/releases"),
        _ => None,
    }
}

pub fn user_downloads_dir() -> Option<PathBuf> {
    let key = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(key).map(|p| PathBuf::from(p).join("Downloads"))
}

fn matches_installer_file(lower: &str, tool_name: &str) -> bool {
    match tool_name {
        "ollama" if cfg!(windows) => lower.starts_with("ollamasetup") && lower.ends_with(".exe"),
        "ollama" => lower.starts_with("ollama") && (lower.ends_with(".dmg") || lower.ends_with(".tgz") || lower.ends_with(".tar.gz")),
        "zed" => lower.starts_with("zed") && (lower.ends_with(".exe") || lower.ends_with(".msi") || lower.ends_with(".dmg")),
        "cargo" => lower.starts_with("rustup-init") && lower.ends_with(".exe"),
        "gitleaks" | "opengrep" | "osv-scanner" => lower.starts_with(tool_name) && (lower.ends_with(".zip") || lower.ends_with(".exe") || lower.ends_with(".tar.gz")),
        "llama-server" => lower.starts_with("llama-") && (lower.ends_with(".zip") || lower.ends_with(".tar.gz")),
        _ => false,
    }
}

pub fn find_downloaded_installer_in(dir: &Path, tool_name: &str) -> Option<PathBuf> {
    if !dir.is_dir() {
        return None;
    }
    let normalized = tool_name.trim().to_ascii_lowercase();
    let entries = fs::read_dir(dir).ok()?;
    let mut best: Option<(SystemTime, PathBuf)> = None;
    for entry in entries.take(MAX_DOWNLOAD_ENTRIES).flatten() {
        if !entry.file_type().ok().is_some_and(|ft| ft.is_file()) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if !matches_installer_file(&name, &normalized) {
            continue;
        }
        let modified = entry.metadata().ok().and_then(|m| m.modified().ok()).unwrap_or(SystemTime::UNIX_EPOCH);
        if best.as_ref().is_none_or(|(best_time, _)| modified > *best_time) {
            best = Some((modified, entry.path()));
        }
    }
    best.map(|(_, path)| path)
}

fn find_tool_binary(tool_name: &str) -> Option<PathBuf> {
    match tool_name {
        "ollama" => find_ollama_binary(),
        "zed" => find_zed_binary(),
        "llama-server" | "cargo" | "opengrep" | "gitleaks" | "osv-scanner" => {
            find_binary_in_path(tool_name)
        }
        _ => None,
    }
}

#[tauri::command]
pub fn open_tool_download(app: AppHandle, tool_name: String) -> Result<ToolDownloadAction, String> {
    let normalized = tool_name.trim().to_ascii_lowercase();
    let url = tool_download_url(&normalized)
        .ok_or_else(|| format!("Unsupported tool '{normalized}'."))?;
    OpenerExt::opener(&app)
        .open_url(url, None::<&str>)
        .map_err(|e| format!("Failed to open download URL for '{normalized}': {e}"))?;
    Ok(ToolDownloadAction {
        tool_name: normalized.clone(),
        url: url.to_string(),
        opened: true,
        message: format!("Opened official download page for {normalized}."),
    })
}

#[tauri::command]
pub async fn check_tool_install_status(tool_name: String) -> Result<ToolInstallProbe, String> {
    let normalized = tool_name.trim().to_ascii_lowercase();
    if tool_download_url(&normalized).is_none() {
        return Err(format!("Unsupported tool '{normalized}'."));
    }
    let binary = find_tool_binary(&normalized);
    let installed_bin = binary.is_some();
    let binary_path = binary.map(|p| strip_windows_verbatim(&p));
    let installer = user_downloads_dir().and_then(|d| find_downloaded_installer_in(&d, &normalized));
    let installer_downloaded = installer.is_some();
    let installer_path = installer.map(|p| strip_windows_verbatim(&p));
    let running = if normalized == "ollama" {
        get_ollama_status(None).await.map(|s| s.running).unwrap_or(false)
    } else {
        false
    };
    let installed = installed_bin || running;
    let status_label = match (normalized.as_str(), running, installed, installer_downloaded) {
        ("ollama", true, _, _) => "Installed & Running",
        ("ollama", false, true, _) => "Installed (Stopped)",
        (_, _, true, _) => "Installed",
        (_, _, false, true) => "Installer Downloaded",
        _ => "Not Downloaded",
    }
    .to_string();

    Ok(ToolInstallProbe {
        tool_name: normalized,
        installed,
        binary_path,
        installer_downloaded,
        installer_path,
        running,
        status_label,
    })
}

#[tauri::command]
pub fn launch_downloaded_installer(tool_name: String) -> Result<String, String> {
    let normalized = tool_name.trim().to_ascii_lowercase();
    if !matches!(normalized.as_str(), "ollama" | "zed" | "cargo") {
        return Err(format!(
            "Direct installer launch is not allowed for '{normalized}'."
        ));
    }
    let downloads = user_downloads_dir()
        .ok_or_else(|| "Could not locate user Downloads directory.".to_string())?;
    let candidate = find_downloaded_installer_in(&downloads, &normalized)
        .ok_or_else(|| format!("No downloaded installer found for '{normalized}' in Downloads."))?;
    let jailed = canonical_jail(&downloads, &candidate)
        .map_err(|e| format!("Installer path rejected by sandbox jail: {e}"))?;
    Command::new(&jailed)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to launch installer for '{normalized}': {e}"))?;
    Ok(strip_windows_verbatim(&jailed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowlist_accepts_known_tools_and_rejects_unknown() {
        for tool in ["ollama", "zed", "llama-server", "cargo", "opengrep", "gitleaks", "osv-scanner"] {
            assert!(tool_download_url(tool).is_some(), "expected URL for {tool}");
        }
        assert_eq!(tool_download_url("https://evil.example"), None);
        assert_eq!(tool_download_url("../ollama"), None);
    }

    #[test]
    fn finds_newest_matching_installer_in_downloads() {
        let dir = tempfile::tempdir().expect("tempdir");
        let (older_name, newer_name) = if cfg!(windows) {
            ("OllamaSetup.exe", "OllamaSetup-0.5.exe")
        } else {
            ("Ollama-darwin.dmg", "Ollama-latest.tgz")
        };
        fs::write(dir.path().join("notes.txt"), b"ignore").expect("write notes");
        fs::write(dir.path().join(older_name), b"old").expect("write older");
        std::thread::sleep(std::time::Duration::from_millis(30));
        let newer = dir.path().join(newer_name);
        fs::write(&newer, b"new").expect("write newer");
        assert_eq!(find_downloaded_installer_in(dir.path(), "ollama"), Some(newer));
        assert_eq!(find_downloaded_installer_in(dir.path(), "unknown-tool"), None);
    }

    #[test]
    fn launch_rejects_non_allowlisted_tool() {
        assert!(launch_downloaded_installer("gitleaks".to_string()).is_err());
        assert!(launch_downloaded_installer("evil".to_string()).is_err());
        assert!(launch_downloaded_installer("../ollama".to_string()).is_err());
    }
}
