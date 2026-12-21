use crate::fs_utils::atomic_write_text;
use crate::gpu_probe::probe_gpu;
use crate::helpers::{
    find_binary_in_path, find_repo_root, load_active_env_map, mutable_data_dir,
    strip_windows_verbatim, DEFAULT_OLLAMA_URL,
};
use crate::studio_state::{load_studio_prefs_sync, save_studio_prefs_sync};
use reqwest::Client;
use secpie_llm::ollama::{
    validate_factory_slots, validate_ollama_loopback_url, validate_ollama_tag, OllamaClient,
};
use secpie_types::{FactoryModelSlots, ModelRuntime, OllamaStatus, VramSwapPolicy};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaPullProgress {
    pub model_tag: String,
    pub status: String,
    pub completed_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaPullResult {
    pub ok: bool,
    pub model_tag: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveModelSlotsResult {
    pub slots: FactoryModelSlots,
    pub swap_policy: VramSwapPolicy,
    pub approver_separation: String,
    pub env_file_path: String,
}

pub fn find_ollama_binary() -> Option<PathBuf> {
    if let Some(found) = find_binary_in_path("ollama") {
        return Some(found);
    }
    if cfg!(windows) {
        let mut candidates = Vec::new();
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(PathBuf::from(local).join("Programs").join("Ollama").join("ollama.exe"));
        }
        candidates.push(PathBuf::from(r"C:\Program Files\Ollama\ollama.exe"));
        for candidate in candidates {
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

#[tauri::command]
pub async fn get_ollama_status(base_url: Option<String>) -> Result<OllamaStatus, String> {
    let raw_url = base_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_OLLAMA_URL)
        .to_string();
    let binary = find_ollama_binary();
    let installed = binary.is_some();
    let binary_path = binary.map(|p| strip_windows_verbatim(&p));

    let client = OllamaClient::new(raw_url.clone()).map_err(|e| e.to_string())?;
    let normalized_url = client.base_url().to_string();

    match client.version().await {
        Ok(ver) => {
            let installed_models = client.list_tags().await.unwrap_or_default();
            let loaded_models = client.list_ps().await.unwrap_or_default();
            Ok(OllamaStatus {
                installed,
                binary_path,
                running: true,
                base_url: normalized_url,
                version: Some(ver),
                installed_models,
                loaded_models,
                error: None,
            })
        }
        Err(err) => Ok(OllamaStatus {
            installed,
            binary_path,
            running: false,
            base_url: normalized_url,
            version: None,
            installed_models: Vec::new(),
            loaded_models: Vec::new(),
            error: Some(err.to_string()),
        }),
    }
}

fn emit_pull_line(app: &AppHandle, model_tag: &str, line: &str) -> Result<Option<String>, String> {
    let val: Value = serde_json::from_str(line)
        .map_err(|e| format!("Invalid Ollama pull stream line: {e}"))?;
    if let Some(err) = val.get("error").and_then(Value::as_str) {
        return Err(format!("Ollama pull error: {err}"));
    }
    let status = val
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or("pulling")
        .to_string();
    let completed = val.get("completed").and_then(Value::as_u64).unwrap_or(0);
    let total = val.get("total").and_then(Value::as_u64).unwrap_or(0);
    let percent = if total > 0 {
        ((completed as f64 / total as f64) * 100.0).clamp(0.0, 100.0)
    } else if status == "success" {
        100.0
    } else {
        0.0
    };
    let done = status == "success";
    let payload = OllamaPullProgress {
        model_tag: model_tag.to_string(),
        status: status.clone(),
        completed_bytes: completed,
        total_bytes: total,
        percent,
        done,
    };
    let _ = app.emit("ollama:pull-progress", &payload);
    Ok(Some(status))
}

#[tauri::command]
pub async fn pull_ollama_model(
    app: AppHandle,
    base_url: Option<String>,
    model_tag: String,
) -> Result<OllamaPullResult, String> {
    let raw_url = base_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_OLLAMA_URL);
    validate_ollama_loopback_url(raw_url).map_err(|e| e.to_string())?;
    let trimmed_tag = model_tag.trim().to_string();
    validate_ollama_tag(&trimmed_tag).map_err(|e| e.to_string())?;

    let base = raw_url.trim_end_matches('/').strip_suffix("/v1").unwrap_or(raw_url.trim_end_matches('/'));
    let pull_url = format!("{base}/api/pull");
    let client = Client::builder()
        .timeout(Duration::from_secs(1800))
        .no_proxy()
        .build()
        .map_err(|e| format!("Failed building Ollama HTTP client: {e}"))?;

    let mut resp = client
        .post(&pull_url)
        .json(&json!({ "name": trimmed_tag, "stream": true }))
        .send()
        .await
        .map_err(|e| format!("Ollama /api/pull request failed: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Ollama /api/pull returned {code}: {body}"));
    }

    let mut buffer = String::new();
    let mut last_status = "pulling".to_string();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Failed reading Ollama pull stream: {e}"))?
    {
        buffer.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(idx) = buffer.find('\n') {
            let line = buffer[..idx].trim().to_string();
            buffer.drain(..=idx);
            if !line.is_empty() {
                if let Some(st) = emit_pull_line(&app, &trimmed_tag, &line)? {
                    last_status = st;
                }
            }
        }
    }
    if !buffer.trim().is_empty() {
        if let Some(st) = emit_pull_line(&app, &trimmed_tag, buffer.trim())? {
            last_status = st;
        }
    }
    Ok(OllamaPullResult {
        ok: true,
        model_tag: trimmed_tag,
        status: last_status,
    })
}

#[tauri::command]
pub async fn unload_ollama_model(
    base_url: Option<String>,
    model_tag: String,
) -> Result<(), String> {
    let raw_url = base_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_OLLAMA_URL);
    let client = OllamaClient::new(raw_url).map_err(|e| e.to_string())?;
    client
        .unload_model(model_tag.trim())
        .await
        .map_err(|e| e.to_string())
}

fn format_swap_policy(policy: VramSwapPolicy) -> &'static str {
    match policy {
        VramSwapPolicy::SequentialSwap => "sequentialSwap",
        VramSwapPolicy::ConcurrentResident => "concurrentResident",
        VramSwapPolicy::CpuOnly => "cpuOnly",
    }
}

fn upsert_env_slots(
    env_map: &mut BTreeMap<String, String>,
    slots: &FactoryModelSlots,
    policy: VramSwapPolicy,
) {
    let profile = match (slots.runtime, policy) {
        (ModelRuntime::Ollama, VramSwapPolicy::CpuOnly) => "ollama-cpu",
        (ModelRuntime::Ollama, _) => "ollama-rtx3080",
        (ModelRuntime::LlamaServer, VramSwapPolicy::CpuOnly) => "local-cpu",
        (ModelRuntime::LlamaServer, _) => "local-rtx3080",
        (ModelRuntime::Vllm, _) => "efficiency",
    };
    let clean_base = slots.base_url.trim().trim_end_matches('/');
    let inference_url = if clean_base.ends_with("/v1") {
        clean_base.to_string()
    } else {
        format!("{clean_base}/v1")
    };
    env_map.entry("SECPIE_ENV".into()).or_insert_with(|| "local".into());
    env_map.entry("SECPIE_AIRGAP_MODE".into()).or_insert_with(|| "true".into());
    env_map.insert("SECPIE_MODEL_PROFILE".into(), profile.into());
    env_map.insert("SECPIE_INFERENCE_URL".into(), inference_url);
    env_map.insert("SECPIE_CODING_MODEL".into(), slots.coding_model.trim().into());
    env_map.insert("SECPIE_REVIEWER_MODEL".into(), slots.reviewer_model.trim().into());
    env_map.insert("SECPIE_APPROVER_MODEL".into(), slots.approver_model.trim().into());
    env_map.insert("SECPIE_EMBEDDING_MODEL".into(), slots.embedding_model.trim().into());
    env_map.insert("SECPIE_VRAM_SWAP_POLICY".into(), format_swap_policy(policy).into());
}

#[tauri::command]
pub async fn save_model_slots(
    _app: AppHandle,
    mut slots: FactoryModelSlots,
) -> Result<SaveModelSlotsResult, String> {
    let repo_root = find_repo_root();
    let vram_total_gb = tauri::async_runtime::spawn_blocking({
        let root = repo_root.clone();
        move || probe_gpu(&root).vram_total_gb
    })
    .await
    .map_err(|e| format!("GPU probe failed: {e}"))?;

    let policy = validate_factory_slots(&slots, vram_total_gb).map_err(|e| e.to_string())?;
    slots.swap_policy = policy;

    let mut prefs = load_studio_prefs_sync();
    prefs.model_slots = Some(
        serde_json::to_value(&slots)
            .map_err(|e| format!("Failed serializing model slots: {e}"))?,
    );
    save_studio_prefs_sync(prefs)?;

    let (_existing_path, mut env_map) = load_active_env_map(&repo_root);
    upsert_env_slots(&mut env_map, &slots, policy);
    let env_path = mutable_data_dir(&repo_root).join(".env.local");
    let rendered = env_map
        .iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("\n")
        + "\n";
    atomic_write_text(&env_path, &rendered)?;

    let same_approver = slots
        .approver_model
        .trim()
        .eq_ignore_ascii_case(slots.coding_model.trim());
    let approver_separation = if same_approver {
        "prompt_only"
    } else {
        "distinct_model"
    };

    Ok(SaveModelSlotsResult {
        slots,
        swap_policy: policy,
        approver_separation: approver_separation.to_string(),
        env_file_path: strip_windows_verbatim(&env_path),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_loopback_and_distinct_approver_on_slots() {
        let mut bad_url = FactoryModelSlots::default();
        bad_url.base_url = "https://api.openai.com".to_string();
        assert!(validate_factory_slots(&bad_url, 10.0).is_err());

        let mut same_approver = FactoryModelSlots::default();
        same_approver.approver_model = same_approver.coding_model.clone();
        assert!(validate_factory_slots(&same_approver, 10.0).is_err());

        same_approver.allow_same_model_override = true;
        assert_eq!(
            validate_factory_slots(&same_approver, 10.0).ok(),
            Some(VramSwapPolicy::SequentialSwap)
        );
    }
}
