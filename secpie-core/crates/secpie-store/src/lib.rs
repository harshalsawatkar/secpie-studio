#![forbid(unsafe_code)]
//! Embedded SQLite + FTS5 + float32 cosine vector store with AES-256-GCM field encryption
//! and append-only triggers on `audit_events`.
//!
//! Mirrors `deploy/sql/001_init_schema.sql` 1:1 so Postgres+pgvector plugs in via `StoreBackend`.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use rand::rngs::OsRng;
use rand::RngCore;
use rusqlite::{params, Connection, OptionalExtension};
use secpie_sandbox::{dpapi_protect, dpapi_unprotect};
use secpie_types::{
    AdrRecord, AuditEvent, CodeChunk, Finding, ProvenanceTag, Result, SearchHit, SecPieError,
    Severity,
};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::Mutex;

const ENC_PREFIX: &str = "enc:v1:";

pub trait StoreBackend: Send + Sync {
    fn record_audit_event(&self, event: &AuditEvent) -> Result<()>;
    fn list_audit_events(&self, limit: usize) -> Result<Vec<AuditEvent>>;
    fn record_provenance(&self, tag: &ProvenanceTag) -> Result<()>;
    fn list_provenance(&self, repo_id: Option<&str>) -> Result<Vec<ProvenanceTag>>;
    fn record_finding(&self, repo_id: &str, commit_sha: &str, finding: &Finding) -> Result<()>;
    fn list_findings(&self, repo_id: Option<&str>, limit: usize) -> Result<Vec<Finding>>;
    fn upsert_chunk(&self, chunk: &CodeChunk) -> Result<()>;
    fn get_chunk_hashes(&self, repo_id: &str) -> Result<HashMap<String, String>>;
    fn delete_chunks_for_file(&self, repo_id: &str, file_path: &str) -> Result<()>;
    fn hybrid_search(
        &self,
        repo_id: &str,
        query: &str,
        query_embedding: &[f32],
        layers: &[String],
        limit: usize,
    ) -> Result<Vec<SearchHit>>;
    fn upsert_adr(&self, adr: &AdrRecord) -> Result<()>;
    fn list_adrs(&self, repo_id: &str) -> Result<Vec<AdrRecord>>;
}

pub struct FieldCipher {
    cipher: Aes256Gcm,
}

impl FieldCipher {
    pub fn from_key_bytes(key: &[u8; 32]) -> Result<Self> {
        let cipher = Aes256Gcm::new_from_slice(key)
            .map_err(|e| SecPieError::Storage(format!("Invalid AES-256-GCM key: {e}")))?;
        Ok(Self { cipher })
    }

    pub fn load_or_create(key_path: &Path) -> Result<Self> {
        if key_path.exists() {
            let sealed = std::fs::read(key_path)?;
            let plain = dpapi_unprotect(&sealed)?;
            let key: [u8; 32] = plain.try_into().map_err(|_| {
                SecPieError::Storage("Unprotected master key has invalid length".to_string())
            })?;
            return Self::from_key_bytes(&key);
        }
        if let Some(parent) = key_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut key = [0u8; 32];
        OsRng.fill_bytes(&mut key);
        let sealed = dpapi_protect(&key)?;
        std::fs::write(key_path, sealed)?;
        Self::from_key_bytes(&key)
    }

    pub fn ephemeral() -> Result<Self> {
        let mut key = [0u8; 32];
        OsRng.fill_bytes(&mut key);
        Self::from_key_bytes(&key)
    }

    pub fn encrypt(&self, plaintext: &str) -> Result<String> {
        let mut nonce_bytes = [0u8; 12];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ct = self
            .cipher
            .encrypt(nonce, plaintext.as_bytes())
            .map_err(|e| SecPieError::Storage(format!("AES-256-GCM encrypt failed: {e}")))?;
        let mut payload = Vec::with_capacity(12 + ct.len());
        payload.extend_from_slice(&nonce_bytes);
        payload.extend_from_slice(&ct);
        Ok(format!("{ENC_PREFIX}{}", B64.encode(payload)))
    }

    pub fn decrypt(&self, value: &str) -> Result<String> {
        let Some(encoded) = value.strip_prefix(ENC_PREFIX) else {
            return Ok(value.to_string());
        };
        let payload = B64
            .decode(encoded)
            .map_err(|e| SecPieError::Storage(format!("Corrupt encrypted field base64: {e}")))?;
        if payload.len() < 12 {
            return Err(SecPieError::Storage(
                "Corrupt encrypted field: truncated nonce".to_string(),
            ));
        }
        let (nonce_bytes, ct) = payload.split_at(12);
        let pt = self
            .cipher
            .decrypt(Nonce::from_slice(nonce_bytes), ct)
            .map_err(|_| SecPieError::Storage("AES-256-GCM authentication tag mismatch".to_string()))?;
        String::from_utf8(pt)
            .map_err(|e| SecPieError::Storage(format!("Decrypted field is not UTF-8: {e}")))
    }
}

pub struct SqliteStore {
    conn: Mutex<Connection>,
    cipher: FieldCipher,
}

impl SqliteStore {
    pub fn open(db_path: &Path) -> Result<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let key_path = db_path.with_extension("key.dpapi");
        let cipher = FieldCipher::load_or_create(&key_path)?;
        let conn = Connection::open(db_path)
            .map_err(|e| SecPieError::Storage(format!("SQLite open failed: {e}")))?;
        let store = Self {
            conn: Mutex::new(conn),
            cipher,
        };
        store.init_schema()?;
        Ok(store)
    }

    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()
            .map_err(|e| SecPieError::Storage(format!("SQLite in-memory open failed: {e}")))?;
        let store = Self {
            conn: Mutex::new(conn),
            cipher: FieldCipher::ephemeral()?,
        };
        store.init_schema()?;
        Ok(store)
    }

    fn init_schema(&self) -> Result<()> {
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS repositories (
                repo_id          TEXT PRIMARY KEY,
                display_name     TEXT NOT NULL,
                default_branch   TEXT NOT NULL DEFAULT 'main',
                last_indexed_sha TEXT
            );

            CREATE TABLE IF NOT EXISTS code_chunks (
                chunk_id         TEXT PRIMARY KEY,
                repo_id          TEXT NOT NULL,
                file_path        TEXT NOT NULL,
                symbol_name      TEXT,
                arch_layer       TEXT NOT NULL,
                content_hash     TEXT NOT NULL,
                content          TEXT NOT NULL,
                token_count      INTEGER NOT NULL,
                embedding_blob   BLOB,
                commit_sha       TEXT NOT NULL,
                updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE INDEX IF NOT EXISTS idx_code_chunks_repo_layer ON code_chunks(repo_id, arch_layer);
            CREATE INDEX IF NOT EXISTS idx_code_chunks_repo_file ON code_chunks(repo_id, file_path);

            CREATE VIRTUAL TABLE IF NOT EXISTS code_chunks_fts USING fts5(
                chunk_id UNINDEXED,
                repo_id UNINDEXED,
                arch_layer UNINDEXED,
                symbol_name,
                content
            );

            CREATE TABLE IF NOT EXISTS adrs (
                adr_id                 TEXT PRIMARY KEY,
                repo_id                TEXT NOT NULL,
                title                  TEXT NOT NULL,
                status                 TEXT NOT NULL,
                body_markdown_enc      TEXT NOT NULL,
                layer_constraints_json TEXT NOT NULL DEFAULT '{}',
                approved_by            TEXT,
                updated_at             TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS scan_findings (
                finding_id          TEXT PRIMARY KEY,
                repo_id             TEXT NOT NULL,
                commit_sha          TEXT NOT NULL,
                rule_id             TEXT NOT NULL,
                rule_pack           TEXT NOT NULL,
                source_engine       TEXT NOT NULL,
                file_path           TEXT NOT NULL,
                line_start          INTEGER NOT NULL,
                severity            TEXT NOT NULL,
                message             TEXT NOT NULL,
                excerpt_enc         TEXT,
                controls_json       TEXT NOT NULL DEFAULT '[]',
                created_at          TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS ai_provenance_tags (
                tag_id              TEXT PRIMARY KEY,
                repo_id             TEXT NOT NULL,
                commit_sha          TEXT,
                pr_ref              TEXT,
                file_path           TEXT NOT NULL,
                line_ranges_json    TEXT NOT NULL DEFAULT '[]',
                agent_id            TEXT NOT NULL,
                model_profile_id    TEXT NOT NULL,
                rule_pack_version   TEXT NOT NULL DEFAULT '1.0.0',
                actor_user_id       TEXT NOT NULL,
                created_at          TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS audit_events (
                event_id               TEXT PRIMARY KEY,
                created_at             TEXT NOT NULL,
                actor_user_id          TEXT NOT NULL,
                sso_group              TEXT NOT NULL,
                agent_id               TEXT,
                model_profile_id       TEXT NOT NULL,
                prompt_sha256          TEXT,
                redacted_entities_json TEXT NOT NULL DEFAULT '{}',
                human_override_reason  TEXT,
                ci_platform            TEXT,
                pr_ref                 TEXT
            );

            CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_update
            BEFORE UPDATE ON audit_events
            BEGIN
                SELECT RAISE(ABORT, 'audit_events is append-only; UPDATE is prohibited');
            END;

            CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_delete
            BEFORE DELETE ON audit_events
            BEGIN
                SELECT RAISE(ABORT, 'audit_events is append-only; DELETE is prohibited');
            END;
            "#,
        )
        .map_err(|e| SecPieError::Storage(format!("Schema init failed: {e}")))?;
        Ok(())
    }

    pub fn raw_exec_for_test(&self, sql: &str) -> Result<()> {
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        conn.execute(sql, [])
            .map_err(|e| SecPieError::Storage(e.to_string()))?;
        Ok(())
    }
}

fn encode_f32_slice(vec: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(vec.len() * 4);
    for &v in vec {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

fn decode_f32_slice(bytes: &[u8]) -> Vec<f32> {
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .copied()
        .map(f32::from_le_bytes)
        .collect()
}

fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let mut dot = 0.0f32;
    let mut na = 0.0f32;
    let mut nb = 0.0f32;
    for (x, y) in a.iter().zip(b.iter()) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    let denom = na.sqrt() * nb.sqrt();
    if denom <= f32::EPSILON {
        0.0
    } else {
        dot / denom
    }
}

fn sanitize_fts_query(raw: &str) -> String {
    let terms: Vec<String> = raw
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|t| t.len() >= 2)
        .take(12)
        .map(|t| format!("\"{t}\""))
        .collect();
    terms.join(" OR ")
}

fn parse_severity(s: &str) -> Severity {
    match s.to_ascii_lowercase().as_str() {
        "critical" => Severity::Critical,
        "high" => Severity::High,
        "medium" => Severity::Medium,
        _ => Severity::Low,
    }
}

impl StoreBackend for SqliteStore {
    fn record_audit_event(&self, event: &AuditEvent) -> Result<()> {
        let redacted_json = serde_json::to_string(&event.redacted_entities)?;
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        conn.execute(
            r#"INSERT INTO audit_events (
                event_id, created_at, actor_user_id, sso_group, agent_id,
                model_profile_id, prompt_sha256, redacted_entities_json,
                human_override_reason, ci_platform, pr_ref
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)"#,
            params![
                event.event_id,
                event.created_at,
                event.actor_user_id,
                event.sso_group,
                event.agent_id,
                event.model_profile_id,
                event.prompt_sha256,
                redacted_json,
                event.human_override_reason,
                event.ci_platform,
                event.pr_ref,
            ],
        )
        .map_err(|e| SecPieError::Storage(format!("Failed to record audit event: {e}")))?;
        Ok(())
    }

    fn list_audit_events(&self, limit: usize) -> Result<Vec<AuditEvent>> {
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        let mut stmt = conn
            .prepare(
                r#"SELECT event_id, created_at, actor_user_id, sso_group, agent_id,
                          model_profile_id, prompt_sha256, redacted_entities_json,
                          human_override_reason, ci_platform, pr_ref
                   FROM audit_events
                   ORDER BY created_at DESC
                   LIMIT ?1"#,
            )
            .map_err(|e| SecPieError::Storage(e.to_string()))?;

        let rows = stmt
            .query_map(params![limit.min(500) as i64], |row| {
                let redacted_raw: String = row.get(7)?;
                let redacted_entities: BTreeMap<String, usize> =
                    serde_json::from_str(&redacted_raw).unwrap_or_default();
                Ok(AuditEvent {
                    event_id: row.get(0)?,
                    created_at: row.get(1)?,
                    actor_user_id: row.get(2)?,
                    sso_group: row.get(3)?,
                    agent_id: row.get(4)?,
                    model_profile_id: row.get(5)?,
                    prompt_sha256: row.get(6)?,
                    redacted_entities,
                    human_override_reason: row.get(8)?,
                    ci_platform: row.get(9)?,
                    pr_ref: row.get(10)?,
                })
            })
            .map_err(|e| SecPieError::Storage(e.to_string()))?;

        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|e| SecPieError::Storage(e.to_string()))
    }

    fn record_provenance(&self, tag: &ProvenanceTag) -> Result<()> {
        let ranges_json = serde_json::to_string(&tag.line_ranges)?;
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        conn.execute(
            r#"INSERT INTO ai_provenance_tags (
                tag_id, repo_id, commit_sha, pr_ref, file_path, line_ranges_json,
                agent_id, model_profile_id, rule_pack_version, actor_user_id, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)"#,
            params![
                tag.tag_id,
                tag.repo_id,
                tag.commit_sha,
                tag.pr_ref,
                tag.file_path,
                ranges_json,
                tag.agent_id,
                tag.model_profile_id,
                tag.rule_pack_version,
                tag.actor_user_id,
                tag.created_at,
            ],
        )
        .map_err(|e| SecPieError::Storage(format!("Failed to record provenance: {e}")))?;
        Ok(())
    }

    fn list_provenance(&self, repo_id: Option<&str>) -> Result<Vec<ProvenanceTag>> {
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        let map_row = |row: &rusqlite::Row<'_>| -> rusqlite::Result<ProvenanceTag> {
            let ranges_raw: String = row.get(5)?;
            let line_ranges: Vec<[u32; 2]> = serde_json::from_str(&ranges_raw).unwrap_or_default();
            Ok(ProvenanceTag {
                tag_id: row.get(0)?,
                repo_id: row.get(1)?,
                commit_sha: row.get(2)?,
                pr_ref: row.get(3)?,
                file_path: row.get(4)?,
                line_ranges,
                agent_id: row.get(6)?,
                model_profile_id: row.get(7)?,
                rule_pack_version: row.get(8)?,
                actor_user_id: row.get(9)?,
                created_at: row.get(10)?,
            })
        };

        let result = if let Some(rid) = repo_id {
            let mut stmt = conn
                .prepare(
                    r#"SELECT tag_id, repo_id, commit_sha, pr_ref, file_path, line_ranges_json,
                              agent_id, model_profile_id, rule_pack_version, actor_user_id, created_at
                       FROM ai_provenance_tags
                       WHERE repo_id = ?1
                       ORDER BY created_at DESC LIMIT 200"#,
                )
                .map_err(|e| SecPieError::Storage(e.to_string()))?;
            let iter = stmt
                .query_map(params![rid], map_row)
                .map_err(|e| SecPieError::Storage(e.to_string()))?;
            iter.collect::<std::result::Result<Vec<_>, _>>()
        } else {
            let mut stmt = conn
                .prepare(
                    r#"SELECT tag_id, repo_id, commit_sha, pr_ref, file_path, line_ranges_json,
                              agent_id, model_profile_id, rule_pack_version, actor_user_id, created_at
                       FROM ai_provenance_tags
                       ORDER BY created_at DESC LIMIT 200"#,
                )
                .map_err(|e| SecPieError::Storage(e.to_string()))?;
            let iter = stmt
                .query_map([], map_row)
                .map_err(|e| SecPieError::Storage(e.to_string()))?;
            iter.collect::<std::result::Result<Vec<_>, _>>()
        };

        result.map_err(|e| SecPieError::Storage(e.to_string()))
    }

    fn record_finding(&self, repo_id: &str, commit_sha: &str, finding: &Finding) -> Result<()> {
        let excerpt_enc = match &finding.excerpt {
            Some(ex) => Some(self.cipher.encrypt(ex)?),
            None => None,
        };
        let controls_json = serde_json::to_string(&finding.compliance_controls)?;
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        conn.execute(
            r#"INSERT OR REPLACE INTO scan_findings (
                finding_id, repo_id, commit_sha, rule_id, rule_pack, source_engine,
                file_path, line_start, severity, message, excerpt_enc, controls_json
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)"#,
            params![
                finding.finding_id,
                repo_id,
                commit_sha,
                finding.rule_id,
                finding.rule_pack,
                finding.source_engine,
                finding.file_path,
                finding.line_start,
                finding.severity.as_str(),
                finding.message,
                excerpt_enc,
                controls_json,
            ],
        )
        .map_err(|e| SecPieError::Storage(format!("Failed to record finding: {e}")))?;
        Ok(())
    }

    fn list_findings(&self, repo_id: Option<&str>, limit: usize) -> Result<Vec<Finding>> {
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        let mut raw_rows: Vec<(Finding, Option<String>)> = Vec::new();
        let mut push_row = |row: &rusqlite::Row<'_>| -> rusqlite::Result<(Finding, Option<String>)> {
            let sev: String = row.get(6)?;
            let controls_raw: String = row.get(9)?;
            let controls: Vec<String> = serde_json::from_str(&controls_raw).unwrap_or_default();
            Ok((
                Finding {
                    finding_id: row.get(0)?,
                    rule_id: row.get(1)?,
                    rule_pack: row.get(2)?,
                    source_engine: row.get(3)?,
                    file_path: row.get(4)?,
                    line_start: row.get(5)?,
                    severity: parse_severity(&sev),
                    message: row.get(7)?,
                    excerpt: None,
                    compliance_controls: controls,
                },
                row.get(8)?,
            ))
        };

        if let Some(rid) = repo_id {
            let mut stmt = conn
                .prepare(
                    r#"SELECT finding_id, rule_id, rule_pack, source_engine, file_path,
                              line_start, severity, message, excerpt_enc, controls_json
                       FROM scan_findings WHERE repo_id = ?1
                       ORDER BY created_at DESC LIMIT ?2"#,
                )
                .map_err(|e| SecPieError::Storage(e.to_string()))?;
            let iter = stmt
                .query_map(params![rid, limit.min(500) as i64], &mut push_row)
                .map_err(|e| SecPieError::Storage(e.to_string()))?;
            for item in iter {
                raw_rows.push(item.map_err(|e| SecPieError::Storage(e.to_string()))?);
            }
        } else {
            let mut stmt = conn
                .prepare(
                    r#"SELECT finding_id, rule_id, rule_pack, source_engine, file_path,
                              line_start, severity, message, excerpt_enc, controls_json
                       FROM scan_findings ORDER BY created_at DESC LIMIT ?1"#,
                )
                .map_err(|e| SecPieError::Storage(e.to_string()))?;
            let iter = stmt
                .query_map(params![limit.min(500) as i64], &mut push_row)
                .map_err(|e| SecPieError::Storage(e.to_string()))?;
            for item in iter {
                raw_rows.push(item.map_err(|e| SecPieError::Storage(e.to_string()))?);
            }
        }

        let mut out = Vec::with_capacity(raw_rows.len());
        for (mut finding, excerpt_enc) in raw_rows {
            if let Some(enc) = excerpt_enc {
                finding.excerpt = Some(self.cipher.decrypt(&enc)?);
            }
            out.push(finding);
        }
        Ok(out)
    }

    fn upsert_chunk(&self, chunk: &CodeChunk) -> Result<()> {
        let blob = if chunk.embedding.is_empty() {
            None
        } else {
            Some(encode_f32_slice(&chunk.embedding))
        };
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        conn.execute(
            r#"INSERT OR REPLACE INTO code_chunks (
                chunk_id, repo_id, file_path, symbol_name, arch_layer,
                content_hash, content, token_count, embedding_blob, commit_sha
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"#,
            params![
                chunk.chunk_id,
                chunk.repo_id,
                chunk.file_path,
                chunk.symbol_name,
                chunk.arch_layer,
                chunk.content_hash,
                chunk.content,
                chunk.token_count,
                blob,
                chunk.commit_sha,
            ],
        )
        .map_err(|e| SecPieError::Storage(e.to_string()))?;

        let _ = conn.execute(
            "DELETE FROM code_chunks_fts WHERE chunk_id = ?1",
            params![chunk.chunk_id],
        );
        conn.execute(
            "INSERT INTO code_chunks_fts (chunk_id, repo_id, arch_layer, symbol_name, content) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                chunk.chunk_id,
                chunk.repo_id,
                chunk.arch_layer,
                chunk.symbol_name.clone().unwrap_or_default(),
                chunk.content,
            ],
        )
        .map_err(|e| SecPieError::Storage(e.to_string()))?;
        Ok(())
    }

    fn get_chunk_hashes(&self, repo_id: &str) -> Result<HashMap<String, String>> {
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        let mut stmt = conn
            .prepare("SELECT chunk_id, content_hash FROM code_chunks WHERE repo_id = ?1")
            .map_err(|e| SecPieError::Storage(e.to_string()))?;
        let mut map = HashMap::new();
        let rows = stmt
            .query_map(params![repo_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| SecPieError::Storage(e.to_string()))?;
        for item in rows {
            let (id, hash) = item.map_err(|e| SecPieError::Storage(e.to_string()))?;
            map.insert(id, hash);
        }
        Ok(map)
    }

    fn delete_chunks_for_file(&self, repo_id: &str, file_path: &str) -> Result<()> {
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        let mut stmt = conn
            .prepare("SELECT chunk_id FROM code_chunks WHERE repo_id = ?1 AND file_path = ?2")
            .map_err(|e| SecPieError::Storage(e.to_string()))?;
        let ids: Vec<String> = stmt
            .query_map(params![repo_id, file_path], |r| r.get(0))
            .map_err(|e| SecPieError::Storage(e.to_string()))?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|e| SecPieError::Storage(e.to_string()))?;
        for id in &ids {
            let _ = conn.execute("DELETE FROM code_chunks_fts WHERE chunk_id = ?1", params![id]);
        }
        conn.execute(
            "DELETE FROM code_chunks WHERE repo_id = ?1 AND file_path = ?2",
            params![repo_id, file_path],
        )
        .map_err(|e| SecPieError::Storage(e.to_string()))?;
        Ok(())
    }

    fn hybrid_search(
        &self,
        repo_id: &str,
        query: &str,
        query_embedding: &[f32],
        layers: &[String],
        limit: usize,
    ) -> Result<Vec<SearchHit>> {
        let layer_filter_all = layers.is_empty() || layers.iter().any(|l| l == "*");
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;

        // 1. BM25 ranks from FTS5
        let mut rrf_scores: HashMap<String, f32> = HashMap::new();
        let fts_q = sanitize_fts_query(query);
        if !fts_q.is_empty() {
            if let Ok(mut stmt) = conn.prepare(
                r#"SELECT chunk_id, arch_layer FROM code_chunks_fts
                   WHERE code_chunks_fts MATCH ?1 AND repo_id = ?2
                   ORDER BY bm25(code_chunks_fts)
                   LIMIT 50"#,
            ) {
                if let Ok(rows) = stmt.query_map(params![fts_q, repo_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                }) {
                    let mut rank = 0usize;
                    for item in rows.flatten() {
                        if layer_filter_all || layers.contains(&item.1) {
                            rank += 1;
                            *rrf_scores.entry(item.0).or_insert(0.0) += 1.0 / (60.0 + rank as f32);
                        }
                    }
                }
            }
        }

        // 2. Vector cosine ranks when query_embedding is provided
        if !query_embedding.is_empty() {
            let mut stmt = conn
                .prepare(
                    "SELECT chunk_id, arch_layer, embedding_blob FROM code_chunks WHERE repo_id = ?1 AND embedding_blob IS NOT NULL",
                )
                .map_err(|e| SecPieError::Storage(e.to_string()))?;
            let mut scored: Vec<(String, f32)> = Vec::new();
            let rows = stmt
                .query_map(params![repo_id], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Vec<u8>>(2)?,
                    ))
                })
                .map_err(|e| SecPieError::Storage(e.to_string()))?;
            for item in rows.flatten() {
                if !layer_filter_all && !layers.contains(&item.1) {
                    continue;
                }
                let emb = decode_f32_slice(&item.2);
                let sim = cosine_similarity(query_embedding, &emb);
                if sim > 0.0 {
                    scored.push((item.0, sim));
                }
            }
            scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
            for (idx, (id, _sim)) in scored.into_iter().take(50).enumerate() {
                *rrf_scores.entry(id).or_insert(0.0) += 1.0 / (60.0 + (idx + 1) as f32);
            }
        }

        let mut ranked: Vec<(String, f32)> = rrf_scores.into_iter().collect();
        ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

        let mut hits = Vec::new();
        for (id, score) in ranked.into_iter().take(limit.max(1)) {
            let row = conn
                .query_row(
                    "SELECT chunk_id, file_path, symbol_name, arch_layer, content FROM code_chunks WHERE chunk_id = ?1",
                    params![id],
                    |r| {
                        Ok(SearchHit {
                            chunk_id: r.get(0)?,
                            file_path: r.get(1)?,
                            symbol_name: r.get(2)?,
                            arch_layer: r.get(3)?,
                            content: r.get(4)?,
                            score,
                        })
                    },
                )
                .optional()
                .map_err(|e| SecPieError::Storage(e.to_string()))?;
            if let Some(hit) = row {
                hits.push(hit);
            }
        }
        Ok(hits)
    }

    fn upsert_adr(&self, adr: &AdrRecord) -> Result<()> {
        let body_enc = self.cipher.encrypt(&adr.body_markdown)?;
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        conn.execute(
            r#"INSERT OR REPLACE INTO adrs (
                adr_id, repo_id, title, status, body_markdown_enc, layer_constraints_json, approved_by
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"#,
            params![
                adr.adr_id,
                adr.repo_id,
                adr.title,
                adr.status,
                body_enc,
                adr.layer_constraints_json,
                adr.approved_by,
            ],
        )
        .map_err(|e| SecPieError::Storage(e.to_string()))?;
        Ok(())
    }

    fn list_adrs(&self, repo_id: &str) -> Result<Vec<AdrRecord>> {
        let conn = self.conn.lock().map_err(|_| SecPieError::Storage("DB lock poisoned".into()))?;
        let mut stmt = conn
            .prepare(
                "SELECT adr_id, repo_id, title, status, body_markdown_enc, layer_constraints_json, approved_by FROM adrs WHERE repo_id = ?1 ORDER BY adr_id",
            )
            .map_err(|e| SecPieError::Storage(e.to_string()))?;
        let raw: Vec<(AdrRecord, String)> = stmt
            .query_map(params![repo_id], |r| {
                Ok((
                    AdrRecord {
                        adr_id: r.get(0)?,
                        repo_id: r.get(1)?,
                        title: r.get(2)?,
                        status: r.get(3)?,
                        body_markdown: String::new(),
                        layer_constraints_json: r.get(5)?,
                        approved_by: r.get(6)?,
                    },
                    r.get(4)?,
                ))
            })
            .map_err(|e| SecPieError::Storage(e.to_string()))?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|e| SecPieError::Storage(e.to_string()))?;

        let mut out = Vec::with_capacity(raw.len());
        for (mut rec, enc) in raw {
            rec.body_markdown = self.cipher.decrypt(&enc)?;
            out.push(rec);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn field_cipher_roundtrip_and_tamper_reject() {
        let cipher = FieldCipher::ephemeral().unwrap();
        let ct = cipher.encrypt("sensitive architectural note").unwrap();
        assert!(ct.starts_with(ENC_PREFIX));
        assert_eq!(cipher.decrypt(&ct).unwrap(), "sensitive architectural note");

        let mut tampered = ct.clone();
        let last = tampered.pop().unwrap();
        tampered.push(if last == 'A' { 'B' } else { 'A' });
        assert!(cipher.decrypt(&tampered).is_err());
    }

    #[test]
    fn audit_events_are_append_only() {
        let store = SqliteStore::open_in_memory().unwrap();
        let ev = AuditEvent::new(
            "bob".into(),
            "eng-payments".into(),
            "local-rtx3080".into(),
            Some("backend-expert".into()),
            Some("abc123".into()),
            BTreeMap::new(),
        );
        store.record_audit_event(&ev).unwrap();
        assert!(store
            .raw_exec_for_test("UPDATE audit_events SET actor_user_id = 'mallory'")
            .is_err());
        assert!(store.raw_exec_for_test("DELETE FROM audit_events").is_err());
        assert_eq!(store.list_audit_events(10).unwrap().len(), 1);
    }

    #[test]
    fn hybrid_search_combines_bm25_and_vector_cosine() {
        let store = SqliteStore::open_in_memory().unwrap();
        store
            .upsert_chunk(&CodeChunk {
                chunk_id: "c1".into(),
                repo_id: "r1".into(),
                file_path: "api/payments.rs".into(),
                symbol_name: Some("charge_card".into()),
                arch_layer: "api".into(),
                content_hash: "h1".into(),
                content: "fn charge_card() { mask_pan(); }".into(),
                token_count: 8,
                commit_sha: "HEAD".into(),
                embedding: vec![1.0, 0.0, 0.0],
            })
            .unwrap();
        store
            .upsert_chunk(&CodeChunk {
                chunk_id: "c2".into(),
                repo_id: "r1".into(),
                file_path: "ui/button.tsx".into(),
                symbol_name: Some("Button".into()),
                arch_layer: "ui".into(),
                content_hash: "h2".into(),
                content: "export const Button = () => <button/>;".into(),
                token_count: 9,
                commit_sha: "HEAD".into(),
                embedding: vec![0.0, 1.0, 0.0],
            })
            .unwrap();

        let hits = store
            .hybrid_search("r1", "charge_card", &[0.95, 0.05, 0.0], &["api".into()], 5)
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].chunk_id, "c1");
    }
}
