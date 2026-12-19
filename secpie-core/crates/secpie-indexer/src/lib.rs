#![forbid(unsafe_code)]
//! `tree-sitter` structural cAST chunker, ADR loader, and incremental indexer.

use secpie_llm::LlmClient;
use secpie_scanner::classify_layer;
use secpie_store::StoreBackend;
use secpie_types::{AdrRecord, CodeChunk, ModelProfile, Result};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::Path;
use tree_sitter::Parser;
use walkdir::WalkDir;

const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", ".venv", "dist", "build", "data", "models"];

#[derive(Debug, Clone, Serialize)]
pub struct IndexSummary {
    pub repo_id: String,
    pub files_scanned: usize,
    pub chunks_upserted: usize,
    pub chunks_skipped: usize,
    pub adrs_indexed: usize,
    pub embedding_mode: String,
}

fn sha256_hex(text: &str) -> String {
    let mut h = Sha256::new();
    h.update(text.as_bytes());
    hex::encode(h.finalize())
}

fn is_indexable(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()).as_deref(),
        Some("rs" | "py" | "ts" | "tsx" | "js" | "jsx" | "go" | "java" | "md" | "yaml" | "yml" | "sql" | "toml" | "css")
    )
}

pub fn chunk_source(repo_id: &str, rel_path: &str, content: &str, commit_sha: &str) -> Vec<CodeChunk> {
    let layer = classify_layer(rel_path).to_string();
    let ext = Path::new(rel_path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let mut parser = Parser::new();
    let lang_ok = match ext.as_str() {
        "rs" => parser.set_language(&tree_sitter_rust::LANGUAGE.into()).is_ok(),
        "py" => parser.set_language(&tree_sitter_python::LANGUAGE.into()).is_ok(),
        "ts" | "js" | "jsx" => parser
            .set_language(&tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into())
            .is_ok(),
        "tsx" => parser
            .set_language(&tree_sitter_typescript::LANGUAGE_TSX.into())
            .is_ok(),
        _ => false,
    };

    let mut raw_pieces: Vec<(Option<String>, String)> = Vec::new();
    if lang_ok {
        if let Some(tree) = parser.parse(content, None) {
            let root = tree.root_node();
            let mut cursor = root.walk();
            for child in root.children(&mut cursor) {
                if let Ok(text) = child.utf8_text(content.as_bytes()) {
                    let trimmed = text.trim();
                    if trimmed.len() >= 20 {
                        let sym = child
                            .child_by_field_name("name")
                            .and_then(|n| n.utf8_text(content.as_bytes()).ok())
                            .map(ToString::to_string);
                        raw_pieces.push((sym, trimmed.to_string()));
                    }
                }
            }
        }
    }

    if raw_pieces.is_empty() {
        // Fallback line-window chunker (split on ~80 lines for Markdown/SQL/YAML/configs)
        let lines: Vec<&str> = content.lines().collect();
        for window in lines.chunks(80) {
            let text = window.join("\n");
            if !text.trim().is_empty() {
                raw_pieces.push((None, text));
            }
        }
    }

    raw_pieces
        .into_iter()
        .enumerate()
        .map(|(idx, (symbol_name, body))| {
            let truncated: String = body.chars().take(4000).collect();
            let hash = sha256_hex(&truncated);
            let chunk_id = format!("{}::{}#{}", repo_id, rel_path.replace('\\', "/"), idx);
            let token_count = (truncated.len() / 4).max(1) as u32;
            CodeChunk {
                chunk_id,
                repo_id: repo_id.to_string(),
                file_path: rel_path.replace('\\', "/"),
                symbol_name,
                arch_layer: layer.clone(),
                content_hash: hash,
                content: truncated,
                token_count,
                commit_sha: commit_sha.to_string(),
                embedding: Vec::new(),
            }
        })
        .collect()
}

pub async fn index_workspace(
    repo_id: &str,
    root: &Path,
    store: &dyn StoreBackend,
    llm: Option<&LlmClient>,
    profile: Option<&ModelProfile>,
    commit_sha: &str,
) -> Result<IndexSummary> {
    let existing_hashes = store.get_chunk_hashes(repo_id)?;
    let mut files_scanned = 0usize;
    let mut chunks_upserted = 0usize;
    let mut chunks_skipped = 0usize;
    let mut adrs_indexed = 0usize;
    let mut embedding_mode = "bm25_only".to_string();
    let mut embed_online = llm.is_some() && profile.is_some();

    for entry in WalkDir::new(root)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_str().unwrap_or("");
            !(e.file_type().is_dir() && SKIP_DIRS.contains(&name))
        })
        .flatten()
    {
        if !entry.file_type().is_file() || !is_indexable(entry.path()) {
            continue;
        }
        if entry.metadata().is_ok_and(|m| m.len() > 512_000) {
            continue;
        }
        let Ok(content) = std::fs::read_to_string(entry.path()) else {
            continue;
        };
        let rel = entry
            .path()
            .strip_prefix(root)
            .unwrap_or(entry.path())
            .to_string_lossy()
            .replace('\\', "/");
        files_scanned += 1;

        if rel.to_ascii_lowercase().starts_with("docs/") && rel.ends_with(".md") {
            let title = content
                .lines()
                .find(|l| l.starts_with("# "))
                .map(|l| l.trim_start_matches("# ").trim().to_string())
                .unwrap_or_else(|| rel.clone());
            store.upsert_adr(&AdrRecord {
                adr_id: format!("{repo_id}:{rel}"),
                repo_id: repo_id.to_string(),
                title,
                status: "approved".to_string(),
                body_markdown: content.chars().take(16_000).collect(),
                layer_constraints_json: "{}".to_string(),
                approved_by: None,
            })?;
            adrs_indexed += 1;
        }

        let chunks = chunk_source(repo_id, &rel, &content, commit_sha);
        for mut chunk in chunks {
            if existing_hashes.get(&chunk.chunk_id) == Some(&chunk.content_hash) {
                chunks_skipped += 1;
                continue;
            }
            if embed_online {
                if let (Some(client), Some(prof)) = (llm, profile) {
                    match client.embed(prof, &chunk.content).await {
                        Ok(vec) => {
                            chunk.embedding = vec;
                            embedding_mode = "hybrid_bm25_vector".to_string();
                        }
                        Err(_) => {
                            // Embedding server unreachable — degrade transparently to BM25.
                            embed_online = false;
                        }
                    }
                }
            }
            store.upsert_chunk(&chunk)?;
            chunks_upserted += 1;
        }
    }

    Ok(IndexSummary {
        repo_id: repo_id.to_string(),
        files_scanned,
        chunks_upserted,
        chunks_skipped,
        adrs_indexed,
        embedding_mode,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use secpie_store::SqliteStore;

    #[tokio::test]
    async fn incremental_indexing_skips_unchanged_chunks_and_loads_adrs() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("docs")).unwrap();
        std::fs::create_dir_all(dir.path().join("src")).unwrap();
        std::fs::write(dir.path().join("docs/01-adr.md"), "# Sample ADR\nUse parameterized SQL.").unwrap();
        std::fs::write(
            dir.path().join("src/lib.rs"),
            "pub fn charge_payment(amount: u64) -> u64 { amount + 1 }\n",
        )
        .unwrap();

        let store = SqliteStore::open_in_memory().unwrap();
        let first = index_workspace("demo", dir.path(), &store, None, None, "HEAD").await.unwrap();
        assert_eq!(first.adrs_indexed, 1);
        assert!(first.chunks_upserted >= 2);
        assert_eq!(first.embedding_mode, "bm25_only");

        let second = index_workspace("demo", dir.path(), &store, None, None, "HEAD").await.unwrap();
        assert_eq!(second.chunks_upserted, 0);
        assert!(second.chunks_skipped >= 2);
    }
}
