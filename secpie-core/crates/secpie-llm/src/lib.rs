#![forbid(unsafe_code)]
//! Air-gapped OpenAI-compatible inference & embedding client (`llama-server` primary,
//! optional Ollama fallback, and enterprise vLLM profile parity).

pub mod ollama;

use reqwest::Client;
use secpie_types::{ChatMessage, ModelProfile, ModelRuntime, Result, SecPieError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::net::IpAddr;
use std::path::Path;
use std::time::Duration;

const PRIVATE_HOSTNAMES: &[&str] = &["localhost", "vllm", "vllm-efficiency", "vllm-nonchinese"];

/// Validates that an endpoint strictly targets loopback, private RFC1918/ULA IPs,
/// or approved internal hostnames. Rejects URLs containing userinfo (`@`).
pub fn validate_airgap_url(url: &str) -> Result<()> {
    let after_scheme = url
        .strip_prefix("http://")
        .or_else(|| url.strip_prefix("https://"))
        .ok_or_else(|| SecPieError::AirGapViolation(format!("Unsupported URL scheme: {url}")))?;

    let authority = after_scheme.split('/').next().unwrap_or("");
    if authority.contains('@') {
        return Err(SecPieError::AirGapViolation(format!(
            "Userinfo authority ('@') rejected in inference URL: {url}"
        )));
    }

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

    if PRIVATE_HOSTNAMES.contains(&host.as_str())
        || host.ends_with(".internal")
        || host.ends_with(".local")
    {
        return Ok(());
    }

    if let Ok(ip) = host.parse::<IpAddr>() {
        let allowed = match ip {
            IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
            IpAddr::V6(v6) => {
                v6.is_loopback() || (v6.segments()[0] & 0xfe00) == 0xfc00
            }
        };
        if allowed {
            return Ok(());
        }
    }

    Err(SecPieError::AirGapViolation(format!(
        "External host '{host}' blocked for local inference."
    )))
}

/// Streams a `.gguf` file through SHA-256 and verifies it against the pinned manifest digest.
pub fn verify_sha256(path: &Path, expected_hex: &str) -> Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let actual = hex::encode(hasher.finalize());
    let expected = expected_hex.trim().to_ascii_lowercase();
    if expected.starts_with("replace_with_") {
        return Err(SecPieError::SecurityViolation(format!(
            "Manifest SHA-256 placeholder not yet populated for '{}' (computed: {actual})",
            path.display()
        )));
    }
    if actual != expected {
        return Err(SecPieError::SecurityViolation(format!(
            "SHA-256 mismatch for '{}': expected {expected}, got {actual}",
            path.display()
        )));
    }
    Ok(actual)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelManifest {
    pub schema_version: u32,
    pub models: Vec<ManifestEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManifestEntry {
    pub id: String,
    pub profile: String,
    pub filename: String,
    pub license: String,
    pub quantization: String,
    pub sha256: String,
}

#[derive(Clone)]
pub struct LlmClient {
    http: Client,
    inference_url: String,
    embedding_url: String,
    api_key: Option<String>,
    airgap_mode: bool,
    runtime: Option<ModelRuntime>,
}

impl LlmClient {
    pub fn new(
        inference_url: String,
        embedding_url: String,
        api_key: Option<String>,
        airgap_mode: bool,
    ) -> Result<Self> {
        if airgap_mode {
            validate_airgap_url(&inference_url)?;
            validate_airgap_url(&embedding_url)?;
        }
        let http = Client::builder()
            .timeout(Duration::from_secs(120))
            .no_proxy()
            .build()
            .map_err(|e| SecPieError::Inference(format!("HTTP client build failed: {e}")))?;
        Ok(Self {
            http,
            inference_url: inference_url.trim_end_matches('/').to_string(),
            embedding_url: embedding_url.trim_end_matches('/').to_string(),
            api_key,
            airgap_mode,
            runtime: None,
        })
    }

    pub fn with_runtime(mut self, runtime: ModelRuntime) -> Self {
        self.runtime = Some(runtime);
        self
    }

    pub fn load_api_key(path: Option<&Path>) -> Result<Option<String>> {
        let Some(p) = path else {
            return Ok(None);
        };
        if !p.exists() {
            return Ok(None);
        }
        let content = std::fs::read_to_string(p)?;
        let key = content
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty() && !l.starts_with('#'))
            .map(ToString::to_string);
        Ok(key)
    }

    pub async fn chat_completions(
        &self,
        profile: &ModelProfile,
        messages: &[ChatMessage],
        temperature: f32,
        max_tokens: u32,
    ) -> Result<Value> {
        let mut body = json!({
            "model": profile.reasoning_model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        });
        if profile.runtime == ModelRuntime::Ollama {
            body["options"] = json!({ "num_ctx": profile.ctx_size });
        }

        let mut req = self
            .http
            .post(format!("{}/chat/completions", self.inference_url))
            .json(&body);
        if let Some(key) = &self.api_key {
            req = req.bearer_auth(key);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| SecPieError::Inference(format!("Local inference request failed: {e}")))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(SecPieError::Inference(format!(
                "Inference server returned {status}: {text}"
            )));
        }
        resp.json::<Value>()
            .await
            .map_err(|e| SecPieError::Inference(format!("Invalid JSON from inference server: {e}")))
    }

    pub async fn embed(&self, profile: &ModelProfile, text: &str) -> Result<Vec<f32>> {
        let (url, body) = match profile.runtime {
            ModelRuntime::Ollama => (
                format!("{}/api/embed", self.embedding_url.trim_end_matches("/v1")),
                json!({ "model": profile.embedding_model, "input": text }),
            ),
            _ => (
                format!("{}/embeddings", self.embedding_url),
                json!({ "model": profile.embedding_model, "input": text }),
            ),
        };

        if self.airgap_mode {
            validate_airgap_url(&url)?;
        }

        let mut req = self.http.post(&url).json(&body);
        if let Some(key) = &self.api_key {
            req = req.bearer_auth(key);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| SecPieError::Inference(format!("Embedding server error: {e}")))?;
        if !resp.status().is_success() {
            return Err(SecPieError::Inference(format!(
                "Embedding server returned {}",
                resp.status()
            )));
        }
        let val: Value = resp
            .json()
            .await
            .map_err(|e| SecPieError::Inference(format!("Invalid embedding JSON: {e}")))?;

        // OpenAI/llama-server shape: data[0].embedding; Ollama shape: embeddings[0]
        let arr = val
            .get("data")
            .and_then(|d| d.get(0))
            .and_then(|o| o.get("embedding"))
            .or_else(|| val.get("embeddings").and_then(|e| e.get(0)))
            .and_then(Value::as_array)
            .ok_or_else(|| SecPieError::Inference("Missing embedding vector in response".into()))?;

        Ok(arr
            .iter()
            .filter_map(Value::as_f64)
            .map(|f| f as f32)
            .collect())
    }

    pub async fn health_probe_for(&self, runtime: ModelRuntime) -> Value {
        let base = self.inference_url.trim_end_matches("/v1");
        let health_url = match runtime {
            ModelRuntime::Ollama => format!("{base}/api/version"),
            _ => format!("{base}/health"),
        };
        let mut req = self.http.get(&health_url).timeout(Duration::from_secs(3));
        if let Some(key) = &self.api_key {
            req = req.bearer_auth(key);
        }
        match req.send().await {
            Ok(resp) => json!({
                "reachable": resp.status().is_success(),
                "status_code": resp.status().as_u16(),
                "url": health_url,
            }),
            Err(e) => json!({
                "reachable": false,
                "error": e.to_string(),
                "url": health_url,
            }),
        }
    }

    pub async fn health_probe(&self) -> Value {
        let inferred = self.runtime.unwrap_or_else(|| {
            if self.inference_url.contains(":11434") {
                ModelRuntime::Ollama
            } else {
                ModelRuntime::LlamaServer
            }
        });
        self.health_probe_for(inferred).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn airgap_blocks_external_and_userinfo_urls() {
        assert!(validate_airgap_url("http://127.0.0.1:8081/v1").is_ok());
        assert!(validate_airgap_url("http://localhost:11434/v1").is_ok());
        assert!(validate_airgap_url("http://[::1]:8081/v1").is_ok());
        assert!(validate_airgap_url("http://vllm:8000/v1").is_ok());
        assert!(validate_airgap_url("https://api.openai.com/v1").is_err());
        assert!(validate_airgap_url("http://127.0.0.1@evil.com/v1").is_err());
    }

    #[test]
    fn sha256_verification_catches_mismatch() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("model.gguf");
        std::fs::write(&path, b"secpie-test-weights").unwrap();
        let mut hasher = Sha256::new();
        hasher.update(b"secpie-test-weights");
        let good = hex::encode(hasher.finalize());
        assert!(verify_sha256(&path, &good).is_ok());
        assert!(verify_sha256(&path, "0000").is_err());
        assert!(verify_sha256(&path, "REPLACE_WITH_VERIFIED_SHA256").is_err());
    }
}
