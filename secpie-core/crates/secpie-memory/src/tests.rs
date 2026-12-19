use super::*;

#[test]
fn scrubs_secrets_before_encryption_and_hides_plaintext_in_sqlite() {
    let store = MemoryStore::open_in_memory().unwrap();
    let token = format!("{}_{}", "ghp", "1234567890abcdefghijklmnopqrstuv");
    let token_ref = token.as_str();
    let ssn = "123-45-6789";
    let entry = MemoryEntry::new(
        "payments-core",
        "backend-expert",
        MemoryKind::Lesson,
        vec!["SECPIE-SEC-001".into(), format!("tok:{token_ref}")],
        format!("Never inline token {token_ref} or SSN {ssn}; use vault references."),
        0.9,
        None,
    );

    let saved = store.remember(&entry).unwrap();
    assert!(!saved.content.contains(token_ref));
    assert!(!saved.content.contains(ssn));
    assert!(saved.content.contains("[REDACTED_GITHUB_TOKEN]"));
    assert!(saved.content.contains("[REDACTED_SSN]"));
    assert!(saved.tags.iter().all(|t| !t.contains(token_ref)));

    let raw_db_val = store.raw_content_for_test(&saved.entry_id).unwrap();
    assert!(raw_db_val.starts_with("enc:v1:"));
    assert!(!raw_db_val.contains("vault references"));
    assert!(!raw_db_val.contains(token_ref));
}

#[test]
fn recall_ranks_by_overlap_confidence_recency_and_increments_hits() {
    let store = MemoryStore::open_in_memory().unwrap();
    let mut old_entry = MemoryEntry::new(
        "demo",
        "backend-expert",
        MemoryKind::Lesson,
        vec!["sql".into()],
        "Always parameterize SQL queries to block injection.",
        0.8,
        None,
    );
    old_entry.created_at = "2020-01-01T00:00:00Z".to_string();

    let fresh_entry = MemoryEntry::new(
        "demo",
        "backend-expert",
        MemoryKind::VerifiedFix,
        vec!["sql".into(), "SECPIE-OWASP-001".into()],
        "Replace formatted SQL queries with bound parameters.",
        0.95,
        None,
    );

    let unrelated = MemoryEntry::new(
        "demo",
        "backend-expert",
        MemoryKind::Convention,
        vec!["css".into()],
        "Use design tokens for border radius.",
        1.0,
        None,
    );

    store.remember(&old_entry).unwrap();
    let saved_fresh = store.remember(&fresh_entry).unwrap();
    store.remember(&unrelated).unwrap();

    let hits = store
        .recall("demo", "backend-expert", "SECPIE-OWASP-001 SQL queries", 2)
        .unwrap();
    assert_eq!(hits.len(), 2);
    assert_eq!(hits[0].entry_id, saved_fresh.entry_id);
    assert_eq!(hits[0].hits, 1);

    let second = store
        .recall("demo", "backend-expert", "SECPIE-OWASP-001 SQL queries", 1)
        .unwrap();
    assert_eq!(second[0].hits, 2);

    let prompt = format_memory_prompt(&hits, 90);
    assert!(!prompt.is_empty());
    assert!(prompt.chars().count() <= 90);
    assert!(prompt.starts_with("- [verified_fix]"));
}

#[test]
fn skips_and_prunes_expired_entries() {
    let store = MemoryStore::open_in_memory().unwrap();
    let expired = MemoryEntry::new(
        "demo",
        "backend-expert",
        MemoryKind::Lesson,
        vec!["xss".into()],
        "Avoid raw HTML sinks.",
        0.9,
        Some("2020-01-01T00:00:00Z".to_string()),
    );
    let active = MemoryEntry::new(
        "demo",
        "backend-expert",
        MemoryKind::Lesson,
        vec!["xss".into()],
        "Escape HTML output before rendering.",
        0.9,
        Some("2099-01-01T00:00:00Z".to_string()),
    );

    store.remember(&expired).unwrap();
    let saved_active = store.remember(&active).unwrap();

    let recalled = store
        .recall("demo", "backend-expert", "xss HTML", 5)
        .unwrap();
    assert_eq!(recalled.len(), 1);
    assert_eq!(recalled[0].entry_id, saved_active.entry_id);

    let pruned = store.prune_expired().unwrap();
    assert_eq!(pruned, 1);
    assert_eq!(store.prune_expired().unwrap(), 0);
}
