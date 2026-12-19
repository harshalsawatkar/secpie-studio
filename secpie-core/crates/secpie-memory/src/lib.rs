#![forbid(unsafe_code)]
//! Encrypted, pre-scrubbed SQLite memory store for SecPie coding agents.
//!
//! Security invariants:
//! - Every `remember()` call runs `secpie_scrub::scrub_text` on content and tags BEFORE encryption.
//! - Content is encrypted at rest via `secpie_store::FieldCipher` (AES-256-GCM; DPAPI-wrapped key
//!   for file-backed databases at `<db>.key.dpapi`, ephemeral key for in-memory stores).
//! - Expired entries are excluded from `recall()` and removed by `prune_expired()`.

use chrono::{DateTime, Utc};
use rusqlite::{params, Connection};
use secpie_scrub::scrub_text;
use secpie_store::FieldCipher;
use secpie_types::{Result, SecPieError};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;
use uuid::Uuid;

#[cfg(test)]
mod tests;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MemoryKind {
    Lesson,
    VerifiedFix,
    Convention,
    UserCorrection,
}

impl MemoryKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Lesson => "lesson",
            Self::VerifiedFix => "verified_fix",
            Self::Convention => "convention",
            Self::UserCorrection => "user_correction",
        }
    }

    pub fn parse(raw: &str) -> Result<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "lesson" => Ok(Self::Lesson),
            "verified_fix" => Ok(Self::VerifiedFix),
            "convention" => Ok(Self::Convention),
            "user_correction" => Ok(Self::UserCorrection),
            other => Err(SecPieError::InvalidInput(format!(
                "Unknown memory kind '{other}'"
            ))),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryEntry {
    pub entry_id: String,
    pub repo_id: String,
    pub agent_id: String,
    pub kind: MemoryKind,
    #[serde(default)]
    pub tags: Vec<String>,
    pub content: String,
    pub confidence: f32,
    pub hits: u32,
    pub created_at: String,
    pub expires_at: Option<String>,
}

impl MemoryEntry {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        repo_id: impl Into<String>,
        agent_id: impl Into<String>,
        kind: MemoryKind,
        tags: Vec<String>,
        content: impl Into<String>,
        confidence: f32,
        expires_at: Option<String>,
    ) -> Self {
        Self {
            entry_id: Uuid::new_v4().to_string(),
            repo_id: repo_id.into(),
            agent_id: agent_id.into(),
            kind,
            tags,
            content: content.into(),
            confidence: sanitize_confidence(confidence),
            hits: 0,
            created_at: Utc::now().to_rfc3339(),
            expires_at,
        }
    }
}

pub struct MemoryStore {
    conn: Mutex<Connection>,
    cipher: FieldCipher,
}

impl MemoryStore {
    pub fn open(db_path: &Path) -> Result<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let key_path = db_path.with_extension("key.dpapi");
        let cipher = FieldCipher::load_or_create(&key_path)?;
        let conn = Connection::open(db_path)
            .map_err(|e| SecPieError::Storage(format!("Memory DB open failed: {e}")))?;
        let store = Self {
            conn: Mutex::new(conn),
            cipher,
        };
        store.init_schema()?;
        Ok(store)
    }

    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()
            .map_err(|e| SecPieError::Storage(format!("Memory DB in-memory open failed: {e}")))?;
        let store = Self {
            conn: Mutex::new(conn),
            cipher: FieldCipher::ephemeral()?,
        };
        store.init_schema()?;
        Ok(store)
    }

    fn init_schema(&self) -> Result<()> {
        let conn = self.lock_conn()?;
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS agent_memory (
                entry_id    TEXT PRIMARY KEY,
                repo_id     TEXT NOT NULL,
                agent_id    TEXT NOT NULL,
                kind        TEXT NOT NULL,
                tags_json   TEXT NOT NULL DEFAULT '[]',
                content_enc TEXT NOT NULL,
                confidence  REAL NOT NULL DEFAULT 0.7,
                hits        INTEGER NOT NULL DEFAULT 0,
                created_at  TEXT NOT NULL,
                expires_at  TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_agent_memory_repo_agent
                ON agent_memory(repo_id, agent_id);
            "#,
        )
        .map_err(|e| SecPieError::Storage(format!("Memory schema init failed: {e}")))?;
        Ok(())
    }

    fn lock_conn(&self) -> Result<std::sync::MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| SecPieError::Storage("Memory DB lock poisoned".to_string()))
    }

    /// Scrubs sensitive data, encrypts content with `FieldCipher`, and persists the entry.
    pub fn remember(&self, entry: &MemoryEntry) -> Result<MemoryEntry> {
        let repo_id = entry.repo_id.trim();
        let agent_id = entry.agent_id.trim();
        if repo_id.is_empty() || agent_id.is_empty() {
            return Err(SecPieError::InvalidInput(
                "Memory entry repo_id and agent_id must be non-empty".to_string(),
            ));
        }
        if let Some(exp) = &entry.expires_at {
            DateTime::parse_from_rfc3339(exp).map_err(|e| {
                SecPieError::InvalidInput(format!("Invalid expires_at RFC3339 '{exp}': {e}"))
            })?;
        }

        let clean_content = scrub_text(&entry.content).text;
        let clean_tags: Vec<String> = entry.tags.iter().map(|t| scrub_text(t).text).collect();
        let stored = MemoryEntry {
            entry_id: if entry.entry_id.trim().is_empty() {
                Uuid::new_v4().to_string()
            } else {
                entry.entry_id.clone()
            },
            repo_id: repo_id.to_string(),
            agent_id: agent_id.to_string(),
            kind: entry.kind,
            tags: clean_tags,
            content: clean_content,
            confidence: sanitize_confidence(entry.confidence),
            hits: entry.hits,
            created_at: if entry.created_at.trim().is_empty() {
                Utc::now().to_rfc3339()
            } else {
                entry.created_at.clone()
            },
            expires_at: entry.expires_at.clone(),
        };

        let tags_json = serde_json::to_string(&stored.tags)?;
        let content_enc = self.cipher.encrypt(&stored.content)?;
        let conn = self.lock_conn()?;
        conn.execute(
            r#"INSERT OR REPLACE INTO agent_memory (
                entry_id, repo_id, agent_id, kind, tags_json,
                content_enc, confidence, hits, created_at, expires_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"#,
            params![
                stored.entry_id,
                stored.repo_id,
                stored.agent_id,
                stored.kind.as_str(),
                tags_json,
                content_enc,
                stored.confidence as f64,
                stored.hits as i64,
                stored.created_at,
                stored.expires_at,
            ],
        )
        .map_err(|e| SecPieError::Storage(format!("Failed to persist memory entry: {e}")))?;

        Ok(stored)
    }

    /// Returns top-K non-expired entries scored by `token_overlap * confidence * recency_boost`,
    /// incrementing `hits` for each returned entry.
    pub fn recall(
        &self,
        repo_id: &str,
        agent_id: &str,
        query: &str,
        limit: usize,
    ) -> Result<Vec<MemoryEntry>> {
        if limit == 0 {
            return Ok(Vec::new());
        }
        let now = Utc::now();
        let query_tokens = tokenize(query);
        let candidates = self.load_repo_entries(repo_id, agent_id)?;

        let mut scored: Vec<(f32, MemoryEntry)> = Vec::new();
        for entry in candidates {
            if is_expired(entry.expires_at.as_deref(), now) {
                continue;
            }
            let overlap = compute_overlap(&query_tokens, &entry);
            if !query_tokens.is_empty() && overlap <= 0.0 {
                continue;
            }
            let score = overlap * entry.confidence * recency_boost(&entry.created_at, now);
            scored.push((score, entry));
        }

        scored.sort_by(|a, b| {
            b.0.partial_cmp(&a.0)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.1.created_at.cmp(&a.1.created_at))
                .then_with(|| a.1.entry_id.cmp(&b.1.entry_id))
        });

        let mut selected: Vec<MemoryEntry> = scored
            .into_iter()
            .take(limit)
            .map(|(_, entry)| entry)
            .collect();

        self.increment_hits(&mut selected)?;
        Ok(selected)
    }

    /// Deletes all entries whose `expires_at` RFC3339 timestamp is at or before the current time.
    pub fn prune_expired(&self) -> Result<usize> {
        let now = Utc::now();
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare("SELECT entry_id, expires_at FROM agent_memory WHERE expires_at IS NOT NULL")
            .map_err(|e| SecPieError::Storage(format!("Failed to query expiring memories: {e}")))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| SecPieError::Storage(format!("Failed to map expiring memories: {e}")))?;

        let mut expired_ids: Vec<String> = Vec::new();
        for item in rows {
            let (id, exp) =
                item.map_err(|e| SecPieError::Storage(format!("Row read failed: {e}")))?;
            if is_expired(Some(&exp), now) {
                expired_ids.push(id);
            }
        }
        drop(stmt);

        let mut removed = 0usize;
        for id in expired_ids {
            removed += conn
                .execute("DELETE FROM agent_memory WHERE entry_id = ?1", params![id])
                .map_err(|e| SecPieError::Storage(format!("Failed to prune memory: {e}")))?;
        }
        Ok(removed)
    }

    fn load_repo_entries(&self, repo_id: &str, agent_id: &str) -> Result<Vec<MemoryEntry>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                r#"SELECT entry_id, repo_id, agent_id, kind, tags_json,
                          content_enc, confidence, hits, created_at, expires_at
                   FROM agent_memory
                   WHERE repo_id = ?1 AND (agent_id = ?2 OR agent_id = '*')"#,
            )
            .map_err(|e| SecPieError::Storage(format!("Failed to prepare memory recall: {e}")))?;

        let raw_rows: Vec<(MemoryEntry, String)> = stmt
            .query_map(params![repo_id, agent_id], |row| {
                let kind_raw: String = row.get(3)?;
                let tags_raw: String = row.get(4)?;
                let conf: f64 = row.get(6)?;
                let hits: i64 = row.get(7)?;
                let kind = MemoryKind::parse(&kind_raw).unwrap_or(MemoryKind::Lesson);
                let tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
                Ok((
                    MemoryEntry {
                        entry_id: row.get(0)?,
                        repo_id: row.get(1)?,
                        agent_id: row.get(2)?,
                        kind,
                        tags,
                        content: String::new(),
                        confidence: sanitize_confidence(conf as f32),
                        hits: hits.max(0) as u32,
                        created_at: row.get(8)?,
                        expires_at: row.get(9)?,
                    },
                    row.get(5)?,
                ))
            })
            .map_err(|e| SecPieError::Storage(format!("Failed to query memories: {e}")))?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|e| SecPieError::Storage(format!("Failed to read memory row: {e}")))?;

        let mut out = Vec::with_capacity(raw_rows.len());
        for (mut entry, enc) in raw_rows {
            entry.content = self.cipher.decrypt(&enc)?;
            out.push(entry);
        }
        Ok(out)
    }

    fn increment_hits(&self, entries: &mut [MemoryEntry]) -> Result<()> {
        if entries.is_empty() {
            return Ok(());
        }
        let conn = self.lock_conn()?;
        for entry in entries.iter_mut() {
            conn.execute(
                "UPDATE agent_memory SET hits = hits + 1 WHERE entry_id = ?1",
                params![entry.entry_id],
            )
            .map_err(|e| SecPieError::Storage(format!("Failed to increment memory hits: {e}")))?;
            entry.hits = entry.hits.saturating_add(1);
        }
        Ok(())
    }

    #[cfg(test)]
    fn raw_content_for_test(&self, entry_id: &str) -> Result<String> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT content_enc FROM agent_memory WHERE entry_id = ?1",
            params![entry_id],
            |row| row.get(0),
        )
        .map_err(|e| SecPieError::Storage(format!("Test query failed: {e}")))
    }
}

/// Formats recalled memories as concise bullet context strictly within `max_chars` Unicode chars.
pub fn format_memory_prompt(entries: &[MemoryEntry], max_chars: usize) -> String {
    if entries.is_empty() || max_chars == 0 {
        return String::new();
    }
    let mut out = String::new();
    let mut used_chars = 0usize;

    for entry in entries {
        let body = entry.content.split_whitespace().collect::<Vec<_>>().join(" ");
        let line = format!(
            "- [{}] (conf {:.2}) {body}",
            entry.kind.as_str(),
            entry.confidence
        );
        let sep_len = usize::from(!out.is_empty());
        let line_len = line.chars().count();
        if used_chars + sep_len + line_len <= max_chars {
            if sep_len == 1 {
                out.push('\n');
                used_chars += 1;
            }
            out.push_str(&line);
            used_chars += line_len;
        } else {
            let remaining = max_chars.saturating_sub(used_chars + sep_len);
            if remaining >= 12 {
                if sep_len == 1 {
                    out.push('\n');
                }
                let clipped: String = line.chars().take(remaining - 3).collect();
                out.push_str(&clipped);
                out.push_str("...");
            }
            break;
        }
    }
    out
}

fn sanitize_confidence(value: f32) -> f32 {
    if value.is_nan() {
        0.5
    } else {
        value.clamp(0.0, 1.0)
    }
}

fn tokenize(text: &str) -> HashSet<String> {
    text.split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .map(|s| s.trim_matches('-').to_ascii_lowercase())
        .filter(|t| t.len() >= 2)
        .collect()
}

fn compute_overlap(query_tokens: &HashSet<String>, entry: &MemoryEntry) -> f32 {
    if query_tokens.is_empty() {
        return 1.0;
    }
    let mut entry_tokens = tokenize(&entry.content);
    for tag in &entry.tags {
        entry_tokens.extend(tokenize(tag));
    }
    entry_tokens.insert(entry.kind.as_str().to_string());
    let hits = query_tokens
        .iter()
        .filter(|tok| entry_tokens.contains(*tok))
        .count();
    hits as f32 / query_tokens.len() as f32
}

fn recency_boost(created_at: &str, now: DateTime<Utc>) -> f32 {
    let Ok(dt) = DateTime::parse_from_rfc3339(created_at) else {
        return 0.5;
    };
    let age_secs = (now.timestamp() - dt.with_timezone(&Utc).timestamp()).max(0);
    let age_days = age_secs as f32 / 86_400.0;
    1.0 + 1.0 / (1.0 + age_days / 7.0)
}

fn is_expired(expires_at: Option<&str>, now: DateTime<Utc>) -> bool {
    let Some(raw) = expires_at else {
        return false;
    };
    match DateTime::parse_from_rfc3339(raw) {
        Ok(dt) => dt.with_timezone(&Utc) <= now,
        Err(_) => true,
    }
}
