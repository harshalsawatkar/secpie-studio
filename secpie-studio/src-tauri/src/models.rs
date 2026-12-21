use secpie_types::{AuditEvent, ModelProfile, ProvenanceTag, ScanReport};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    pub name: String,
    pub installed: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareReport {
    pub cpu_threads: usize,
    pub total_ram_gb: f64,
    pub available_ram_gb: f64,
    pub gpu_name: Option<String>,
    pub vram_total_gb: f64,
    pub vram_used_gb: f64,
    pub gpu_utilization_pct: Option<f64>,
    pub gpu_temperature_c: Option<f64>,
    pub gpu_source: String,
    pub recommended_profile: String,
    pub tools: Vec<ToolStatus>,
    pub secpie_exe_ready: bool,
    pub os: String,
    pub arch: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppMeta {
    pub app_name: String,
    pub version: String,
    pub zero_egress_verified: bool,
    pub airgap_mode: bool,
    pub airgap_urls_valid: bool,
    pub default_profile: String,
    pub active_profile: String,
    pub high_context: bool,
    pub runtime_mode: String,
    pub workspace_root: String,
    pub repo_root: String,
    pub db_exists: bool,
    pub env_configured: bool,
    pub secpie_exe_ready: bool,
    pub profiles: Vec<ModelProfile>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WizardConfigResult {
    pub profile: String,
    pub model_profile: String,
    pub workspace_root: String,
    pub high_context: bool,
    pub env_file_path: String,
    pub api_key_ready: bool,
    pub api_key_path: String,
    pub api_key_created: bool,
    pub api_key_acl_restricted: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct StudioManifest {
    pub models: Vec<StudioManifestEntry>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct StudioManifestEntry {
    pub id: String,
    pub profile: String,
    #[serde(default)]
    pub role: String,
    pub filename: String,
    #[serde(default)]
    pub source_repo: String,
    pub license: String,
    pub quantization: String,
    #[serde(default)]
    pub approx_size_bytes: u64,
    #[serde(default)]
    pub recommended_ngl: u32,
    #[serde(default)]
    pub recommended_ctx_size: u32,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelVerificationItem {
    pub id: String,
    pub profile: String,
    pub role: String,
    pub filename: String,
    pub source_slug: String,
    pub license: String,
    pub quantization: String,
    pub approx_size_gb: f64,
    pub recommended_ngl: u32,
    pub recommended_ctx: u32,
    pub expected_sha256: String,
    pub actual_sha256: Option<String>,
    pub size_bytes: Option<u64>,
    pub status: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZedWireResult {
    pub wired: bool,
    pub backup_path: String,
    pub settings_path: String,
    pub template_path: String,
    pub antigravity_plugin_ready: bool,
    pub merged_keys: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchZedResult {
    pub launched: bool,
    pub message: String,
    pub executable: String,
    pub workspace_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimedScanReport {
    pub report: ScanReport,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct MemoryItem {
    pub entry_id: String,
    pub repo_id: String,
    pub agent_id: String,
    pub kind: String,
    pub tags: Vec<String>,
    pub content: String,
    pub confidence: f32,
    pub hits: u32,
    pub created_at: String,
    pub expires_at: Option<String>,
    #[serde(rename = "encryptedAtRest")]
    pub encrypted_at_rest: bool,
    #[serde(rename = "scrubbedBeforeWrite")]
    pub scrubbed_before_write: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditAndProvenance {
    pub audit_events: Vec<AuditEvent>,
    pub provenance_tags: Vec<ProvenanceTag>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubcommandResult {
    pub available: bool,
    pub status: String,
    pub max_iterations: Option<u32>,
    pub message: String,
    pub data: Option<Value>,
}
