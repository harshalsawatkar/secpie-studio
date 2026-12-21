//! Loopback-only Ollama API client, model tag validator, and VRAM swap policy validator.

use crate::validate_airgap_url;
use regex::Regex;
use reqwest::Client;
use secpie_types::{
    ChatMessage, FactoryModelSlots, ModelRuntime, OllamaChatMetrics, OllamaLoadedModel,
    OllamaModelInfo, Result, SecPieError, VramSwapPolicy,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::net::IpAddr;
use std::sync::OnceLock;
use std::time::Duration;

fn tag_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[a-zA-Z0-9._:/-]{1,128}$").ok())
        .as_ref()
}

fn extract_host(url: &str) -> Result<String> {
    let after_scheme = url
        .strip_prefix("http://")
        .or_else(|| url.strip_prefix("https://"))
        .ok_or_else(|| SecPieError::AirGapViolation(format!("Unsupported URL scheme: {url}")))?;
    let authority = after_scheme.split('/').next().unwrap_or("");
    let host = if authority.starts_with('[') {
        authority
            .split(']')
            .next()
            .unwrap_or("")
            .trim_start_matches('[')
            .to_ascii_lowercase()
    } else {
        authority.split(':').next().unwrap_or("").to_ascii_lowercase()
    };
    Ok(host)
}

/// Enforces `validate_airgap_url` AND restricts the endpoint strictly to loopback hosts.
pub fn validate_ollama_loopback_url(url: &str) -> Result<()> {
    validate_airgap_url(url)?;
    let host = extract_host(url)?;
    let is_loopback = host == "localhost"
        || host
            .parse::<IpAddr>()
            .map(|ip| ip.is_loopback())
            .unwrap_or(false);
    if !is_loopback {
        return Err(SecPieError::AirGapViolation(format!(
            "Ollama endpoint '{host}' must be loopback-only (127.0.0.1, localhost, or ::1)."
        )));
    }
    Ok(())
}

/// Validates an Ollama model tag against `^[a-zA-Z0-9._:/-]{1,128}$` and rejects `..`.
pub fn validate_ollama_tag(tag: &str) -> Result<()> {
    let Some(re) = tag_regex() else {
        return Err(SecPieError::InvalidInput(
            "Model tag validator failed to initialize".to_string(),
        ));
    };
    if tag.contains("..") || !re.is_match(tag) {
        return Err(SecPieError::InvalidInput(format!(
            "Invalid Ollama model tag '{tag}': must match ^[a-zA-Z0-9._:/-]{{1,128}}$ without '..'"
        )));
    }
    Ok(())
}

/// Selects VRAM residency policy from total GPU VRAM in GiB.
pub fn compute_vram_swap_policy(vram_total_gb: f64) -> VramSwapPolicy {
    if !vram_total_gb.is_finite() || vram_total_gb < 8.0 {
        VramSwapPolicy::CpuOnly
    } else if vram_total_gb < 16.0 {
        VramSwapPolicy::SequentialSwap
    } else {
        VramSwapPolicy::ConcurrentResident
    }
}

/// Validates dual-model slot configuration and computes the active `VramSwapPolicy`.
pub fn validate_factory_slots(
    slots: &FactoryModelSlots,
    vram_total_gb: f64,
) -> Result<VramSwapPolicy> {
    validate_ollama_loopback_url(&slots.base_url)?;
    let models = [
        ("codingModel", slots.coding_model.trim()),
        ("reviewerModel", slots.reviewer_model.trim()),
        ("approverModel", slots.approver_model.trim()),
        ("embeddingModel", slots.embedding_model.trim()),
    ];
    for (slot_name, model) in models {
        if model.is_empty() {
            return Err(SecPieError::InvalidInput(format!(
                "Factory model slot '{slot_name}' must not be empty."
            )));
        }
        if slots.runtime == ModelRuntime::Ollama {
            validate_ollama_tag(model)?;
        }
    }
    if !slots.allow_same_model_override
        && slots
            .approver_model
            .trim()
            .eq_ignore_ascii_case(slots.coding_model.trim())
    {
        return Err(SecPieError::InvalidInput(
            "Approver model must differ from coding model unless allowSameModelOverride is enabled."
                .to_string(),
        ));
    }
    Ok(compute_vram_swap_policy(vram_total_gb))
}

#[derive(Debug, Deserialize)]
struct RawVersionResp {
    version: String,
}

#[derive(Debug, Deserialize)]
struct RawTagsResp {
    #[serde(default)]
    models: Vec<RawTagModel>,
}

#[derive(Debug, Deserialize)]
struct RawTagModel {
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    digest: String,
    #[serde(default)]
    modified_at: String,
    #[serde(default)]
    details: Option<RawTagDetails>,
}

#[derive(Debug, Deserialize)]
struct RawTagDetails {
    family: Option<String>,
    parameter_size: Option<String>,
    quantization_level: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawPsResp {
    #[serde(default)]
    models: Vec<RawPsModel>,
}

#[derive(Debug, Deserialize)]
struct RawPsModel {
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    size_vram: u64,
    #[serde(default)]
    expires_at: String,
}

fn normalize_ollama_base(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    trimmed.strip_suffix("/v1").unwrap_or(trimmed).to_string()
}

fn is_matching_model(loaded_name: &str, requested: &str) -> bool {
    loaded_name == requested
        || (!requested.contains(':') && loaded_name == format!("{requested}:latest"))
}

fn extract_chat_metrics(val: &Value) -> OllamaChatMetrics {
    let prompt_eval_ns = val
        .get("prompt_eval_duration")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let load_ns = val.get("load_duration").and_then(Value::as_u64).unwrap_or(0);
    let eval_ns = val.get("eval_duration").and_then(Value::as_u64).unwrap_or(0);
    let prompt_tokens = val
        .get("prompt_eval_count")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let completion_tokens = val.get("eval_count").and_then(Value::as_u64).unwrap_or(0);
    let tokens_per_sec = if eval_ns > 0 {
        (completion_tokens as f64) / (eval_ns as f64 / 1_000_000_000.0)
    } else {
        0.0
    };
    OllamaChatMetrics {
        ttft_ms: prompt_eval_ns / 1_000_000,
        tokens_per_sec,
        prompt_tokens,
        completion_tokens,
        load_duration_ms: load_ns / 1_000_000,
    }
}

/// Loopback-only Ollama HTTP client (`no_proxy`, zero external egress).
#[derive(Clone)]
pub struct OllamaClient {
    http: Client,
    base_url: String,
}

impl OllamaClient {
    pub fn new(base_url: impl Into<String>) -> Result<Self> {
        let raw = base_url.into();
        validate_ollama_loopback_url(&raw)?;
        let http = Client::builder()
            .timeout(Duration::from_secs(120))
            .no_proxy()
            .build()
            .map_err(|e| SecPieError::Inference(format!("Ollama HTTP client build failed: {e}")))?;
        Ok(Self {
            http,
            base_url: normalize_ollama_base(&raw),
        })
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub async fn version(&self) -> Result<String> {
        let url = format!("{}/api/version", self.base_url);
        let resp = self
            .http
            .get(&url)
            .timeout(Duration::from_secs(5))
            .send()
            .await
            .map_err(|e| SecPieError::Inference(format!("Ollama /api/version failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(SecPieError::Inference(format!(
                "Ollama /api/version returned {}",
                resp.status()
            )));
        }
        let parsed: RawVersionResp = resp
            .json()
            .await
            .map_err(|e| SecPieError::Inference(format!("Invalid /api/version JSON: {e}")))?;
        Ok(parsed.version)
    }

    pub async fn list_tags(&self) -> Result<Vec<OllamaModelInfo>> {
        let url = format!("{}/api/tags", self.base_url);
        let resp = self
            .http
            .get(&url)
            .timeout(Duration::from_secs(5))
            .send()
            .await
            .map_err(|e| SecPieError::Inference(format!("Ollama /api/tags failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(SecPieError::Inference(format!(
                "Ollama /api/tags returned {}",
                resp.status()
            )));
        }
        let parsed: RawTagsResp = resp
            .json()
            .await
            .map_err(|e| SecPieError::Inference(format!("Invalid /api/tags JSON: {e}")))?;
        Ok(parsed
            .models
            .into_iter()
            .map(|m| {
                let d = m.details;
                OllamaModelInfo {
                    name: m.name,
                    size_bytes: m.size,
                    digest: m.digest,
                    modified_at: m.modified_at,
                    family: d.as_ref().and_then(|x| x.family.clone()),
                    parameter_size: d.as_ref().and_then(|x| x.parameter_size.clone()),
                    quantization_level: d.and_then(|x| x.quantization_level),
                }
            })
            .collect())
    }

    pub async fn list_ps(&self) -> Result<Vec<OllamaLoadedModel>> {
        let url = format!("{}/api/ps", self.base_url);
        let resp = self
            .http
            .get(&url)
            .timeout(Duration::from_secs(5))
            .send()
            .await
            .map_err(|e| SecPieError::Inference(format!("Ollama /api/ps failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(SecPieError::Inference(format!(
                "Ollama /api/ps returned {}",
                resp.status()
            )));
        }
        let parsed: RawPsResp = resp
            .json()
            .await
            .map_err(|e| SecPieError::Inference(format!("Invalid /api/ps JSON: {e}")))?;
        Ok(parsed
            .models
            .into_iter()
            .map(|m| OllamaLoadedModel {
                name: m.name,
                size_bytes: m.size,
                size_vram_bytes: m.size_vram,
                expires_at: m.expires_at,
            })
            .collect())
    }

    pub async fn chat_with_metrics(
        &self,
        model: &str,
        messages: &[ChatMessage],
        keep_alive: Option<&str>,
        num_ctx: u32,
    ) -> Result<(String, OllamaChatMetrics)> {
        validate_ollama_tag(model)?;
        let mut body = json!({
            "model": model,
            "messages": messages,
            "stream": false,
            "options": { "num_ctx": num_ctx },
        });
        if let Some(ka) = keep_alive {
            body["keep_alive"] = if ka == "0" { json!(0) } else { json!(ka) };
        }

        let url = format!("{}/api/chat", self.base_url);
        let resp = self
            .http
            .post(&url)
            .json(&body)
            .send()
            .await
            .map_err(|e| SecPieError::Inference(format!("Ollama /api/chat failed: {e}")))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(SecPieError::Inference(format!(
                "Ollama /api/chat returned {status}: {text}"
            )));
        }
        let val: Value = resp
            .json()
            .await
            .map_err(|e| SecPieError::Inference(format!("Invalid /api/chat JSON: {e}")))?;
        let text = val
            .get("message")
            .and_then(|m| m.get("content"))
            .and_then(Value::as_str)
            .ok_or_else(|| SecPieError::Inference("Missing message.content in /api/chat".into()))?
            .to_string();
        Ok((text, extract_chat_metrics(&val)))
    }

    /// Evicts `model` from VRAM (`keep_alive: 0`) and polls `/api/ps` up to 3s until `size_vram == 0`.
    pub async fn unload_model(&self, model: &str) -> Result<()> {
        validate_ollama_tag(model)?;
        let url = format!("{}/api/chat", self.base_url);
        let body = json!({
            "model": model,
            "messages": [],
            "stream": false,
            "keep_alive": 0,
        });
        let resp = self
            .http
            .post(&url)
            .timeout(Duration::from_secs(10))
            .json(&body)
            .send()
            .await
            .map_err(|e| SecPieError::Inference(format!("Ollama unload failed: {e}")))?;
        if !resp.status().is_success() {
            return Err(SecPieError::Inference(format!(
                "Ollama unload returned {}",
                resp.status()
            )));
        }

        let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
        loop {
            let loaded = self.list_ps().await?;
            let in_vram = loaded
                .iter()
                .any(|m| is_matching_model(&m.name, model) && m.size_vram_bytes > 0);
            if !in_vram {
                return Ok(());
            }
            if tokio::time::Instant::now() >= deadline {
                return Err(SecPieError::Inference(format!(
                    "Timed out waiting for Ollama to evict '{model}' from VRAM"
                )));
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    include!("ollama_tests.rs");
}
