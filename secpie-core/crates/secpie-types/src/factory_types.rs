//! Types for dual-model Ollama slots, VRAM swap policy, and inference metrics.

use crate::ModelRuntime;
use serde::{Deserialize, Serialize};

fn default_factory_num_ctx() -> u32 {
    16384
}

/// Strategy for loading Coding, Reviewer, and Approver models within GPU VRAM limits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VramSwapPolicy {
    SequentialSwap,
    ConcurrentResident,
    CpuOnly,
}

/// Role-separated model slot configuration for local Software Factory pipelines.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FactoryModelSlots {
    pub runtime: ModelRuntime,
    pub base_url: String,
    pub coding_model: String,
    pub reviewer_model: String,
    pub approver_model: String,
    pub embedding_model: String,
    pub swap_policy: VramSwapPolicy,
    #[serde(default)]
    pub allow_same_model_override: bool,
    #[serde(default = "default_factory_num_ctx")]
    pub num_ctx: u32,
}

impl Default for FactoryModelSlots {
    fn default() -> Self {
        Self {
            runtime: ModelRuntime::Ollama,
            base_url: "http://127.0.0.1:11434".to_string(),
            coding_model: "qwen2.5-coder:7b".to_string(),
            reviewer_model: "deepseek-r1:8b".to_string(),
            approver_model: "qwen3:8b".to_string(),
            embedding_model: "qwen3-embedding:0.6b".to_string(),
            swap_policy: VramSwapPolicy::SequentialSwap,
            allow_same_model_override: false,
            num_ctx: default_factory_num_ctx(),
        }
    }
}

/// Installed local Ollama model metadata from `GET /api/tags`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaModelInfo {
    pub name: String,
    #[serde(default)]
    pub size_bytes: u64,
    #[serde(default)]
    pub digest: String,
    #[serde(default)]
    pub modified_at: String,
    #[serde(default)]
    pub family: Option<String>,
    #[serde(default)]
    pub parameter_size: Option<String>,
    #[serde(default)]
    pub quantization_level: Option<String>,
}

/// Currently loaded Ollama model from `GET /api/ps`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaLoadedModel {
    pub name: String,
    #[serde(default)]
    pub size_bytes: u64,
    #[serde(default)]
    pub size_vram_bytes: u64,
    #[serde(default)]
    pub expires_at: String,
}

/// Runtime availability and model inventory snapshot for local Ollama.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaStatus {
    pub installed: bool,
    pub binary_path: Option<String>,
    pub running: bool,
    pub base_url: String,
    pub version: Option<String>,
    pub installed_models: Vec<OllamaModelInfo>,
    pub loaded_models: Vec<OllamaLoadedModel>,
    pub error: Option<String>,
}

/// Per-call performance metrics extracted from Ollama `/api/chat` nanosecond counters.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaChatMetrics {
    pub ttft_ms: u64,
    pub tokens_per_sec: f64,
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    pub load_duration_ms: u64,
}
