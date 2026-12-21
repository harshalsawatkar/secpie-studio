#![forbid(unsafe_code)]

mod config;
mod factory_types;

pub use config::{model_profiles, GatewayConfig, ModelProfile, ModelRuntime};
pub use factory_types::{
    FactoryModelSlots, OllamaChatMetrics, OllamaLoadedModel, OllamaModelInfo, OllamaStatus,
    VramSwapPolicy,
};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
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
