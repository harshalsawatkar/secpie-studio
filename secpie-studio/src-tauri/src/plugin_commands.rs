use crate::fs_utils::{atomic_write_text, ensure_api_key_file};
use crate::helpers::{
    core_dir, find_repo_root, load_active_env_map, mutable_data_dir, resolve_configured_path,
    secpie_exe_path, strip_windows_verbatim, validate_clean_path_str,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AntigravityPluginStatus {
    pub installed: bool,
    pub wired: bool,
    pub plugin_dir: String,
    pub plugin_version: Option<String>,
    pub configured_command: Option<String>,
    pub command_exists: bool,
    pub stale_command: bool,
    pub disabled_in_config: bool,
    pub bundled_available: bool,
    pub resolved_exe_path: String,
    pub status_message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AntigravityPluginInstallResult {
    pub installed: bool,
    pub plugin_dir: String,
    pub mcp_config_path: String,
    pub command_path: String,
    pub workspace_root: String,
    pub api_key_ready: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AntigravityPluginTestResult {
    pub ok: bool,
    pub server_name: Option<String>,
    pub server_version: Option<String>,
    pub tool_count: usize,
    pub tools: Vec<String>,
    pub latency_ms: u64,
    pub error: Option<String>,
}

fn gemini_config_dir() -> Result<PathBuf, String> {
    let home = if cfg!(windows) {
        std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))
    } else {
        std::env::var_os("HOME")
    }
    .ok_or_else(|| "User home directory environment variable is not set.".to_string())?;
    Ok(PathBuf::from(home).join(".gemini").join("config"))
}

fn installed_plugin_dir() -> Result<PathBuf, String> {
    Ok(gemini_config_dir()?.join("plugins").join("secpie"))
}

fn is_plugin_disabled(gemini_cfg_dir: &Path) -> bool {
    let cfg_path = gemini_cfg_dir.join("config.json");
    let Ok(raw) = fs::read_to_string(cfg_path) else {
        return false;
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return false;
    };
    if val
        .get("disabledPlugins")
        .and_then(Value::as_array)
        .is_some_and(|arr| arr.iter().any(|v| v.as_str() == Some("secpie")))
    {
        return true;
    }
    val.get("plugins")
        .and_then(|p| p.get("secpie"))
        .and_then(|s| s.get("enabled"))
        .and_then(Value::as_bool)
        == Some(false)
}

fn find_source_plugin_dir(app: Option<&AppHandle>, repo_root: &Path) -> Option<PathBuf> {
    if let Some(handle) = app {
        if let Ok(res_dir) = handle.path().resource_dir() {
            let candidate = res_dir.join("secpie-plugin");
            if candidate.join("plugin.json").is_file() {
                return Some(candidate);
            }
        }
    }
    let bundled = repo_root.join("resources").join("secpie-plugin");
    if bundled.join("plugin.json").is_file() {
        return Some(bundled);
    }
    let dev = repo_root.join("secpie-plugin");
    if dev.join("plugin.json").is_file() {
        return Some(dev);
    }
    None
}

fn inspect_plugin_dir(plugin_dir: &Path, gemini_cfg: &Path, resolved_exe: &Path, bundled_ok: bool) -> AntigravityPluginStatus {
    let manifest_path = plugin_dir.join("plugin.json");
    let mcp_path = plugin_dir.join("mcp_config.json");
    let installed = manifest_path.is_file();
    let plugin_version = fs::read_to_string(&manifest_path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.get("version").and_then(Value::as_str).map(ToString::to_string));
    let mcp_val = fs::read_to_string(&mcp_path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let configured_command = mcp_val
        .as_ref()
        .and_then(|v| v.get("mcpServers"))
        .and_then(|s| s.get("secpie-local"))
        .and_then(|srv| srv.get("command"))
        .and_then(Value::as_str)
        .map(ToString::to_string);
    let command_exists = configured_command
        .as_deref()
        .is_some_and(|cmd| Path::new(cmd).is_file());
    let stale_command = configured_command
        .as_deref()
        .is_some_and(|cmd| !Path::new(cmd).is_file() || cmd.contains(r"H:\SGH\SecPie"));
    let disabled_in_config = is_plugin_disabled(gemini_cfg);
    let wired = installed && command_exists && !disabled_in_config;

    let status_message = if !installed {
        "Antigravity plugin not installed yet.".to_string()
    } else if disabled_in_config {
        "Plugin is installed but disabled in ~/.gemini/config/config.json.".to_string()
    } else if !command_exists {
        "Plugin installed, but mcp_config.json command points to a missing secpie binary. Click Install/Repair.".to_string()
    } else if stale_command {
        "Plugin points to a dev/stale path; click Repair to bind the active secpie binary.".to_string()
    } else {
        "Installed and wired cleanly.".to_string()
    };

    AntigravityPluginStatus {
        installed,
        wired,
        plugin_dir: strip_windows_verbatim(plugin_dir),
        plugin_version,
        configured_command,
        command_exists,
        stale_command,
        disabled_in_config,
        bundled_available: bundled_ok,
        resolved_exe_path: strip_windows_verbatim(resolved_exe),
        status_message,
    }
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("Failed creating '{}': {e}", dst.display()))?;
    for entry in fs::read_dir(src).map_err(|e| format!("Failed reading '{}': {e}", src.display()))? {
        let entry = entry.map_err(|e| format!("Directory entry error: {e}"))?;
        let file_type = entry.file_type().map_err(|e| e.to_string())?;
        if file_type.is_symlink() {
            continue;
        }
        let target = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else if file_type.is_file() {
            fs::copy(entry.path(), &target)
                .map_err(|e| format!("Failed copying '{}': {e}", target.display()))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn get_antigravity_plugin_status(app: AppHandle) -> Result<AntigravityPluginStatus, String> {
    let repo_root = find_repo_root();
    let core = core_dir(&repo_root);
    let resolved_exe = secpie_exe_path(&core);
    let bundled_ok = find_source_plugin_dir(Some(&app), &repo_root).is_some();
    let gemini_cfg = gemini_config_dir()?;
    let plugin_dir = gemini_cfg.join("plugins").join("secpie");
    Ok(inspect_plugin_dir(&plugin_dir, &gemini_cfg, &resolved_exe, bundled_ok))
}

#[tauri::command]
pub fn install_antigravity_plugin(
    app: AppHandle,
    workspace_root: Option<String>,
) -> Result<AntigravityPluginInstallResult, String> {
    let repo_root = find_repo_root();
    let core = core_dir(&repo_root);
    let src_dir = find_source_plugin_dir(Some(&app), &repo_root).ok_or_else(|| {
        "Bundled secpie-plugin directory not found in resources or repo.".to_string()
    })?;
    let exe = secpie_exe_path(&core);
    if !exe.is_file() {
        return Err(format!(
            "secpie binary not found at '{}'. Build secpie-core or reinstall SecPie Studio.",
            strip_windows_verbatim(&exe)
        ));
    }

    let mutable = mutable_data_dir(&repo_root);
    let data_dir = mutable.join("data");
    fs::create_dir_all(&data_dir).map_err(|e| format!("Failed creating data dir: {e}"))?;
    let api_key_path = data_dir.join("llama.api_key");
    ensure_api_key_file(&api_key_path)?;

    let (_env_path, env_map) = load_active_env_map(&repo_root);
    let ws_path = match workspace_root.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => fs::canonicalize(Path::new(&validate_clean_path_str(raw)?))
            .map_err(|e| format!("Invalid workspace root '{raw}': {e}"))?,
        None => resolve_configured_path(&core, &env_map, "SECPIE_WORKSPACE_ROOT", repo_root.clone()),
    };

    let dest_dir = installed_plugin_dir()?;
    copy_dir_recursive(&src_dir, &dest_dir)?;

    let mcp_path = dest_dir.join("mcp_config.json");
    let mcp_json = json!({
        "mcpServers": {
            "secpie-local": {
                "command": strip_windows_verbatim(&exe),
                "args": ["mcp"],
                "env": {
                    "SECPIE_ENV": "local",
                    "SECPIE_AIRGAP_MODE": "true",
                    "SECPIE_WORKSPACE_ROOT": strip_windows_verbatim(&ws_path),
                    "SECPIE_AGENTS_DIR": strip_windows_verbatim(&core.join("agents")),
                    "SECPIE_RULES_DIR": strip_windows_verbatim(&core.join("rules")),
                    "SECPIE_SQLITE_PATH": strip_windows_verbatim(&data_dir.join("secpie_local.db")),
                    "SECPIE_API_KEY_FILE": strip_windows_verbatim(&api_key_path),
                }
            }
        }
    });
    let rendered = serde_json::to_string_pretty(&mcp_json)
        .map_err(|e| format!("Failed serializing mcp_config.json: {e}"))?;
    atomic_write_text(&mcp_path, &(rendered + "\n"))?;

    Ok(AntigravityPluginInstallResult {
        installed: true,
        plugin_dir: strip_windows_verbatim(&dest_dir),
        mcp_config_path: strip_windows_verbatim(&mcp_path),
        command_path: strip_windows_verbatim(&exe),
        workspace_root: strip_windows_verbatim(&ws_path),
        api_key_ready: api_key_path.is_file(),
        message: "SecPie Antigravity plugin installed and wired cleanly.".to_string(),
    })
}

fn validate_mcp_command(raw_cmd: &str) -> Result<PathBuf, String> {
    let clean = validate_clean_path_str(raw_cmd)?;
    let path = PathBuf::from(&clean);
    if !path.is_file() {
        return Err(format!("Configured MCP binary does not exist: {clean}"));
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if name != "secpie.exe" && name != "secpie" {
        return Err(format!("Allowlist rejected unexpected MCP binary '{name}'."));
    }
    fs::canonicalize(&path).map_err(|e| format!("Failed canonicalizing MCP binary: {e}"))
}

fn spawn_mcp_process(exe: &Path, env_map: &BTreeMap<String, String>) -> Result<std::process::Child, String> {
    let mut cmd = Command::new(exe);
    cmd.arg("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env_clear();
    for key in ["PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "USERPROFILE", "HOME"] {
        if let Ok(val) = std::env::var(key) {
            cmd.env(key, val);
        }
    }
    for (k, v) in env_map {
        if k.starts_with("SECPIE_") {
            cmd.env(k, v);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn().map_err(|e| format!("Failed spawning secpie MCP server: {e}"))
}

fn collect_mcp_responses(rx: &mpsc::Receiver<String>, timeout: Duration) -> (Option<String>, Option<String>, Vec<String>) {
    let mut server_name = None;
    let mut server_version = None;
    let mut tools = Vec::new();
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline && (server_name.is_none() || tools.is_empty()) {
        let rem = deadline.saturating_duration_since(Instant::now());
        let Ok(line) = rx.recv_timeout(rem) else { break };
        let Ok(val) = serde_json::from_str::<Value>(&line) else { continue };
        match val.get("id").and_then(Value::as_i64) {
            Some(1) => {
                let info = val.get("result").and_then(|r| r.get("serverInfo"));
                server_name = info.and_then(|i| i.get("name")).and_then(Value::as_str).map(ToString::to_string);
                server_version = info.and_then(|i| i.get("version")).and_then(Value::as_str).map(ToString::to_string);
            }
            Some(2) => {
                if let Some(arr) = val.get("result").and_then(|r| r.get("tools")).and_then(Value::as_array) {
                    tools = arr
                        .iter()
                        .filter_map(|t| t.get("name").and_then(Value::as_str).map(ToString::to_string))
                        .collect();
                }
            }
            _ => {}
        }
    }
    (server_name, server_version, tools)
}

fn run_mcp_handshake(exe: &Path, env_map: &BTreeMap<String, String>) -> AntigravityPluginTestResult {
    let start = Instant::now();
    let mut child = match spawn_mcp_process(exe, env_map) {
        Ok(c) => c,
        Err(err) => {
            return AntigravityPluginTestResult {
                ok: false,
                server_name: None,
                server_version: None,
                tool_count: 0,
                tools: Vec::new(),
                latency_ms: start.elapsed().as_millis() as u64,
                error: Some(err),
            };
        }
    };

    let (tx, rx) = mpsc::channel::<String>();
    if let Some(stdout) = child.stdout.take() {
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if !line.trim().is_empty() && tx.send(line).is_err() {
                    break;
                }
            }
        });
    }
    if let Some(mut stdin) = child.stdin.take() {
        let init_req = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": { "name": "secpie-studio", "version": env!("CARGO_PKG_VERSION") }
            }
        });
        let list_req = json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} });
        let _ = writeln!(stdin, "{init_req}");
        let _ = writeln!(stdin, "{list_req}");
        let _ = stdin.flush();
    }

    let (server_name, server_version, tools) = collect_mcp_responses(&rx, Duration::from_secs(5));
    let _ = child.kill();
    let _ = child.wait();
    let ok = server_name.is_some() && !tools.is_empty();
    let error = (!ok).then(|| {
        "Timed out waiting for MCP initialize / tools/list response from secpie.exe.".to_string()
    });
    AntigravityPluginTestResult {
        ok,
        server_name,
        server_version,
        tool_count: tools.len(),
        tools,
        latency_ms: start.elapsed().as_millis() as u64,
        error,
    }
}

#[tauri::command]
pub async fn test_antigravity_plugin() -> Result<AntigravityPluginTestResult, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mcp_path = installed_plugin_dir()?.join("mcp_config.json");
        let raw = fs::read_to_string(&mcp_path)
            .map_err(|e| format!("Failed reading installed mcp_config.json: {e}"))?;
        let val: Value = serde_json::from_str(&raw)
            .map_err(|e| format!("Invalid installed mcp_config.json: {e}"))?;
        let srv = val
            .get("mcpServers")
            .and_then(|s| s.get("secpie-local"))
            .ok_or_else(|| "Missing mcpServers.secpie-local in mcp_config.json".to_string())?;
        let cmd_str = srv
            .get("command")
            .and_then(Value::as_str)
            .ok_or_else(|| "Missing command in mcpServers.secpie-local".to_string())?;
        let exe = validate_mcp_command(cmd_str)?;
        let mut env_map = BTreeMap::new();
        if let Some(obj) = srv.get("env").and_then(Value::as_object) {
            for (k, v) in obj {
                if let Some(s) = v.as_str() {
                    env_map.insert(k.clone(), s.to_string());
                }
            }
        }
        Ok(run_mcp_handshake(&exe, &env_map))
    })
    .await
    .map_err(|e| format!("Plugin test task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags_stale_nonexistent_command_in_plugin_status() -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let plugin_dir = dir.path().join("plugins").join("secpie");
        let gemini_cfg = dir.path();
        fs::create_dir_all(&plugin_dir)?;
        fs::write(plugin_dir.join("plugin.json"), r#"{"name":"secpie","version":"0.3.0"}"#)?;
        fs::write(
            plugin_dir.join("mcp_config.json"),
            r#"{"mcpServers":{"secpie-local":{"command":"H:\\SGH\\SecPie\\secpie-core\\target\\release\\secpie.exe","args":["mcp"]}}}"#,
        )?;
        let status = inspect_plugin_dir(&plugin_dir, gemini_cfg, Path::new("secpie.exe"), true);
        assert!(status.installed);
        assert!(!status.wired);
        assert!(status.stale_command);
        assert!(!status.command_exists);
        Ok(())
    }

    #[test]
    fn rejects_non_secpie_mcp_binary() -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let bad = dir.path().join("powershell.exe");
        fs::write(&bad, b"stub")?;
        assert!(validate_mcp_command(&bad.to_string_lossy()).is_err());
        Ok(())
    }
}
