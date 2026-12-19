#![forbid(unsafe_code)]

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Error)]
pub enum SecPieError {
    #[error("air-gap violation: {0}")]
    AirGapViolation(String),
    #[error("security violation: {0}")]
    SecurityViolation(String),
    #[error("unauthorized: {0}")]
    Unauthorized(String),
    #[error("forbidden: {0}")]
    Forbidden(String),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("invalid input: {0}")]
    InvalidInput(String),
    #[error("inference error: {0}")]
    Inference(String),
    #[error("storage error: {0}")]
    Storage(String),
    #[error("sandbox error: {0}")]
    Sandbox(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("serialization error: {0}")]
    Serde(#[from] serde_json::Error),
}

pub type Result<T> = std::result::Result<T, SecPieError>;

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

pub fn model_profiles() -> BTreeMap<String, ModelProfile> {
    let mut map = BTreeMap::new();
    map.insert(
        "local-rtx3080".to_string(),
        ModelProfile {
            profile_id: "local-rtx3080".to_string(),
            runtime: ModelRuntime::LlamaServer,
            reasoning_model: "Qwen3.5-9B-Q4_K_M.gguf".to_string(),
            fim_model: "Qwen3.5-4B-Q4_K_M.gguf".to_string(),
            embedding_model: "Qwen3-Embedding-0.6B-Q8_0.gguf".to_string(),
            origin_policy: "open_weight_apache2".to_string(),
            ctx_size: 16384,
            cache_type_k: "q8_0".to_string(),
            cache_type_v: "q8_0".to_string(),
        },
    );
    map.insert(
        "local-cpu".to_string(),
        ModelProfile {
            profile_id: "local-cpu".to_string(),
            runtime: ModelRuntime::LlamaServer,
            reasoning_model: "Qwen3.5-4B-Q4_K_M.gguf".to_string(),
            fim_model: "Qwen3.5-4B-Q4_K_M.gguf".to_string(),
            embedding_model: "Qwen3-Embedding-0.6B-Q8_0.gguf".to_string(),
            origin_policy: "open_weight_apache2".to_string(),
            ctx_size: 8192,
            cache_type_k: "q8_0".to_string(),
            cache_type_v: "q8_0".to_string(),
        },
    );
    map.insert(
        "ollama-rtx3080".to_string(),
        ModelProfile {
            profile_id: "ollama-rtx3080".to_string(),
            runtime: ModelRuntime::Ollama,
            reasoning_model: "qwen3.5:9b".to_string(),
            fim_model: "qwen3.5:4b".to_string(),
            embedding_model: "qwen3-embedding:0.6b".to_string(),
            origin_policy: "open_weight_apache2".to_string(),
            ctx_size: 16384,
            cache_type_k: "q8_0".to_string(),
            cache_type_v: "q8_0".to_string(),
        },
    );
    map.insert(
        "ollama-cpu".to_string(),
        ModelProfile {
            profile_id: "ollama-cpu".to_string(),
            runtime: ModelRuntime::Ollama,
            reasoning_model: "qwen3.5:4b".to_string(),
            fim_model: "qwen3.5:4b".to_string(),
            embedding_model: "qwen3-embedding:0.6b".to_string(),
            origin_policy: "open_weight_apache2".to_string(),
            ctx_size: 8192,
            cache_type_k: "q8_0".to_string(),
            cache_type_v: "q8_0".to_string(),
        },
    );
    // Preserved enterprise vLLM profiles from ADR-02
    map.insert(
        "efficiency".to_string(),
        ModelProfile {
            profile_id: "efficiency".to_string(),
            runtime: ModelRuntime::Vllm,
            reasoning_model: "Qwen/Qwen3.6-35B-A3B".to_string(),
            fim_model: "Qwen/Qwen3-Coder-30B-A3B-Instruct".to_string(),
            embedding_model: "Qwen/Qwen3-Embedding-0.6B".to_string(),
            origin_policy: "open_weight_apache2".to_string(),
            ctx_size: 65536,
            cache_type_k: "fp8".to_string(),
            cache_type_v: "fp8".to_string(),
        },
    );
    map.insert(
        "nonchinese".to_string(),
        ModelProfile {
            profile_id: "nonchinese".to_string(),
            runtime: ModelRuntime::Vllm,
            reasoning_model: "mistralai/Devstral-Small-2-24B-Instruct-2512".to_string(),
            fim_model: "mistralai/Devstral-Small-2-24B-Instruct-2512".to_string(),
            embedding_model: "nomic-ai/nomic-embed-code".to_string(),
            origin_policy: "non_chinese_apache2".to_string(),
            ctx_size: 65536,
            cache_type_k: "fp8".to_string(),
            cache_type_v: "fp8".to_string(),
        },
    );
    map
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Developer,
    Architect,
    Appsec,
    Admin,
}

impl Role {
    pub fn parse(raw: &str) -> Result<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "developer" => Ok(Self::Developer),
            "architect" => Ok(Self::Architect),
            "appsec" => Ok(Self::Appsec),
            "admin" => Ok(Self::Admin),
            other => Err(SecPieError::Forbidden(format!("Unknown SecPie role: {other}"))),
        }
    }

    pub fn can_view_audit(self) -> bool {
        matches!(self, Self::Appsec | Self::Admin)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Developer => "developer",
            Self::Architect => "architect",
            Self::Appsec => "appsec",
            Self::Admin => "admin",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActorContext {
    pub user_id: String,
    pub role: Role,
    pub sso_groups: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RetrievalScope {
    #[serde(default)]
    pub layers: Vec<String>,
    #[serde(default)]
    pub include_adrs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PostEditHook {
    pub pack: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentSpec {
    pub id: String,
    pub version: String,
    pub display_name: String,
    #[serde(default = "default_tier")]
    pub model_profile_tier: String,
    #[serde(default = "default_temp")]
    pub temperature: f32,
    #[serde(default = "default_max_steps")]
    pub max_steps: usize,
    pub retrieval_scope: RetrievalScope,
    #[serde(default)]
    pub mcp_tools_allowlist: Vec<String>,
    #[serde(default)]
    pub blocked_tools: Vec<String>,
    #[serde(default)]
    pub system_directives: Vec<String>,
    #[serde(default)]
    pub post_edit_hooks: Vec<PostEditHook>,
}

fn default_tier() -> String {
    "reasoning".to_string()
}

fn default_temp() -> f32 {
    0.15
}

fn default_max_steps() -> usize {
    12
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditEvent {
    pub event_id: String,
    pub created_at: String,
    pub actor_user_id: String,
    pub sso_group: String,
    pub agent_id: Option<String>,
    pub model_profile_id: String,
    pub prompt_sha256: Option<String>,
    #[serde(default)]
    pub redacted_entities: BTreeMap<String, usize>,
    pub human_override_reason: Option<String>,
    pub ci_platform: Option<String>,
    pub pr_ref: Option<String>,
}

impl AuditEvent {
    pub fn new(
        actor_user_id: String,
        sso_group: String,
        model_profile_id: String,
        agent_id: Option<String>,
        prompt_sha256: Option<String>,
        redacted_entities: BTreeMap<String, usize>,
    ) -> Self {
        Self {
            event_id: Uuid::new_v4().to_string(),
            created_at: Utc::now().to_rfc3339(),
            actor_user_id,
            sso_group,
            agent_id,
            model_profile_id,
            prompt_sha256,
            redacted_entities,
            human_override_reason: None,
            ci_platform: None,
            pr_ref: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProvenanceTag {
    pub tag_id: String,
    pub repo_id: String,
    pub commit_sha: Option<String>,
    pub pr_ref: Option<String>,
    pub file_path: String,
    #[serde(default)]
    pub line_ranges: Vec<[u32; 2]>,
    pub agent_id: String,
    pub model_profile_id: String,
    pub rule_pack_version: String,
    pub actor_user_id: String,
    pub created_at: String,
}

impl ProvenanceTag {
    pub fn new(
        repo_id: String,
        file_path: String,
        agent_id: String,
        model_profile_id: String,
        actor_user_id: String,
    ) -> Self {
        Self {
            tag_id: Uuid::new_v4().to_string(),
            repo_id,
            commit_sha: None,
            pr_ref: None,
            file_path,
            line_ranges: Vec::new(),
            agent_id,
            model_profile_id,
            rule_pack_version: "1.0.0".to_string(),
            actor_user_id,
            created_at: Utc::now().to_rfc3339(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Critical,
    High,
    Medium,
    Low,
}

impl Severity {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Critical => "critical",
            Self::High => "high",
            Self::Medium => "medium",
            Self::Low => "low",
        }
    }

    pub fn sarif_level(self) -> &'static str {
        match self {
            Self::Critical | Self::High => "error",
            Self::Medium => "warning",
            Self::Low => "note",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Finding {
    pub finding_id: String,
    pub rule_id: String,
    pub rule_pack: String,
    pub source_engine: String,
    pub file_path: String,
    pub line_start: u32,
    pub severity: Severity,
    pub message: String,
    pub excerpt: Option<String>,
    #[serde(default)]
    pub compliance_controls: Vec<String>,
}

impl Finding {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        rule_id: impl Into<String>,
        rule_pack: impl Into<String>,
        source_engine: impl Into<String>,
        file_path: impl Into<String>,
        line_start: u32,
        severity: Severity,
        message: impl Into<String>,
        excerpt: Option<String>,
        compliance_controls: Vec<String>,
    ) -> Self {
        Self {
            finding_id: Uuid::new_v4().to_string(),
            rule_id: rule_id.into(),
            rule_pack: rule_pack.into(),
            source_engine: source_engine.into(),
            file_path: file_path.into(),
            line_start: line_start.max(1),
            severity,
            message: message.into(),
            excerpt,
            compliance_controls,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanReport {
    pub repo_id: String,
    pub scanned_files: usize,
    pub packs: Vec<String>,
    pub engine_status: BTreeMap<String, String>,
    pub findings: Vec<Finding>,
}

impl ScanReport {
    pub fn to_sarif(&self) -> Value {
        let mut rules_map: BTreeMap<&str, Value> = BTreeMap::new();
        let mut results: Vec<Value> = Vec::with_capacity(self.findings.len());

        for f in &self.findings {
            rules_map.entry(&f.rule_id).or_insert_with(|| {
                json!({
                    "id": f.rule_id,
                    "shortDescription": { "text": f.message },
                    "properties": {
                        "pack": f.rule_pack,
                        "controls": f.compliance_controls,
                    }
                })
            });
            results.push(json!({
                "ruleId": f.rule_id,
                "level": f.severity.sarif_level(),
                "message": { "text": f.message },
                "locations": [{
                    "physicalLocation": {
                        "artifactLocation": { "uri": f.file_path.replace('\\', "/") },
                        "region": { "startLine": f.line_start }
                    }
                }],
                "properties": {
                    "sourceEngine": f.source_engine,
                    "rulePack": f.rule_pack,
                    "controls": f.compliance_controls,
                }
            }));
        }

        let rules: Vec<Value> = rules_map.into_values().collect();
        json!({
            "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
            "version": "2.1.0",
            "runs": [{
                "tool": {
                    "driver": {
                        "name": "SecPie",
                        "version": env!("CARGO_PKG_VERSION"),
                        "rules": rules
                    }
                },
                "results": results
            }]
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CodeChunk {
    pub chunk_id: String,
    pub repo_id: String,
    pub file_path: String,
    pub symbol_name: Option<String>,
    pub arch_layer: String,
    pub content_hash: String,
    pub content: String,
    pub token_count: u32,
    pub commit_sha: String,
    #[serde(default)]
    pub embedding: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub chunk_id: String,
    pub file_path: String,
    pub symbol_name: Option<String>,
    pub arch_layer: String,
    pub content: String,
    pub score: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdrRecord {
    pub adr_id: String,
    pub repo_id: String,
    pub title: String,
    pub status: String,
    pub body_markdown: String,
    pub layer_constraints_json: String,
    pub approved_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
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

impl GatewayConfig {
    pub fn from_env() -> Self {
        let mut cfg = Self::default();
        if let Ok(v) = std::env::var("SECPIE_ENV") {
            cfg.env = v.trim().to_ascii_lowercase();
        }
        if let Ok(v) = std::env::var("SECPIE_AIRGAP_MODE") {
            cfg.airgap_mode = !matches!(v.trim().to_ascii_lowercase().as_str(), "0" | "false" | "no");
        }
        if let Ok(v) = std::env::var("SECPIE_MODEL_PROFILE") {
            cfg.model_profile = v.trim().to_string();
        }
        if let Ok(v) = std::env::var("SECPIE_INFERENCE_URL") {
            cfg.inference_url = v.trim().to_string();
        }
        if let Ok(v) = std::env::var("SECPIE_EMBEDDING_URL") {
            cfg.embedding_url = v.trim().to_string();
        }
        if let Ok(v) = std::env::var("SECPIE_API_KEY_FILE") {
            if !v.trim().is_empty() {
                cfg.api_key_file = Some(PathBuf::from(v.trim()));
            }
        }
        if let Ok(v) = std::env::var("SECPIE_SQLITE_PATH") {
            if !v.trim().is_empty() {
                cfg.sqlite_path = Some(PathBuf::from(v.trim()));
            }
        }
        if let Ok(v) = std::env::var("SECPIE_WORKSPACE_ROOT") {
            if !v.trim().is_empty() {
                cfg.workspace_root = PathBuf::from(v.trim());
            }
        }
        if let Ok(v) = std::env::var("SECPIE_AGENTS_DIR") {
            if !v.trim().is_empty() {
                cfg.agents_dir = PathBuf::from(v.trim());
            }
        }
        if let Ok(v) = std::env::var("SECPIE_RULES_DIR") {
            if !v.trim().is_empty() {
                cfg.rules_dir = PathBuf::from(v.trim());
            }
        }
        if let Ok(v) = std::env::var("SECPIE_PIPE_NAME") {
            if !v.trim().is_empty() {
                cfg.pipe_name = v.trim().to_string();
            }
        }
        if let Ok(v) = std::env::var("SECPIE_SESSION_TOKEN") {
            if !v.trim().is_empty() {
                cfg.session_token = Some(v.trim().to_string());
            }
        }
        cfg
    }

    pub fn active_profile(&self) -> Result<ModelProfile> {
        model_profiles()
            .remove(&self.model_profile)
            .ok_or_else(|| SecPieError::InvalidInput(format!("Unknown model profile '{}'", self.model_profile)))
    }
}
