use crate::helpers::{
    atomic_write_text, core_dir, ensure_api_key_file, find_binary_in_path, find_repo_root,
    find_zed_binary, load_env_map, merge_json_values, parse_nvidia_smi_line,
    resolve_configured_path, rewrite_repo_root_paths, sha256_file,
    strip_windows_verbatim, to_forward_slashes, validate_clean_path_str, validate_profile_id,
    zed_settings_path, DEFAULT_EMBEDDING_URL, DEFAULT_INFERENCE_URL,
};
use crate::models::{
    AppMeta, HardwareReport, LaunchZedResult, ModelVerificationItem, StudioManifest,
    StudioManifestEntry, ToolStatus, WizardConfigResult, ZedWireResult,
};
use chrono::Utc;
use secpie_llm::validate_airgap_url;
use crate::probe::run_hidden_probe;
use secpie_sandbox::canonical_jail;
use secpie_scanner::{default_packs, scan_path};
use secpie_types::{model_profiles, ModelProfile, ScanReport};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use sysinfo::System;

const BYTES_PER_GIB: f64 = 1_073_741_824.0;

const MONITORED_TOOLS: &[&str] = &[
    "zed",
    "llama-server",
    "cargo",
    "opengrep",
    "gitleaks",
    "osv-scanner",
];

pub fn secpie_exe_path(core: &Path) -> PathBuf {
    let bin = if cfg!(windows) { "secpie.exe" } else { "secpie" };
    let bundled = core.join(bin);
    if bundled.is_file() {
        return bundled;
    }
    core.join("target").join("release").join(bin)
}

pub fn resolve_target_dir(
    repo_root: &Path,
    env_map: &BTreeMap<String, String>,
    raw: &str,
) -> Result<PathBuf, String> {
    let core = core_dir(repo_root);
    let configured_root =
        resolve_configured_path(&core, env_map, "SECPIE_WORKSPACE_ROOT", repo_root.to_path_buf());
    let candidate = if raw.trim().is_empty() {
        configured_root.clone()
    } else {
        PathBuf::from(validate_clean_path_str(raw)?)
    };
    let jailed = canonical_jail(&configured_root, &candidate)
        .or_else(|_| canonical_jail(repo_root, &candidate))
        .map_err(|e| {
            if !env_map.contains_key("SECPIE_WORKSPACE_ROOT") {
                format!(
                    "Workspace path rejected by sandbox jail ({e}). Save your workspace first by clicking \"Save .env.local & API Key\" on Step 3, or choose a folder inside '{}'.",
                    strip_windows_verbatim(repo_root)
                )
            } else {
                format!(
                    "Workspace path rejected by sandbox jail ({e}). Choose a folder inside SECPIE_WORKSPACE_ROOT ('{}') or update it on Step 3 via \"Save .env.local & API Key\".",
                    strip_windows_verbatim(&configured_root)
                )
            }
        })?;
    if !jailed.is_dir() {
        return Err(format!("Path is not an existing directory: {}", jailed.display()));
    }
    Ok(jailed)
}

#[tauri::command]
pub fn get_app_meta() -> Result<AppMeta, String> {
    let repo_root = find_repo_root();
    let core = core_dir(&repo_root);
    let env_path = core.join(".env.local");
    let env_map = load_env_map(&env_path);
    let db_path = resolve_configured_path(
        &core,
        &env_map,
        "SECPIE_SQLITE_PATH",
        core.join("data").join("secpie_local.db"),
    );
    let workspace_root =
        resolve_configured_path(&core, &env_map, "SECPIE_WORKSPACE_ROOT", repo_root.clone());
    let inference_url = env_map
        .get("SECPIE_INFERENCE_URL")
        .map(String::as_str)
        .unwrap_or(DEFAULT_INFERENCE_URL);
    let embedding_url = env_map
        .get("SECPIE_EMBEDDING_URL")
        .map(String::as_str)
        .unwrap_or(DEFAULT_EMBEDDING_URL);
    let airgap_urls_valid =
        validate_airgap_url(inference_url).is_ok() && validate_airgap_url(embedding_url).is_ok();
    let airgap_mode = env_map
        .get("SECPIE_AIRGAP_MODE")
        .map(|v| !matches!(v.trim().to_ascii_lowercase().as_str(), "0" | "false" | "no"))
        .unwrap_or(true);
    let active_profile = env_map
        .get("SECPIE_MODEL_PROFILE")
        .cloned()
        .unwrap_or_else(|| "local-rtx3080".to_string());
    let default_profile = if active_profile.contains("cpu") {
        "laptop-cpu"
    } else {
        "rtx3080"
    };
    let high_context = env_map
        .get("SECPIE_HIGH_CONTEXT")
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(false);
    let profiles: Vec<ModelProfile> = model_profiles().into_values().collect();

    Ok(AppMeta {
        app_name: "SecPie Studio".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        zero_egress_verified: airgap_mode && airgap_urls_valid,
        airgap_mode,
        airgap_urls_valid,
        default_profile: default_profile.to_string(),
        active_profile,
        high_context,
        runtime_mode: "tauri".to_string(),
        workspace_root: strip_windows_verbatim(&workspace_root),
        repo_root: strip_windows_verbatim(&repo_root),
        db_exists: db_path.exists(),
        env_configured: env_path.is_file(),
        secpie_exe_ready: secpie_exe_path(&core).is_file(),
        profiles,
    })
}

fn probe_nvidia_gpu(cwd: &Path) -> (Option<String>, Option<u64>, Option<u64>) {
    let Some(nvidia_smi) = find_binary_in_path("nvidia-smi") else {
        return (None, None, None);
    };
    let args = vec![
        "--query-gpu=name,memory.total,memory.used".to_string(),
        "--format=csv,noheader,nounits".to_string(),
    ];
    let Some(stdout) = run_hidden_probe(&nvidia_smi, &args, cwd, 5) else {
        return (None, None, None);
    };
    parse_nvidia_smi_line(&stdout)
}

fn normalize_gib(bytes: u64) -> f64 {
    let gib = (bytes as f64) / BYTES_PER_GIB;
    if gib.is_finite() && gib >= 0.0 {
        gib
    } else {
        0.0
    }
}

fn probe_system_memory_gb() -> (f64, f64) {
    let mut sys = System::new();
    sys.refresh_memory();
    let total_bytes = sys.total_memory();
    let avail_bytes = sys.available_memory().min(total_bytes);
    (normalize_gib(total_bytes), normalize_gib(avail_bytes))
}

fn detect_hardware_sync() -> HardwareReport {
    let repo_root = find_repo_root();
    let core = core_dir(&repo_root);
    let cpu_threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    let (total_ram_gb, available_ram_gb) = probe_system_memory_gb();
    let (gpu_name, vram_total_mb, vram_used_mb) = probe_nvidia_gpu(&repo_root);
    let mut tools = Vec::with_capacity(MONITORED_TOOLS.len());
    for tool in MONITORED_TOOLS {
        let found = if *tool == "zed" {
            find_zed_binary()
        } else {
            find_binary_in_path(tool)
        };
        tools.push(ToolStatus {
            name: (*tool).to_string(),
            installed: found.is_some(),
            detail: found
                .map(|p| strip_windows_verbatim(&p))
                .unwrap_or_else(|| "Not found in PATH".to_string()),
        });
    }
    let total_mb = vram_total_mb.unwrap_or(0);
    let recommended_profile = if total_mb >= 8000 {
        "rtx3080"
    } else {
        "laptop-cpu"
    };
    HardwareReport {
        cpu_threads,
        total_ram_gb,
        available_ram_gb,
        gpu_name,
        vram_total_gb: (total_mb as f64) / 1024.0,
        vram_used_gb: (vram_used_mb.unwrap_or(0) as f64) / 1024.0,
        recommended_profile: recommended_profile.to_string(),
        tools,
        secpie_exe_ready: secpie_exe_path(&core).is_file(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
    }
}

#[tauri::command]
pub async fn detect_hardware() -> Result<HardwareReport, String> {
    tauri::async_runtime::spawn_blocking(detect_hardware_sync)
        .await
        .map_err(|e| format!("Hardware detection task failed: {e}"))
}

#[tauri::command]
pub fn save_wizard_config(
    profile: String,
    workspace_root: String,
    high_context: bool,
) -> Result<WizardConfigResult, String> {
    let (short_profile, model_profile) = validate_profile_id(&profile)?;
    validate_airgap_url(DEFAULT_INFERENCE_URL)
        .map_err(|e| format!("Inference URL failed air-gap check: {e}"))?;
    validate_airgap_url(DEFAULT_EMBEDDING_URL)
        .map_err(|e| format!("Embedding URL failed air-gap check: {e}"))?;

    let repo_root = find_repo_root();
    let clean_ws = validate_clean_path_str(&workspace_root)?;
    let canon_ws = fs::canonicalize(Path::new(&clean_ws))
        .map_err(|e| format!("Invalid workspace directory '{clean_ws}': {e}"))?;
    if !canon_ws.is_dir() {
        return Err(format!("Workspace path is not a directory: {}", canon_ws.display()));
    }

    let core = core_dir(&repo_root);
    let data_dir = core.join("data");
    let models_dir = core.join("models");
    fs::create_dir_all(&data_dir).map_err(|e| format!("Failed creating data dir: {e}"))?;
    fs::create_dir_all(&models_dir).map_err(|e| format!("Failed creating models dir: {e}"))?;

    let api_key_path = data_dir.join("llama.api_key");
    let (api_key_created, api_key_acl_restricted) = ensure_api_key_file(&api_key_path)?;

    let mut lines = vec![
        "SECPIE_ENV=local".to_string(),
        "SECPIE_AIRGAP_MODE=true".to_string(),
        format!("SECPIE_MODEL_PROFILE={model_profile}"),
        format!("SECPIE_INFERENCE_URL={DEFAULT_INFERENCE_URL}"),
        format!("SECPIE_EMBEDDING_URL={DEFAULT_EMBEDDING_URL}"),
        format!("SECPIE_API_KEY_FILE={}", to_forward_slashes(&api_key_path)),
        format!(
            "SECPIE_SQLITE_PATH={}",
            to_forward_slashes(&data_dir.join("secpie_local.db"))
        ),
        format!("SECPIE_WORKSPACE_ROOT={}", to_forward_slashes(&canon_ws)),
        format!("SECPIE_AGENTS_DIR={}", to_forward_slashes(&core.join("agents"))),
        format!("SECPIE_RULES_DIR={}", to_forward_slashes(&core.join("rules"))),
        format!("SECPIE_MODELS_DIR={}", to_forward_slashes(&models_dir)),
        "SECPIE_PIPE_NAME=secpie-local".to_string(),
    ];
    if high_context {
        lines.push("SECPIE_HIGH_CONTEXT=true".to_string());
    }
    let env_path = core.join(".env.local");
    atomic_write_text(&env_path, &(lines.join("\n") + "\n"))?;

    Ok(WizardConfigResult {
        profile: short_profile.to_string(),
        model_profile: model_profile.to_string(),
        workspace_root: strip_windows_verbatim(&canon_ws),
        high_context,
        env_file_path: strip_windows_verbatim(&env_path),
        api_key_ready: api_key_path.is_file(),
        api_key_path: strip_windows_verbatim(&api_key_path),
        api_key_created,
        api_key_acl_restricted,
    })
}

fn verify_single_model(models_dir: &Path, entry: StudioManifestEntry) -> ModelVerificationItem {
    let expected = entry.sha256.trim().to_ascii_lowercase();
    let is_placeholder = expected.is_empty() || expected.starts_with("replace_with_");
    let jailed = canonical_jail(models_dir, Path::new(&entry.filename));
    let (status, actual_sha256, size_bytes, message) = match jailed {
        Err(e) => ("mismatch", None, None, format!("Manifest filename rejected: {e}")),
        Ok(path) if !path.is_file() => (
            "pending_download",
            None,
            None,
            format!("File not downloaded yet ({})", entry.filename),
        ),
        Ok(path) => {
            let size = fs::metadata(&path).ok().map(|m| m.len());
            match sha256_file(&path) {
                Err(e) => ("mismatch", None, size, e),
                Ok(actual) if is_placeholder => (
                    "placeholder_hash",
                    Some(actual),
                    size,
                    "Manifest SHA-256 placeholder not yet populated.".to_string(),
                ),
                Ok(actual) if actual == expected => {
                    ("verified", Some(actual), size, "SHA-256 verified.".to_string())
                }
                Ok(actual) => (
                    "mismatch",
                    Some(actual),
                    size,
                    "SHA-256 mismatch against models.manifest.json.".to_string(),
                ),
            }
        }
    };
    let source_slug = entry
        .source_repo
        .trim_end_matches('/')
        .rsplit('/')
        .take(2)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join("/");
    ModelVerificationItem {
        id: entry.id,
        profile: entry.profile,
        role: entry.role,
        filename: entry.filename,
        source_slug,
        license: entry.license,
        quantization: entry.quantization,
        approx_size_gb: (entry.approx_size_bytes as f64) / 1_000_000_000.0,
        recommended_ngl: entry.recommended_ngl,
        recommended_ctx: entry.recommended_ctx_size,
        expected_sha256: entry.sha256,
        actual_sha256,
        size_bytes,
        status: status.to_string(),
        message,
    }
}

fn verify_models_sync() -> Result<Vec<ModelVerificationItem>, String> {
    let repo_root = find_repo_root();
    let models_dir = core_dir(&repo_root).join("models");
    let manifest_path = models_dir.join("models.manifest.json");
    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed reading '{}': {e}", manifest_path.display()))?;
    let manifest: StudioManifest =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid models.manifest.json: {e}"))?;
    Ok(manifest
        .models
        .into_iter()
        .map(|entry| verify_single_model(&models_dir, entry))
        .collect())
}

#[tauri::command]
pub async fn verify_models() -> Result<Vec<ModelVerificationItem>, String> {
    tauri::async_runtime::spawn_blocking(verify_models_sync)
        .await
        .map_err(|e| format!("Model verification task failed: {e}"))?
}

#[tauri::command]
pub fn wire_zed_config() -> Result<ZedWireResult, String> {
    let repo_root = find_repo_root();
    let core = core_dir(&repo_root);
    let dev_template = repo_root
        .join("secpie-clients")
        .join("zed-acp-config")
        .join("settings.json");
    let template_path = if dev_template.is_file() {
        dev_template
    } else {
        core.join("zed-acp-config").join("settings.json")
    };
    let template_raw = fs::read_to_string(&template_path)
        .map_err(|e| format!("Failed reading Zed template '{}': {e}", template_path.display()))?;
    let mut template_val: Value =
        serde_json::from_str(&template_raw).map_err(|e| format!("Invalid Zed template JSON: {e}"))?;
    rewrite_repo_root_paths(&mut template_val, &repo_root);
    let merged_keys: Vec<String> = template_val
        .as_object()
        .map(|obj| obj.keys().cloned().collect())
        .unwrap_or_default();

    let target_path = zed_settings_path()?;
    let mut backup_path = String::new();
    let mut merged = if target_path.is_file() {
        let existing_raw = fs::read_to_string(&target_path)
            .map_err(|e| format!("Failed reading existing Zed settings: {e}"))?;
        let ts = Utc::now().format("%Y%m%dT%H%M%SZ");
        let bak_path = target_path.with_file_name(format!("settings.json.bak-{ts}"));
        fs::copy(&target_path, &bak_path)
            .map_err(|e| format!("Failed backing up Zed settings to '{}': {e}", bak_path.display()))?;
        backup_path = strip_windows_verbatim(&bak_path);
        if existing_raw.trim().is_empty() {
            Value::Object(serde_json::Map::new())
        } else {
            serde_json::from_str::<Value>(&existing_raw).map_err(|e| {
                format!(
                    "Existing Zed settings.json could not be parsed as strict JSON: {e}. Backup preserved at '{}'.",
                    bak_path.display()
                )
            })?
        }
    } else {
        Value::Object(serde_json::Map::new())
    };

    merge_json_values(&mut merged, &template_val);
    let rendered = serde_json::to_string_pretty(&merged)
        .map_err(|e| format!("Failed serializing merged Zed settings: {e}"))?;
    atomic_write_text(&target_path, &(rendered + "\n"))?;
    let plugin_ready = repo_root.join("secpie-plugin").join("plugin.json").is_file();

    Ok(ZedWireResult {
        wired: true,
        backup_path,
        settings_path: strip_windows_verbatim(&target_path),
        template_path: strip_windows_verbatim(&template_path),
        antigravity_plugin_ready: plugin_ready,
        merged_keys,
    })
}

#[tauri::command]
pub fn launch_zed(workspace_path: String) -> Result<LaunchZedResult, String> {
    let zed_bin = find_zed_binary().ok_or_else(|| {
        "Zed executable ('zed') was not found in PATH or standard install location. Install with: winget install ZedIndustries.Zed".to_string()
    })?;
    let repo_root = find_repo_root();
    let env_map = load_env_map(&core_dir(&repo_root).join(".env.local"));
    let validated = resolve_target_dir(&repo_root, &env_map, &workspace_path)?;

    // Spawn allowlisted Zed binary directly (no shell, no Job kill-on-close so IDE stays open).
    Command::new(&zed_bin)
        .arg(&validated)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed launching Zed: {e}"))?;

    let ws_display = strip_windows_verbatim(&validated);
    Ok(LaunchZedResult {
        launched: true,
        message: format!("Launched stock Zed for {ws_display}"),
        executable: strip_windows_verbatim(&zed_bin),
        workspace_path: ws_display,
    })
}

#[tauri::command]
pub async fn run_smoke_scan(workspace_root: String) -> Result<ScanReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = find_repo_root();
        let core = core_dir(&repo_root);
        let env_map = load_env_map(&core.join(".env.local"));
        let target = resolve_target_dir(&repo_root, &env_map, &workspace_root)?;
        let rules_dir =
            resolve_configured_path(&core, &env_map, "SECPIE_RULES_DIR", core.join("rules"));
        scan_path("local", &target, &rules_dir, &default_packs())
            .map_err(|e| format!("Smoke scan failed: {e}"))
    })
    .await
    .map_err(|e| format!("Smoke scan task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::probe_system_memory_gb;

    #[test]
    fn probes_finite_non_negative_ram_with_total_gte_available() {
        let (total_gb, available_gb) = probe_system_memory_gb();
        assert!(total_gb.is_finite());
        assert!(available_gb.is_finite());
        assert!(total_gb >= 0.0);
        assert!(available_gb >= 0.0);
        assert!(total_gb >= available_gb);
    }
}
