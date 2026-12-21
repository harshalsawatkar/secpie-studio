//! Model profile catalog and environment-driven gateway configuration.

use crate::{Result, Role, SecPieError};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ModelRuntime {
    LlamaServer,
    Ollama,
    Vllm,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelProfile {
    pub profile_id: String,
    pub runtime: ModelRuntime,
    pub reasoning_model: String,
    pub fim_model: String,
    pub embedding_model: String,
    pub origin_policy: String,
    pub ctx_size: u32,
    pub cache_type_k: String,
    pub cache_type_v: String,
}

#[allow(clippy::too_many_arguments)]
fn build_profile(
    profile_id: &str,
    runtime: ModelRuntime,
    reasoning_model: &str,
    fim_model: &str,
    embedding_model: &str,
    origin_policy: &str,
    ctx_size: u32,
    kv_cache: &str,
) -> ModelProfile {
    ModelProfile {
        profile_id: profile_id.to_string(),
        runtime,
        reasoning_model: reasoning_model.to_string(),
        fim_model: fim_model.to_string(),
        embedding_model: embedding_model.to_string(),
        origin_policy: origin_policy.to_string(),
        ctx_size,
        cache_type_k: kv_cache.to_string(),
        cache_type_v: kv_cache.to_string(),
    }
}

pub fn model_profiles() -> BTreeMap<String, ModelProfile> {
    let profiles = [
        build_profile(
            "local-rtx3080",
            ModelRuntime::LlamaServer,
            "Qwen3.5-9B-Q4_K_M.gguf",
            "Qwen3.5-4B-Q4_K_M.gguf",
            "Qwen3-Embedding-0.6B-Q8_0.gguf",
            "open_weight_apache2",
            16384,
            "q8_0",
        ),
        build_profile(
            "local-cpu",
            ModelRuntime::LlamaServer,
            "Qwen3.5-4B-Q4_K_M.gguf",
            "Qwen3.5-4B-Q4_K_M.gguf",
            "Qwen3-Embedding-0.6B-Q8_0.gguf",
            "open_weight_apache2",
            8192,
            "q8_0",
        ),
        build_profile(
            "ollama-rtx3080",
            ModelRuntime::Ollama,
            "qwen3.5:9b",
            "qwen3.5:4b",
            "qwen3-embedding:0.6b",
            "open_weight_apache2",
            16384,
            "q8_0",
        ),
        build_profile(
            "ollama-cpu",
            ModelRuntime::Ollama,
            "qwen3.5:4b",
            "qwen3.5:4b",
            "qwen3-embedding:0.6b",
            "open_weight_apache2",
            8192,
            "q8_0",
        ),
        // Preserved enterprise vLLM profiles from ADR-02
        build_profile(
            "efficiency",
            ModelRuntime::Vllm,
            "Qwen/Qwen3.6-35B-A3B",
            "Qwen/Qwen3-Coder-30B-A3B-Instruct",
            "Qwen/Qwen3-Embedding-0.6B",
            "open_weight_apache2",
            65536,
            "fp8",
        ),
        build_profile(
            "nonchinese",
            ModelRuntime::Vllm,
            "mistralai/Devstral-Small-2-24B-Instruct-2512",
            "mistralai/Devstral-Small-2-24B-Instruct-2512",
            "nomic-ai/nomic-embed-code",
            "non_chinese_apache2",
            65536,
            "fp8",
        ),
    ];
    profiles
        .into_iter()
        .map(|p| (p.profile_id.clone(), p))
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GatewayConfig {
    pub env: String,
    pub airgap_mode: bool,
    pub model_profile: String,
    pub inference_url: String,
    pub embedding_url: String,
    pub api_key_file: Option<PathBuf>,
    pub sqlite_path: Option<PathBuf>,
    pub workspace_root: PathBuf,
    pub agents_dir: PathBuf,
    pub rules_dir: PathBuf,
    pub pipe_name: String,
    pub session_token: Option<String>,
    pub default_repo_acls: BTreeMap<String, Vec<String>>,
    pub local_default_user: String,
    pub local_default_role: Role,
}

impl Default for GatewayConfig {
    fn default() -> Self {
        let mut acls = BTreeMap::new();
        acls.insert(
            "payments-core".to_string(),
            vec!["eng-payments".to_string(), "appsec".to_string(), "platform".to_string()],
        );
        acls.insert(
            "patient-portal".to_string(),
            vec!["eng-health".to_string(), "appsec".to_string(), "platform".to_string()],
        );
        Self {
            env: "local".to_string(),
            airgap_mode: true,
            model_profile: "local-rtx3080".to_string(),
            inference_url: "http://127.0.0.1:8081/v1".to_string(),
            embedding_url: "http://127.0.0.1:8082/v1".to_string(),
            api_key_file: None,
            sqlite_path: None,
            workspace_root: PathBuf::from("."),
            agents_dir: PathBuf::from("./agents"),
            rules_dir: PathBuf::from("./rules"),
            pipe_name: "secpie-local".to_string(),
            session_token: None,
            default_repo_acls: acls,
            local_default_user: "local-dev".to_string(),
            local_default_role: Role::Admin,
        }
    }
}

fn env_nonempty(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

impl GatewayConfig {
    pub fn from_env() -> Self {
        let mut cfg = Self::default();
        if let Some(v) = env_nonempty("SECPIE_ENV") {
            cfg.env = v.to_ascii_lowercase();
        }
        if let Some(v) = env_nonempty("SECPIE_AIRGAP_MODE") {
            cfg.airgap_mode = !matches!(v.to_ascii_lowercase().as_str(), "0" | "false" | "no");
        }
        if let Some(v) = env_nonempty("SECPIE_MODEL_PROFILE") {
            cfg.model_profile = v;
        }
        if let Some(v) = env_nonempty("SECPIE_INFERENCE_URL") {
            cfg.inference_url = v;
        }
        if let Some(v) = env_nonempty("SECPIE_EMBEDDING_URL") {
            cfg.embedding_url = v;
        }
        if let Some(v) = env_nonempty("SECPIE_API_KEY_FILE") {
            cfg.api_key_file = Some(PathBuf::from(v));
        }
        if let Some(v) = env_nonempty("SECPIE_SQLITE_PATH") {
            cfg.sqlite_path = Some(PathBuf::from(v));
        }
        if let Some(v) = env_nonempty("SECPIE_WORKSPACE_ROOT") {
            cfg.workspace_root = PathBuf::from(v);
        }
        if let Some(v) = env_nonempty("SECPIE_AGENTS_DIR") {
            cfg.agents_dir = PathBuf::from(v);
        }
        if let Some(v) = env_nonempty("SECPIE_RULES_DIR") {
            cfg.rules_dir = PathBuf::from(v);
        }
        if let Some(v) = env_nonempty("SECPIE_PIPE_NAME") {
            cfg.pipe_name = v;
        }
        if let Some(v) = env_nonempty("SECPIE_SESSION_TOKEN") {
            cfg.session_token = Some(v);
        }
        cfg
    }

    pub fn active_profile(&self) -> Result<ModelProfile> {
        model_profiles().remove(&self.model_profile).ok_or_else(|| {
            SecPieError::InvalidInput(format!("Unknown model profile '{}'", self.model_profile))
        })
    }
}
