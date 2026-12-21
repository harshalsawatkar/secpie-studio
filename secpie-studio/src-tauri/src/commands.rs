use crate::fs_utils::{atomic_write_text, ensure_api_key_file, sha256_file};
use crate::gpu_probe::probe_gpu;
use crate::helpers::{
    core_dir, find_binary_in_path, find_repo_root, find_zed_binary, is_bundled_core,
    load_active_env_map, mutable_data_dir, resolve_configured_path, resolve_target_dir,
    secpie_exe_path, strip_windows_verbatim, to_forward_slashes, validate_clean_path_str,
    validate_profile_id, DEFAULT_EMBEDDING_URL, DEFAULT_INFERENCE_URL,
};
use crate::models::{
    AppMeta, HardwareReport, ModelVerificationItem, StudioManifest, StudioManifestEntry,
    TimedScanReport, ToolStatus, WizardConfigResult,
};
use crate::window_manager::{resolve_bound_workspace, StudioWindowRegistry};
use secpie_llm::validate_airgap_url;
use secpie_sandbox::{canonical_jail, detect_primary_gpu};
use secpie_scanner::{default_packs, scan_path};
use secpie_types::{model_profiles, ModelProfile};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;
use sysinfo::System;
use tauri::{State, WebviewWindow};

const BYTES_PER_GIB: f64 = 1_073_741_824.0;
const RTX3080_MIN_VRAM_BYTES: u64 = 8_000 * 1024 * 1024;
const MONITORED_TOOLS: &[&str] = &[
    "zed",
    "llama-server",
    "ollama",
    "cargo",
    "opengrep",
    "gitleaks",
    "osv-scanner",
];

fn infer_honest_profiles(env_configured: bool, configured: Option<&String>) -> (String, String) {
    if env_configured {
        if let Some(active) = configured {
            let short = if active.contains("cpu") { "laptop-cpu" } else { "rtx3080" };
            return (short.to_string(), active.clone());
        }
    }
    let has_8gb_gpu = detect_primary_gpu()
        .is_some_and(|g| g.vram_total_bytes >= RTX3080_MIN_VRAM_BYTES);
    if has_8gb_gpu {
        ("rtx3080".to_string(), "local-rtx3080".to_string())
    } else {
        ("laptop-cpu".to_string(), "local-cpu".to_string())
    }
}

#[tauri::command]
pub fn get_app_meta() -> Result<AppMeta, String> {
    let repo_root = find_repo_root();
    let core = core_dir(&repo_root);
    let mutable = mutable_data_dir(&repo_root);
    let (env_path, env_map) = load_active_env_map(&repo_root);
    let env_configured = env_path.is_file();
    let db_path = resolve_configured_path(
        &mutable,
        &env_map,
        "SECPIE_SQLITE_PATH",
        mutable.join("data").join("secpie_local.db"),
    );
    let workspace_root =
        resolve_configured_path(&core, &env_map, "SECPIE_WORKSPACE_ROOT", repo_root.clone());
    let inference_url = env_map.get("SECPIE_INFERENCE_URL").map(String::as_str).unwrap_or(DEFAULT_INFERENCE_URL);
    let embedding_url = env_map.get("SECPIE_EMBEDDING_URL").map(String::as_str).unwrap_or(DEFAULT_EMBEDDING_URL);
    let airgap_urls_valid =
        validate_airgap_url(inference_url).is_ok() && validate_airgap_url(embedding_url).is_ok();
    let airgap_mode = env_map
        .get("SECPIE_AIRGAP_MODE")
        .map(|v| !matches!(v.trim().to_ascii_lowercase().as_str(), "0" | "false" | "no"))
        .unwrap_or(true);
    let (default_profile, active_profile) =
        infer_honest_profiles(env_configured, env_map.get("SECPIE_MODEL_PROFILE"));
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
        default_profile,
        active_profile,
        high_context,
        runtime_mode: "tauri".to_string(),
        workspace_root: strip_windows_verbatim(&workspace_root),
        repo_root: strip_windows_verbatim(&repo_root),
        db_exists: db_path.exists(),
        env_configured,
        secpie_exe_ready: secpie_exe_path(&core).is_file(),
        profiles,
    })
}

fn normalize_gib(bytes: u64) -> f64 {
    let gib = (bytes as f64) / BYTES_PER_GIB;
    if gib.is_finite() && gib >= 0.0 { gib } else { 0.0 }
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
    let cpu_threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    let (total_ram_gb, available_ram_gb) = probe_system_memory_gb();
    let gpu = probe_gpu(&repo_root);
    let mut tools = Vec::with_capacity(MONITORED_TOOLS.len());
    for tool in MONITORED_TOOLS {
        let found = if *tool == "zed" { find_zed_binary() } else { find_binary_in_path(tool) };
        tools.push(ToolStatus {
            name: (*tool).to_string(),
            installed: found.is_some(),
            detail: found
                .map(|p| strip_windows_verbatim(&p))
                .unwrap_or_else(|| "Not installed (optional)".to_string()),
        });
    }
    let recommended_profile = if gpu.vram_total_gb >= 7.8 { "rtx3080" } else { "laptop-cpu" };
    HardwareReport {
        cpu_threads,
        total_ram_gb,
        available_ram_gb,
        gpu_name: gpu.name,
        vram_total_gb: gpu.vram_total_gb,
        vram_used_gb: gpu.vram_used_gb,
        gpu_utilization_pct: gpu.utilization_pct,
        gpu_temperature_c: gpu.temperature_c,
        gpu_source: gpu.source,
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
    let mutable = mutable_data_dir(&repo_root);
    let data_dir = mutable.join("data");
    let models_dir = if is_bundled_core(&repo_root) { mutable.join("models") } else { core.join("models") };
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
        format!("SECPIE_SQLITE_PATH={}", to_forward_slashes(&data_dir.join("secpie_local.db"))),
        format!("SECPIE_WORKSPACE_ROOT={}", to_forward_slashes(&canon_ws)),
        format!("SECPIE_AGENTS_DIR={}", to_forward_slashes(&core.join("agents"))),
        format!("SECPIE_RULES_DIR={}", to_forward_slashes(&core.join("rules"))),
        format!("SECPIE_MODELS_DIR={}", to_forward_slashes(&models_dir)),
        "SECPIE_PIPE_NAME=secpie-local".to_string(),
    ];
    if high_context {
        lines.push("SECPIE_HIGH_CONTEXT=true".to_string());
    }
    let env_path = mutable.join(".env.local");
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
    let core_models = core_dir(&repo_root).join("models");
    let manifest_path = core_models.join("models.manifest.json");
    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed reading '{}': {e}", manifest_path.display()))?;
    let manifest: StudioManifest =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid models.manifest.json: {e}"))?;
    let models_dir = if is_bundled_core(&repo_root) {
        let m = mutable_data_dir(&repo_root).join("models");
        if m.is_dir() { m } else { core_models }
    } else {
        core_models
    };
    Ok(manifest.models.into_iter().map(|entry| verify_single_model(&models_dir, entry)).collect())
}

#[tauri::command]
pub async fn verify_models() -> Result<Vec<ModelVerificationItem>, String> {
    tauri::async_runtime::spawn_blocking(verify_models_sync)
        .await
        .map_err(|e| format!("Model verification task failed: {e}"))?
}

#[tauri::command]
pub async fn run_smoke_scan(
    window: WebviewWindow,
    registry: State<'_, StudioWindowRegistry>,
    workspace_root: String,
) -> Result<TimedScanReport, String> {
    let label = window.label().to_string();
    let requested = if workspace_root.trim().is_empty() {
        None
    } else {
        Some(workspace_root.clone())
    };
    let bound_session = if registry.get(&label).is_some() {
        Some(resolve_bound_workspace(&label, &registry, requested.as_deref(), Path::new("."))?)
    } else {
        None
    };

    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = find_repo_root();
        let core = core_dir(&repo_root);
        let (_env_path, env_map) = load_active_env_map(&repo_root);
        let target = match bound_session {
            Some(sess) => PathBuf::from(sess.workspace_root),
            None => resolve_target_dir(&repo_root, &env_map, &workspace_root)?,
        };
        let rules_dir =
            resolve_configured_path(&core, &env_map, "SECPIE_RULES_DIR", core.join("rules"));
        let start = Instant::now();
        let report = scan_path("local", &target, &rules_dir, &default_packs())
            .map_err(|e| format!("Smoke scan failed: {e}"))?;
        Ok(TimedScanReport {
            report,
            duration_ms: start.elapsed().as_millis() as u64,
        })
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
