#![forbid(unsafe_code)]

use anyhow::Context;
use clap::{Parser, Subcommand};
use secpie_agent::load_agent_specs;
use secpie_eval::{compare_baseline, load_baseline, run_eval_suite, EvalConfig};
use secpie_gateway::{build_router, AppState};
use secpie_harness::{
    run_bounded_fix_loop, CandidatePatch, FixLoopConfig, FixLoopOutcome, PatchProvider,
    PatchRequest,
};
use secpie_indexer::index_workspace;
use secpie_llm::{verify_sha256, LlmClient, ModelManifest};
use secpie_memory::{MemoryEntry, MemoryKind, MemoryStore};
use secpie_protocols::{run_acp_stdio, run_mcp_stdio};
use secpie_sandbox::{canonical_jail, close_raw_handle, create_restricted_pipe_handle};
use secpie_scanner::{default_packs, scan_path};
use secpie_store::{SqliteStore, StoreBackend};
use secpie_types::{ChatMessage, GatewayConfig, ModelProfile};
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::Arc;

#[derive(Parser)]
#[command(name = "secpie", version, about = "Zero-Python, local zero-egress SecPie IDE core")]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Start the hardened Policy Gateway (Named Pipe + optional loopback HTTP)
    Serve {
        #[arg(long, default_value = "127.0.0.1")]
        host: String,
        #[arg(long, default_value_t = 8080)]
        port: u16,
        /// Disable HTTP listener completely (Windows Named Pipe only)
        #[arg(long)]
        pipe_only: bool,
    },
    /// Run the zero-dependency stdio MCP server
    Mcp,
    /// Run the stdio ACP bridge for stock Zed
    Acp {
        #[arg(long)]
        agent: String,
    },
    /// Scan a file or directory using all 5 SecPie packs (including best-practices)
    Scan {
        #[arg(long, default_value = ".")]
        path: PathBuf,
        #[arg(long, default_value = "local")]
        repo_id: String,
        #[arg(long, default_value = "text")]
        format: String,
    },
    /// Incrementally index workspace chunks and ADRs into encrypted SQLite
    Index {
        #[arg(long, default_value = ".")]
        path: PathBuf,
        #[arg(long, default_value = "local")]
        repo_id: String,
    },
    /// Verify local .gguf model SHA-256 digests against models.manifest.json
    VerifyModels {
        #[arg(long, default_value = "models/models.manifest.json")]
        manifest: PathBuf,
        #[arg(long, default_value = "models")]
        models_dir: PathBuf,
    },
    /// Run the deterministic 4-pillar golden evaluation suite
    Eval {
        #[arg(long, default_value = ".")]
        core_root: PathBuf,
        #[arg(long)]
        baseline: Option<PathBuf>,
        #[arg(long)]
        output: Option<PathBuf>,
        #[arg(long, default_value = "text")]
        format: String,
    },
    /// Manage encrypted, pre-scrubbed SQLite agent memory
    Memory {
        #[command(subcommand)]
        action: MemoryAction,
    },
    /// Run the bounded, anti-tamper self-improving fix loop (stages diffs only; never mutates disk)
    Autofix {
        #[arg(long)]
        agent: String,
        #[arg(long)]
        path: PathBuf,
        #[arg(long, default_value = "local")]
        repo_id: String,
        #[arg(long, default_value_t = 3)]
        max_iterations: usize,
        #[arg(long, default_value = "json")]
        format: String,
    },
    /// Print active profile, database, and local inference health status
    Status,
}

#[derive(Subcommand)]
enum MemoryAction {
    /// Recall scrubbed memory entries for a repo/agent
    List {
        #[arg(long, default_value = "local")]
        repo_id: String,
        #[arg(long, default_value = "backend-expert")]
        agent_id: String,
        #[arg(long, default_value = "")]
        query: String,
        #[arg(long, default_value_t = 20)]
        limit: usize,
    },
    /// Add a pre-scrubbed encrypted memory entry
    Add {
        #[arg(long, default_value = "local")]
        repo_id: String,
        #[arg(long, default_value = "backend-expert")]
        agent_id: String,
        #[arg(long, default_value = "lesson")]
        kind: String,
        #[arg(long)]
        content: String,
        #[arg(long, default_value = "")]
        tags: String,
        #[arg(long, default_value_t = 0.8)]
        confidence: f32,
    },
    /// Delete expired memory entries
    Prune,
}

struct LlmPatchProvider {
    llm: LlmClient,
    profile: ModelProfile,
    directives: String,
}

impl PatchProvider for LlmPatchProvider {
    fn propose_patch(&mut self, req: &PatchRequest) -> secpie_types::Result<Option<CandidatePatch>> {
        let issues = serde_json::to_string_pretty(&req.findings).unwrap_or_default();
        let files = serde_json::to_string_pretty(&req.files).unwrap_or_default();
        let messages = vec![
            ChatMessage {
                role: "system".to_string(),
                content: format!(
                    "You are SecPie autofix for `{}`.\n{}\nReturn ONLY JSON: \
                     {{\"file_path\":\"...\",\"content\":\"...\",\"rationale\":\"...\"}}.",
                    req.agent_id, self.directives
                ),
            },
            ChatMessage {
                role: "user".to_string(),
                content: format!(
                    "Iteration {}.\nMemory:\n{}\nFindings:\n{}\nCurrent virtual files:\n{}",
                    req.iteration, req.memory_context, issues, files
                ),
            },
        ];
        let resp = tokio::task::block_in_place(|| {
            tokio::runtime::Handle::current().block_on(self.llm.chat_completions(
                &self.profile,
                &messages,
                0.1,
                2048,
            ))
        })?;
        let text = resp
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim();
        let parsed = serde_json::from_str::<CandidatePatch>(text).ok();
        Ok(parsed)
    }
}

fn open_store(cfg: &GatewayConfig) -> anyhow::Result<Arc<dyn StoreBackend>> {
    let store = match &cfg.sqlite_path {
        Some(path) => SqliteStore::open(path).context("failed to open encrypted SQLite store")?,
        None => SqliteStore::open_in_memory().context("failed to open in-memory SQLite store")?,
    };
    Ok(Arc::new(store))
}

fn open_memory(cfg: &GatewayConfig) -> anyhow::Result<MemoryStore> {
    let store = match &cfg.sqlite_path {
        Some(path) => MemoryStore::open(path).context("failed to open encrypted memory store")?,
        None => MemoryStore::open_in_memory().context("failed to open in-memory memory store")?,
    };
    Ok(store)
}

async fn run_serve(cfg: GatewayConfig, host: String, port: u16, pipe_only: bool) -> anyhow::Result<()> {
    let store = open_store(&cfg)?;
    let state = AppState::build(cfg.clone(), store)?;
    let router = build_router(state);

    let pipe_handle = if cfg!(windows) {
        match create_restricted_pipe_handle(&cfg.pipe_name) {
            Ok(h) => {
                tracing::info!("Created restricted Named Pipe \\\\.\\pipe\\{}", cfg.pipe_name);
                Some(h)
            }
            Err(e) => {
                tracing::warn!("Named Pipe initialization warning: {e}");
                None
            }
        }
    } else {
        None
    };

    if pipe_only {
        tracing::info!("Running in pipe-only mode (zero open TCP ports). Press Ctrl+C to exit.");
        tokio::signal::ctrl_c().await?;
    } else {
        let addr = format!("{host}:{port}");
        let listener = tokio::net::TcpListener::bind(&addr)
            .await
            .with_context(|| format!("failed to bind {addr}"))?;
        tracing::info!("SecPie Policy Gateway listening on http://{addr} (airgap={})", cfg.airgap_mode);
        axum::serve(listener, router).await?;
    }

    if let Some(h) = pipe_handle {
        close_raw_handle(h);
    }
    Ok(())
}

fn run_scan(cfg: &GatewayConfig, path: &Path, repo_id: &str, format: &str) -> anyhow::Result<()> {
    let report = scan_path(repo_id, path, &cfg.rules_dir, &default_packs())?;
    match format {
        "sarif" => println!("{}", serde_json::to_string_pretty(&report.to_sarif())?),
        "json" => println!("{}", serde_json::to_string_pretty(&report)?),
        _ => {
            println!(
                "SecPie Scan — files: {} | findings: {} | engines: {:?}",
                report.scanned_files,
                report.findings.len(),
                report.engine_status
            );
            for f in &report.findings {
                println!(
                    "  [{:?}] {} {}:{} — {}",
                    f.severity, f.rule_id, f.file_path, f.line_start, f.message
                );
            }
        }
    }
    Ok(())
}

fn run_verify_models(manifest: &Path, models_dir: &Path) -> anyhow::Result<()> {
    let raw = std::fs::read_to_string(manifest)?;
    let parsed: ModelManifest = serde_json::from_str(&raw)?;
    let mut failed = false;
    for entry in parsed.models {
        let file_path = models_dir.join(&entry.filename);
        if !file_path.exists() {
            println!("MISSING  {} ({})", entry.id, file_path.display());
            continue;
        }
        match verify_sha256(&file_path, &entry.sha256) {
            Ok(digest) => println!("OK       {} sha256={digest}", entry.id),
            Err(e) => {
                println!("FAIL     {} — {e}", entry.id);
                failed = true;
            }
        }
    }
    if failed {
        std::process::exit(1);
    }
    Ok(())
}

async fn run_eval(
    core_root: &Path,
    baseline: Option<PathBuf>,
    output: Option<PathBuf>,
    format: &str,
) -> anyhow::Result<()> {
    let eval_cfg = EvalConfig::from_repo_root(core_root);
    let mut report = run_eval_suite(&eval_cfg).await?;
    if let Some(base_path) = baseline {
        let thresholds = load_baseline(&base_path)?;
        report.regressions = compare_baseline(&report, &thresholds);
        if !report.regressions.is_empty() {
            report.passed = false;
        }
    }
    let json_text = serde_json::to_string_pretty(&report)?;
    if let Some(out_path) = output {
        std::fs::write(out_path, &json_text)?;
    }
    if format == "json" {
        println!("{json_text}");
    } else {
        print!("{}", report.to_table());
    }
    if !report.passed {
        std::process::exit(1);
    }
    Ok(())
}

fn run_memory(cfg: &GatewayConfig, action: MemoryAction) -> anyhow::Result<()> {
    let store = open_memory(cfg)?;
    match action {
        MemoryAction::List { repo_id, agent_id, query, limit } => {
            let entries = store.recall(&repo_id, &agent_id, &query, limit)?;
            println!("{}", serde_json::to_string_pretty(&entries)?);
        }
        MemoryAction::Add { repo_id, agent_id, kind, content, tags, confidence } => {
            let parsed_kind = MemoryKind::parse(&kind)?;
            let tag_list: Vec<String> = tags
                .split(',')
                .map(str::trim)
                .filter(|t| !t.is_empty())
                .map(ToString::to_string)
                .collect();
            let entry = MemoryEntry::new(repo_id, agent_id, parsed_kind, tag_list, content, confidence, None);
            let stored = store.remember(&entry)?;
            println!("{}", serde_json::to_string_pretty(&stored)?);
        }
        MemoryAction::Prune => {
            let removed = store.prune_expired()?;
            println!("{}", json!({ "pruned": removed }));
        }
    }
    Ok(())
}

fn run_autofix(
    cfg: &GatewayConfig,
    agent: &str,
    path: &Path,
    repo_id: &str,
    max_iterations: usize,
    format: &str,
) -> anyhow::Result<()> {
    let safe_path = canonical_jail(&cfg.workspace_root, path)?;
    let content = std::fs::read_to_string(&safe_path)?;
    let rel = safe_path
        .strip_prefix(&cfg.workspace_root)
        .unwrap_or(&safe_path)
        .to_string_lossy()
        .replace('\\', "/");

    let agents = load_agent_specs(&cfg.agents_dir);
    let directives = agents
        .get(agent)
        .map(|s| s.system_directives.join("\n"))
        .unwrap_or_default();
    let api_key = LlmClient::load_api_key(cfg.api_key_file.as_deref())?;
    let llm = LlmClient::new(
        cfg.inference_url.clone(),
        cfg.embedding_url.clone(),
        api_key,
        cfg.airgap_mode,
    )?;
    let profile = cfg.active_profile()?;
    let memory = open_memory(cfg)?;

    let mut loop_cfg = FixLoopConfig::new(repo_id, agent);
    loop_cfg.max_iterations = max_iterations;
    let mut provider = LlmPatchProvider { llm, profile, directives };
    let result = run_bounded_fix_loop(
        &loop_cfg,
        &cfg.workspace_root,
        &cfg.rules_dir,
        &[(rel, content)],
        &memory,
        &mut provider,
    )?;

    if format == "json" {
        println!("{}", serde_json::to_string_pretty(&result)?);
    } else {
        println!(
            "Autofix outcome: {:?} | iterations: {}/{} | remaining findings: {}",
            result.outcome,
            result.iterations.len(),
            result.max_iterations_applied,
            result.remaining_findings.len()
        );
    }
    if result.outcome == FixLoopOutcome::BlockedProtectedPath {
        std::process::exit(2);
    }
    Ok(())
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .with_writer(std::io::stderr)
        .init();

    let cli = Cli::parse();
    let cfg = GatewayConfig::from_env();

    match cli.command {
        Commands::Serve { host, port, pipe_only } => run_serve(cfg, host, port, pipe_only).await?,
        Commands::Mcp => {
            let store = open_store(&cfg)?;
            run_mcp_stdio(cfg, store.as_ref()).await?;
        }
        Commands::Acp { agent } => {
            let store = open_store(&cfg)?;
            run_acp_stdio(&agent, cfg, store.as_ref()).await?;
        }
        Commands::Scan { path, repo_id, format } => run_scan(&cfg, &path, &repo_id, &format)?,
        Commands::Index { path, repo_id } => {
            let store = open_store(&cfg)?;
            let profile = cfg.active_profile()?;
            let api_key = LlmClient::load_api_key(cfg.api_key_file.as_deref())?;
            let llm = LlmClient::new(
                cfg.inference_url.clone(),
                cfg.embedding_url.clone(),
                api_key,
                cfg.airgap_mode,
            )?
            .with_runtime(profile.runtime);
            let summary = index_workspace(&repo_id, &path, store.as_ref(), Some(&llm), Some(&profile), "HEAD").await?;
            println!("{}", serde_json::to_string_pretty(&summary)?);
        }
        Commands::VerifyModels { manifest, models_dir } => run_verify_models(&manifest, &models_dir)?,
        Commands::Eval { core_root, baseline, output, format } => {
            run_eval(&core_root, baseline, output, &format).await?;
        }
        Commands::Memory { action } => run_memory(&cfg, action)?,
        Commands::Autofix { agent, path, repo_id, max_iterations, format } => {
            run_autofix(&cfg, &agent, &path, &repo_id, max_iterations, &format)?;
        }
        Commands::Status => {
            let profile = cfg.active_profile()?;
            let api_key = LlmClient::load_api_key(cfg.api_key_file.as_deref())?;
            let llm = LlmClient::new(
                cfg.inference_url.clone(),
                cfg.embedding_url.clone(),
                api_key,
                cfg.airgap_mode,
            )?
            .with_runtime(profile.runtime);
            let probe = llm.health_probe().await;
            let status = json!({
                "env": cfg.env,
                "airgap_mode": cfg.airgap_mode,
                "profile": profile,
                "sqlite_path": cfg.sqlite_path,
                "pipe_name": cfg.pipe_name,
                "inference": probe,
            });
            println!("{}", serde_json::to_string_pretty(&status)?);
        }
    }
    Ok(())
}
