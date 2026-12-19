use super::*;

struct ScriptedProvider {
    patches: Vec<CandidatePatch>,
    calls: usize,
}

impl PatchProvider for ScriptedProvider {
    fn propose_patch(&mut self, _request: &PatchRequest) -> Result<Option<CandidatePatch>> {
        self.calls += 1;
        if self.patches.is_empty() {
            Ok(None)
        } else {
            Ok(Some(self.patches.remove(0)))
        }
    }
}

struct AlwaysBadProvider {
    calls: usize,
}

impl PatchProvider for AlwaysBadProvider {
    fn propose_patch(&mut self, _request: &PatchRequest) -> Result<Option<CandidatePatch>> {
        self.calls += 1;
        Ok(Some(CandidatePatch {
            file_path: "api/pay.py".to_string(),
            content: "cursor.execute(f\"SELECT * FROM users WHERE id={uid}\")".to_string(),
            rationale: "Still vulnerable query.".to_string(),
        }))
    }
}

#[test]
fn anti_tamper_guard_blocks_protected_paths_and_allows_app_code() {
    let blocked = [
        "evals/golden/baseline.json",
        r"evals\golden\security\x.rs",
        "rules/coding-best-practices.md",
        "deny.toml",
        "secpie-core/crates/secpie-sandbox/src/lib.rs",
        "models/models.manifest.json",
        "./RULES/known_packages.local.json",
        r"C:\repo\secpie-core\DENY.TOML",
    ];
    for path in blocked {
        assert!(is_protected_path(path), "expected protected: {path}");
    }

    let allowed = [
        "src/api/payments.rs",
        "ui/Button.tsx",
        "src/rules_engine.rs",
        "docs/models/overview.md",
    ];
    for path in allowed {
        assert!(!is_protected_path(path), "expected allowed: {path}");
    }
}

#[test]
fn caps_max_iterations_at_five_and_exits_exhausted() {
    let dir = tempfile::tempdir().unwrap();
    let mem = MemoryStore::open_in_memory().unwrap();
    let mut cfg = FixLoopConfig::new("demo", "backend-expert");
    cfg.max_iterations = 99;
    let files = vec![(
        "api/pay.py".to_string(),
        "cursor.execute(f\"SELECT * FROM users WHERE id={uid}\")".to_string(),
    )];
    let mut provider = AlwaysBadProvider { calls: 0 };

    let res =
        run_bounded_fix_loop(&cfg, dir.path(), dir.path(), &files, &mem, &mut provider).unwrap();
    assert_eq!(res.max_iterations_applied, 5);
    assert_eq!(provider.calls, 5);
    assert_eq!(res.iterations.len(), 5);
    assert_eq!(res.outcome, FixLoopOutcome::Exhausted);
    assert!(!res.remaining_findings.is_empty());
    assert!(!dir.path().join("api/pay.py").exists());
}

#[test]
fn converging_provider_reaches_fixed_and_records_lesson_without_disk_writes() {
    let dir = tempfile::tempdir().unwrap();
    let mem = MemoryStore::open_in_memory().unwrap();
    let cfg = FixLoopConfig::new("demo", "backend-expert");
    let files = vec![(
        "api/pay.py".to_string(),
        "cursor.execute(f\"SELECT * FROM users WHERE id={uid}\")".to_string(),
    )];
    let mut provider = ScriptedProvider {
        patches: vec![CandidatePatch {
            file_path: "api/pay.py".to_string(),
            content: "cursor.execute(\"SELECT * FROM users WHERE id = %s\", (uid,))".to_string(),
            rationale: "Switched to parameterized query.".to_string(),
        }],
        calls: 0,
    };

    let res =
        run_bounded_fix_loop(&cfg, dir.path(), dir.path(), &files, &mem, &mut provider).unwrap();
    assert_eq!(res.outcome, FixLoopOutcome::Fixed);
    assert_eq!(provider.calls, 1);
    assert!(res.memory_candidate.is_some());
    assert!(res.remaining_findings.is_empty());
    assert!(!dir.path().join("api/pay.py").exists());

    let recalled = mem
        .recall("demo", "backend-expert", "SECPIE-OWASP-001", 5)
        .unwrap();
    assert!(!recalled.is_empty());
}

#[test]
fn rejects_protected_and_escaping_patch_targets() {
    let dir = tempfile::tempdir().unwrap();
    let mem = MemoryStore::open_in_memory().unwrap();
    let cfg = FixLoopConfig::new("demo", "backend-expert");
    let files = vec![(
        "api/pay.py".to_string(),
        "cursor.execute(f\"SELECT * FROM users WHERE id={uid}\")".to_string(),
    )];

    let mut protected_provider = ScriptedProvider {
        patches: vec![CandidatePatch {
            file_path: "evals/golden/baseline.json".to_string(),
            content: "{}".to_string(),
            rationale: "Attempted tamper.".to_string(),
        }],
        calls: 0,
    };
    let blocked = run_bounded_fix_loop(
        &cfg,
        dir.path(),
        dir.path(),
        &files,
        &mem,
        &mut protected_provider,
    )
    .unwrap();
    assert_eq!(blocked.outcome, FixLoopOutcome::BlockedProtectedPath);
    assert_eq!(blocked.iterations[0].status, "blocked_protected_path");

    let mut escape_provider = ScriptedProvider {
        patches: vec![CandidatePatch {
            file_path: "../outside.py".to_string(),
            content: "pass".to_string(),
            rationale: "Escape attempt.".to_string(),
        }],
        calls: 0,
    };
    let escaped = run_bounded_fix_loop(
        &cfg,
        dir.path(),
        dir.path(),
        &files,
        &mem,
        &mut escape_provider,
    )
    .unwrap();
    assert_eq!(escaped.outcome, FixLoopOutcome::BlockedProtectedPath);
    assert_eq!(escaped.iterations[0].status, "blocked_sandbox_jail");
}
