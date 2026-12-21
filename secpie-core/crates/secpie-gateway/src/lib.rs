#![forbid(unsafe_code)]
//! Hardened `axum` Policy Gateway with:
//! - Strict `Host` validation (blocks DNS rebinding)
//! - Strict browser `Origin` rejection (blocks drive-by CSRF)
//! - Constant-time CSPRNG Bearer token authentication on `/v1/*`
//! - Fail-closed enterprise RBAC in `pilot`/`prod`, loopback-only default in `local`

use axum::body::Body;
use axum::extract::{Query, Request, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use secpie_agent::{apply_approved_edit, load_agent_specs, run_agent};
use secpie_indexer::index_workspace;
use secpie_llm::LlmClient;
use secpie_sandbox::canonical_jail;
use secpie_scanner::{default_packs, scan_path};
use secpie_scrub::{hash_prompt, scrub_messages};
use secpie_store::StoreBackend;
use secpie_types::{
    ActorContext, AgentSpec, AuditEvent, ChatMessage, GatewayConfig, ProvenanceTag, Role,
    SecPieError,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use subtle::ConstantTimeEq;

#[derive(Clone)]
pub struct AppState {
    pub config: GatewayConfig,
    pub store: Arc<dyn StoreBackend>,
    pub llm: LlmClient,
    pub agents: Arc<BTreeMap<String, AgentSpec>>,
}

impl AppState {
    pub fn build(config: GatewayConfig, store: Arc<dyn StoreBackend>) -> secpie_types::Result<Self> {
        let api_key = LlmClient::load_api_key(config.api_key_file.as_deref())?;
        let runtime = config
            .active_profile()
            .map(|p| p.runtime)
            .unwrap_or(secpie_types::ModelRuntime::LlamaServer);
        let llm = LlmClient::new(
            config.inference_url.clone(),
            config.embedding_url.clone(),
            api_key,
            config.airgap_mode,
        )?
        .with_runtime(runtime);
        let agents = Arc::new(load_agent_specs(&config.agents_dir));
        Ok(Self {
            config,
            store,
            llm,
            agents,
        })
    }
}

fn error_response(err: SecPieError) -> Response {
    let status = match err {
        SecPieError::Unauthorized(_) => StatusCode::UNAUTHORIZED,
        SecPieError::Forbidden(_) | SecPieError::SecurityViolation(_) | SecPieError::AirGapViolation(_) => {
            StatusCode::FORBIDDEN
        }
        SecPieError::NotFound(_) => StatusCode::NOT_FOUND,
        SecPieError::InvalidInput(_) => StatusCode::BAD_REQUEST,
        SecPieError::Inference(_) => StatusCode::BAD_GATEWAY,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    };
    (status, Json(json!({ "error": err.to_string() }))).into_response()
}

fn is_allowed_host(host: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    let stripped = if h.starts_with('[') {
        h.split(']').next().unwrap_or("").trim_start_matches('[')
    } else {
        h.split(':').next().unwrap_or("")
    };
    matches!(stripped, "127.0.0.1" | "localhost" | "::1")
}

async fn security_guard(
    State(state): State<AppState>,
    req: Request<Body>,
    next: Next,
) -> Response {
    let headers = req.headers();
    if state.config.env == "local" {
        if let Some(host) = headers.get(header::HOST).and_then(|v| v.to_str().ok()) {
            if !is_allowed_host(host) {
                return (
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": "DNS rebinding guard: disallowed Host header" })),
                )
                    .into_response();
            }
        }
        if headers.contains_key(header::ORIGIN) {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "CSRF guard: cross-origin browser requests rejected" })),
            )
                .into_response();
        }
    }

    if req.uri().path().starts_with("/v1/") {
        if let Some(expected) = &state.config.session_token {
            let provided = headers
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("Bearer "))
                .unwrap_or("");
            if !bool::from(provided.as_bytes().ct_eq(expected.as_bytes())) {
                return (
                    StatusCode::UNAUTHORIZED,
                    Json(json!({ "error": "Invalid or missing session bearer token" })),
                )
                    .into_response();
            }
        }
    }

    next.run(req).await
}

fn extract_actor(headers: &HeaderMap, cfg: &GatewayConfig) -> secpie_types::Result<ActorContext> {
    let user = headers
        .get("x-secpie-user")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let role_raw = headers
        .get("x-secpie-role")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let groups_raw = headers
        .get("x-secpie-groups")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");

    let (user_id, role) = match (user, role_raw) {
        (Some(u), Some(r)) => (u.to_string(), Role::parse(r)?),
        _ if cfg.env == "local" => (cfg.local_default_user.clone(), cfg.local_default_role),
        _ => {
            return Err(SecPieError::Unauthorized(
                "Missing SSO identity headers (X-SecPie-User, X-SecPie-Role).".into(),
            ))
        }
    };

    let sso_groups = groups_raw
        .split(',')
        .map(str::trim)
        .filter(|g| !g.is_empty())
        .map(ToString::to_string)
        .collect();

    Ok(ActorContext {
        user_id,
        role,
        sso_groups,
    })
}

fn enforce_repo_access(
    actor: &ActorContext,
    repo_id: Option<&str>,
    cfg: &GatewayConfig,
) -> secpie_types::Result<()> {
    let Some(rid) = repo_id else {
        return Ok(());
    };
    if actor.role == Role::Admin {
        return Ok(());
    }
    let allowed: HashSet<&str> = cfg
        .default_repo_acls
        .get(rid)
        .map(|v| v.iter().map(String::as_str).collect())
        .unwrap_or_default();
    if allowed.is_empty() || !actor.sso_groups.iter().any(|g| allowed.contains(g.as_str())) {
        return Err(SecPieError::Forbidden(format!(
            "User '{}' lacks ACL access to repository '{rid}'.",
            actor.user_id
        )));
    }
    Ok(())
}

async fn health(State(state): State<AppState>) -> Response {
    let profile = state.config.active_profile().ok();
    let loaded_agents: Vec<&String> = state.agents.keys().collect();
    Json(json!({
        "status": "ok",
        "airgap_mode": state.config.airgap_mode,
        "env": state.config.env,
        "model_profile": profile,
        "loaded_agents": loaded_agents,
    }))
    .into_response()
}

async fn list_agents(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let actor = match extract_actor(&headers, &state.config) {
        Ok(a) => a,
        Err(e) => return error_response(e),
    };
    let agents: Vec<Value> = state
        .agents
        .values()
        .map(|a| {
            json!({
                "id": a.id,
                "display_name": a.display_name,
                "retrieval_scope": a.retrieval_scope,
                "mcp_tools_allowlist": a.mcp_tools_allowlist,
            })
        })
        .collect();
    Json(json!({
        "actor": actor.user_id,
        "role": actor.role.as_str(),
        "agents": agents,
    }))
    .into_response()
}

#[derive(Debug, Deserialize)]
struct ChatReq {
    #[serde(default = "default_agent")]
    agent_id: String,
    repo_id: Option<String>,
    messages: Vec<ChatMessage>,
    temperature: Option<f32>,
    #[serde(default = "default_max_tokens")]
    max_tokens: u32,
}

fn default_agent() -> String {
    "backend-expert".to_string()
}

fn default_max_tokens() -> u32 {
    1024
}

async fn chat_completions(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ChatReq>,
) -> Response {
    let actor = match extract_actor(&headers, &state.config) {
        Ok(a) => a,
        Err(e) => return error_response(e),
    };
    let Some(spec) = state.agents.get(&req.agent_id) else {
        return error_response(SecPieError::NotFound(format!(
            "Unknown declarative agent '{}'.",
            req.agent_id
        )));
    };
    if let Err(e) = enforce_repo_access(&actor, req.repo_id.as_deref(), &state.config) {
        return error_response(e);
    }
    let profile = match state.config.active_profile() {
        Ok(p) => p,
        Err(e) => return error_response(e),
    };

    let (scrubbed, redactions) = scrub_messages(&req.messages);
    let digest = hash_prompt(&scrubbed);
    let mut upstream = vec![ChatMessage {
        role: "system".to_string(),
        content: spec.system_directives.join("\n"),
    }];
    upstream.extend(scrubbed);

    let llm_resp = match state
        .llm
        .chat_completions(
            &profile,
            &upstream,
            req.temperature.unwrap_or(spec.temperature),
            req.max_tokens,
        )
        .await
    {
        Ok(v) => v,
        Err(e) => return error_response(e),
    };

    let event = AuditEvent::new(
        actor.user_id,
        if actor.sso_groups.is_empty() {
            "unassigned".to_string()
        } else {
            actor.sso_groups.join(",")
        },
        profile.profile_id,
        Some(spec.id.clone()),
        Some(digest),
        redactions.clone(),
    );
    let audit_id = event.event_id.clone();
    if let Err(e) = state.store.record_audit_event(&event) {
        return error_response(e);
    }

    Json(json!({
        "secpie_metadata": {
            "audit_event_id": audit_id,
            "model_profile": state.config.model_profile,
            "redacted_entities": redactions,
        },
        "response": llm_resp,
    }))
    .into_response()
}

#[derive(Debug, Deserialize)]
struct AgentRunReq {
    agent_id: String,
    #[serde(default = "default_repo")]
    repo_id: String,
    messages: Vec<ChatMessage>,
}

fn default_repo() -> String {
    "local".to_string()
}

async fn agent_run_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<AgentRunReq>,
) -> Response {
    let actor = match extract_actor(&headers, &state.config) {
        Ok(a) => a,
        Err(e) => return error_response(e),
    };
    let Some(spec) = state.agents.get(&req.agent_id) else {
        return error_response(SecPieError::NotFound(format!("Unknown agent '{}'", req.agent_id)));
    };
    let profile = match state.config.active_profile() {
        Ok(p) => p,
        Err(e) => return error_response(e),
    };
    match run_agent(
        spec,
        &actor,
        &req.repo_id,
        &req.messages,
        &state.llm,
        &profile,
        state.store.as_ref(),
        &state.config.workspace_root,
        &state.config.rules_dir,
    )
    .await
    {
        Ok(res) => Json(res).into_response(),
        Err(e) => error_response(e),
    }
}

#[derive(Debug, Deserialize)]
struct AgentApplyReq {
    #[serde(default = "default_repo")]
    repo_id: String,
    file_path: String,
    content: String,
    agent_id: String,
}

async fn agent_apply_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<AgentApplyReq>,
) -> Response {
    let actor = match extract_actor(&headers, &state.config) {
        Ok(a) => a,
        Err(e) => return error_response(e),
    };
    match apply_approved_edit(
        &state.config.workspace_root,
        &state.config.rules_dir,
        &req.repo_id,
        &req.file_path,
        &req.content,
        &req.agent_id,
        &state.config.model_profile,
        &actor,
        state.store.as_ref(),
    ) {
        Ok((tag, findings)) => Json(json!({ "provenance": tag, "findings": findings })).into_response(),
        Err(e) => error_response(e),
    }
}

#[derive(Debug, Deserialize)]
struct IndexReq {
    #[serde(default = "default_repo")]
    repo_id: String,
    #[serde(default = "default_commit")]
    commit_sha: String,
}

fn default_commit() -> String {
    "HEAD".to_string()
}

async fn index_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<IndexReq>,
) -> Response {
    if let Err(e) = extract_actor(&headers, &state.config) {
        return error_response(e);
    }
    let profile = state.config.active_profile().ok();
    match index_workspace(
        &req.repo_id,
        &state.config.workspace_root,
        state.store.as_ref(),
        Some(&state.llm),
        profile.as_ref(),
        &req.commit_sha,
    )
    .await
    {
        Ok(summary) => Json(summary).into_response(),
        Err(e) => error_response(e),
    }
}

#[derive(Debug, Deserialize)]
struct SearchReq {
    #[serde(default = "default_repo")]
    repo_id: String,
    query: String,
    #[serde(default)]
    layers: Vec<String>,
    #[serde(default = "default_limit")]
    limit: usize,
}

fn default_limit() -> usize {
    8
}

async fn search_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<SearchReq>,
) -> Response {
    if let Err(e) = extract_actor(&headers, &state.config) {
        return error_response(e);
    }
    let emb = match state.config.active_profile() {
        Ok(p) => state.llm.embed(&p, &req.query).await.unwrap_or_default(),
        Err(_) => Vec::new(),
    };
    match state
        .store
        .hybrid_search(&req.repo_id, &req.query, &emb, &req.layers, req.limit)
    {
        Ok(hits) => Json(json!({ "hits": hits })).into_response(),
        Err(e) => error_response(e),
    }
}

#[derive(Debug, Deserialize)]
struct ScanReq {
    #[serde(default = "default_repo")]
    repo_id: String,
    path: Option<String>,
    #[serde(default)]
    packs: Vec<String>,
}

async fn scan_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ScanReq>,
) -> Response {
    if let Err(e) = extract_actor(&headers, &state.config) {
        return error_response(e);
    }
    let target = match req.path {
        Some(rel) => match canonical_jail(&state.config.workspace_root, Path::new(&rel)) {
            Ok(p) => p,
            Err(e) => return error_response(e),
        },
        None => state.config.workspace_root.clone(),
    };
    let packs = if req.packs.is_empty() {
        default_packs()
    } else {
        req.packs
    };
    match scan_path(&req.repo_id, &target, &state.config.rules_dir, &packs) {
        Ok(report) => {
            for f in &report.findings {
                let _ = state.store.record_finding(&req.repo_id, "HEAD", f);
            }
            let sarif = report.to_sarif();
            Json(json!({ "report": report, "sarif": sarif })).into_response()
        }
        Err(e) => error_response(e),
    }
}

#[derive(Debug, Deserialize)]
struct RepoQuery {
    repo_id: Option<String>,
}

async fn list_findings_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<RepoQuery>,
) -> Response {
    if let Err(e) = extract_actor(&headers, &state.config) {
        return error_response(e);
    }
    match state.store.list_findings(q.repo_id.as_deref(), 200) {
        Ok(findings) => Json(json!({ "findings": findings })).into_response(),
        Err(e) => error_response(e),
    }
}

#[derive(Debug, Deserialize)]
struct ProvenanceReq {
    repo_id: String,
    file_path: String,
    agent_id: String,
    commit_sha: Option<String>,
    pr_ref: Option<String>,
    #[serde(default)]
    line_ranges: Vec<[u32; 2]>,
    #[serde(default = "default_rule_ver")]
    rule_pack_version: String,
}

fn default_rule_ver() -> String {
    "1.0.0".to_string()
}

async fn record_provenance_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ProvenanceReq>,
) -> Response {
    let actor = match extract_actor(&headers, &state.config) {
        Ok(a) => a,
        Err(e) => return error_response(e),
    };
    if let Err(e) = enforce_repo_access(&actor, Some(&req.repo_id), &state.config) {
        return error_response(e);
    }
    let mut tag = ProvenanceTag::new(
        req.repo_id,
        req.file_path,
        req.agent_id,
        state.config.model_profile.clone(),
        actor.user_id,
    );
    tag.commit_sha = req.commit_sha;
    tag.pr_ref = req.pr_ref;
    tag.line_ranges = req.line_ranges;
    tag.rule_pack_version = req.rule_pack_version;

    match state.store.record_provenance(&tag) {
        Ok(()) => (
            StatusCode::CREATED,
            Json(json!({ "tag_id": tag.tag_id, "created_at": tag.created_at })),
        )
            .into_response(),
        Err(e) => error_response(e),
    }
}

async fn list_provenance_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<RepoQuery>,
) -> Response {
    let actor = match extract_actor(&headers, &state.config) {
        Ok(a) => a,
        Err(e) => return error_response(e),
    };
    if !actor.role.can_view_audit() {
        return error_response(SecPieError::Forbidden(
            "Only AppSec and Admin roles may query AI provenance logs.".into(),
        ));
    }
    match state.store.list_provenance(q.repo_id.as_deref()) {
        Ok(tags) => Json(json!({ "tags": tags })).into_response(),
        Err(e) => error_response(e),
    }
}

async fn list_audit_handler(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let actor = match extract_actor(&headers, &state.config) {
        Ok(a) => a,
        Err(e) => return error_response(e),
    };
    if !actor.role.can_view_audit() {
        return error_response(SecPieError::Forbidden(
            "Only AppSec and Admin roles may query compliance audit logs.".into(),
        ));
    }
    match state.store.list_audit_events(50) {
        Ok(events) => Json(json!({ "events": events })).into_response(),
        Err(e) => error_response(e),
    }
}

async fn inference_status(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(e) = extract_actor(&headers, &state.config) {
        return error_response(e);
    }
    let probe = state.llm.health_probe().await;
    Json(json!({
        "profile": state.config.model_profile,
        "inference": probe,
    }))
    .into_response()
}

pub fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/v1/agents", get(list_agents))
        .route("/v1/chat/completions", post(chat_completions))
        .route("/v1/agent/run", post(agent_run_handler))
        .route("/v1/agent/apply", post(agent_apply_handler))
        .route("/v1/index", post(index_handler))
        .route("/v1/search", post(search_handler))
        .route("/v1/scan", post(scan_handler))
        .route("/v1/findings", get(list_findings_handler))
        .route("/v1/provenance", post(record_provenance_handler).get(list_provenance_handler))
        .route("/v1/audit/events", get(list_audit_handler))
        .route("/v1/status/inference", get(inference_status))
        .layer(middleware::from_fn_with_state(state.clone(), security_guard))
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::Method;
    use secpie_store::SqliteStore;
    use tower::ServiceExt;

    fn test_app(env: &str, token: Option<&str>) -> Router {
        let cfg = GatewayConfig {
            env: env.to_string(),
            session_token: token.map(ToString::to_string),
            ..Default::default()
        };
        let store = Arc::new(SqliteStore::open_in_memory().unwrap());
        let state = AppState::build(cfg, store).unwrap();
        build_router(state)
    }

    #[tokio::test]
    async fn blocks_dns_rebinding_and_csrf_origin_in_local_mode() {
        let app = test_app("local", Some("secret-tok"));

        let bad_host = Request::builder()
            .method(Method::GET)
            .uri("/health")
            .header(header::HOST, "evil.example")
            .body(Body::empty())
            .unwrap();
        assert_eq!(app.clone().oneshot(bad_host).await.unwrap().status(), StatusCode::FORBIDDEN);

        let bad_origin = Request::builder()
            .method(Method::GET)
            .uri("/health")
            .header(header::HOST, "127.0.0.1:8080")
            .header(header::ORIGIN, "https://attacker.site")
            .body(Body::empty())
            .unwrap();
        assert_eq!(app.clone().oneshot(bad_origin).await.unwrap().status(), StatusCode::FORBIDDEN);

        let no_tok = Request::builder()
            .method(Method::GET)
            .uri("/v1/agents")
            .header(header::HOST, "127.0.0.1:8080")
            .body(Body::empty())
            .unwrap();
        assert_eq!(app.clone().oneshot(no_tok).await.unwrap().status(), StatusCode::UNAUTHORIZED);

        let ok = Request::builder()
            .method(Method::GET)
            .uri("/v1/agents")
            .header(header::HOST, "127.0.0.1:8080")
            .header(header::AUTHORIZATION, "Bearer secret-tok")
            .body(Body::empty())
            .unwrap();
        assert_eq!(app.oneshot(ok).await.unwrap().status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn pilot_mode_is_strictly_fail_closed() {
        let app = test_app("pilot", None);
        let req = Request::builder()
            .method(Method::GET)
            .uri("/v1/audit/events")
            .body(Body::empty())
            .unwrap();
        assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::UNAUTHORIZED);

        let dev_req = Request::builder()
            .method(Method::GET)
            .uri("/v1/audit/events")
            .header("x-secpie-user", "bob")
            .header("x-secpie-role", "developer")
            .body(Body::empty())
            .unwrap();
        assert_eq!(app.oneshot(dev_req).await.unwrap().status(), StatusCode::FORBIDDEN);
    }
}
