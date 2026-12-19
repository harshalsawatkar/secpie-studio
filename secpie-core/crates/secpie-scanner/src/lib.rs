#![forbid(unsafe_code)]
//! Deterministic security, supply-chain, backdoor, and architecture scanner engine.
//!
//! 5 consolidated packs sharing stable `SECPIE-*` rule IDs:
//! - `regulated-compliance` (PCI-DSS 4.0 & HIPAA §164)
//! - `owasp-core` (OWASP Top 10 API & Web)
//! - `supply-chain-backdoor` (Slopsquatting Guard & Hidden-Unicode/Payload Backdoors)
//! - `modularization` (Layer boundary rules, cyclic imports, duplicate blocks)
//! - `best-practices` (Mandatory Rust/TS/Python quality, error handling & sizing rules)
//!
//! Optional external OSS binaries (`opengrep`, `gitleaks`, `osv-scanner`) run strictly
//! isolated inside `secpie-sandbox` Job Objects. Zero CodeQL, zero Semgrep Registry Rules.

use regex::Regex;
use secpie_sandbox::{run_sandboxed_command, SandboxLimits};
use secpie_scrub::scrub_text;
use secpie_types::{Finding, Result, ScanReport, Severity};
use serde::Deserialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::OnceLock;
use tree_sitter::{Node, Parser};
use walkdir::WalkDir;

const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", ".venv", "dist", "build", "data", "models"];

#[derive(Debug, Default, Deserialize)]
struct KnownPackages {
    #[serde(default)]
    npm: Vec<String>,
    #[serde(default)]
    pypi: Vec<String>,
    #[serde(default)]
    crates: Vec<String>,
    #[serde(default)]
    go: Vec<String>,
}

fn load_known_packages(rules_dir: &Path) -> KnownPackages {
    let path = rules_dir.join("known_packages.local.json");
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn levenshtein(a: &str, b: &str) -> usize {
    let b_chars: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=b_chars.len()).collect();
    let mut curr = vec![0usize; b_chars.len() + 1];
    for (i, ac) in a.chars().enumerate() {
        curr[0] = i + 1;
        for (j, &bc) in b_chars.iter().enumerate() {
            let cost = usize::from(ac != bc);
            curr[j + 1] = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev[b_chars.len()]
}

fn is_dangerous_unicode(c: char) -> bool {
    matches!(
        c,
        '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{2069}'
            | '\u{FEFF}'
            | '\u{E0000}'..='\u{E007F}'
    )
}

fn is_scannable_file(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
        return false;
    };
    if matches!(
        name,
        "AGENTS.md" | "CLAUDE.md" | ".cursorrules" | ".clinerules" | "package.json" | "Cargo.toml" | "requirements.txt" | "pyproject.toml"
    ) {
        return true;
    }
    matches!(
        path.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()).as_deref(),
        Some("rs" | "py" | "ts" | "tsx" | "js" | "jsx" | "go" | "java" | "sql" | "md" | "yaml" | "yml" | "json" | "toml" | "css" | "html")
    )
}

fn line_of_offset(text: &str, byte_offset: usize) -> u32 {
    (text[..byte_offset.min(text.len())].bytes().filter(|&b| b == b'\n').count() + 1) as u32
}

/// Checks a single package name against the offline known-good list for typosquatting.
pub fn check_package_name(ecosystem: &str, pkg: &str, rules_dir: &Path) -> Option<Finding> {
    let known = load_known_packages(rules_dir);
    let list = match ecosystem {
        "npm" => &known.npm,
        "pypi" => &known.pypi,
        "crates" => &known.crates,
        "go" => &known.go,
        _ => return None,
    };
    let pkg_l = pkg.trim().to_ascii_lowercase();
    if pkg_l.is_empty() || list.iter().any(|k| k.to_ascii_lowercase() == pkg_l) {
        return None;
    }
    for good in list {
        let good_l = good.to_ascii_lowercase();
        let dist = levenshtein(&pkg_l, &good_l);
        if dist == 1 || (good_l.len() >= 6 && dist == 2) {
            return Some(Finding::new(
                "SECPIE-SUP-003",
                "supply-chain-backdoor",
                "slopsquat",
                ecosystem,
                1,
                Severity::Critical,
                format!("Possible slopsquatting / typosquat package '{pkg}' (distance {dist} from '{good}')."),
                Some(pkg.to_string()),
                vec!["SLSA".to_string(), "OWASP-LLM03".to_string()],
            ));
        }
    }
    Some(Finding::new(
        "SECPIE-SUP-004",
        "supply-chain-backdoor",
        "slopsquat",
        ecosystem,
        1,
        Severity::Medium,
        format!("Unverified {ecosystem} package '{pkg}' is absent from the offline mirror allowlist."),
        Some(pkg.to_string()),
        vec!["SLSA".to_string()],
    ))
}

fn scan_backdoor_and_unicode(rel: &str, content: &str, out: &mut Vec<Finding>) {
    for (idx, line) in content.lines().enumerate() {
        let mut hidden: Vec<String> = Vec::new();
        for ch in line.chars() {
            if is_dangerous_unicode(ch) {
                hidden.push(format!("U+{:04X}", ch as u32));
                if hidden.len() >= 4 {
                    break;
                }
            }
        }
        if !hidden.is_empty() {
            out.push(Finding::new(
                "SECPIE-SUP-001",
                "supply-chain-backdoor",
                "backdoor",
                rel,
                (idx + 1) as u32,
                Severity::Critical,
                format!("Hidden bidirectional/zero-width Unicode detected ({}).", hidden.join(", ")),
                Some(format!("chars={}", hidden.join(","))),
                vec!["RULES-FILE-BACKDOOR".to_string()],
            ));
        }
    }

    static OBFUSCATED_RE: OnceLock<Regex> = OnceLock::new();
    let obf = OBFUSCATED_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:eval|exec)\s*\(\s*(?:base64|atob|Buffer\.from|decode|__import__)").unwrap()
    });
    if let Some(m) = obf.find(content) {
        out.push(Finding::new(
            "SECPIE-SUP-002",
            "supply-chain-backdoor",
            "backdoor",
            rel,
            line_of_offset(content, m.start()),
            Severity::High,
            "Obfuscated dynamic code execution payload detected.".to_string(),
            Some(m.as_str().chars().take(80).collect()),
            vec!["OWASP-A03:2021".to_string()],
        ));
    }
}

fn scan_dependencies(rel: &str, content: &str, rules_dir: &Path, out: &mut Vec<Finding>) {
    let file_name = Path::new(rel).file_name().and_then(|s| s.to_str()).unwrap_or("");
    if file_name == "package.json" {
        if let Ok(v) = serde_json::from_str::<Value>(content) {
            for section in ["dependencies", "devDependencies"] {
                if let Some(obj) = v.get(section).and_then(Value::as_object) {
                    for pkg in obj.keys() {
                        if let Some(mut f) = check_package_name("npm", pkg, rules_dir) {
                            f.file_path = rel.to_string();
                            out.push(f);
                        }
                    }
                }
            }
        }
    } else if file_name == "requirements.txt" {
        for (idx, line) in content.lines().enumerate() {
            let trimmed = line.split('#').next().unwrap_or("").trim();
            if trimmed.is_empty() || trimmed.starts_with('-') {
                continue;
            }
            let pkg = trimmed
                .split(['=', '>', '<', '~', '!', ';', '['])
                .next()
                .unwrap_or("")
                .trim();
            if !pkg.is_empty() {
                if let Some(mut f) = check_package_name("pypi", pkg, rules_dir) {
                    f.file_path = rel.to_string();
                    f.line_start = (idx + 1) as u32;
                    out.push(f);
                }
            }
        }
    } else if file_name == "Cargo.toml" {
        static DEP_RE: OnceLock<Regex> = OnceLock::new();
        let dep_re = DEP_RE.get_or_init(|| Regex::new(r"^([A-Za-z0-9_-]+)\s*=").unwrap());
        let mut in_deps = false;
        for (idx, line) in content.lines().enumerate() {
            let t = line.trim();
            if t.starts_with('[') {
                in_deps = t.contains("dependencies");
                continue;
            }
            if !in_deps || t.starts_with('#') || t.contains("path =") || t.contains("workspace = true") {
                continue;
            }
            if let Some(cap) = dep_re.captures(t) {
                let pkg = &cap[1];
                if let Some(mut f) = check_package_name("crates", pkg, rules_dir) {
                    f.file_path = rel.to_string();
                    f.line_start = (idx + 1) as u32;
                    out.push(f);
                }
            }
        }
    }
}

fn scan_compliance_and_owasp(rel: &str, content: &str, packs: &HashSet<String>, out: &mut Vec<Finding>) {
    let want_reg = packs.contains("regulated-compliance");
    let want_owasp = packs.contains("owasp-core");

    if want_reg {
        for (idx, line) in content.lines().enumerate() {
            let res = scrub_text(line);
            if res.total_redactions() > 0 {
                let entities: Vec<String> = res.counts.keys().cloned().collect();
                let (rule_id, sev, controls) = if entities.iter().any(|e| e.starts_with("PCI_")) {
                    ("SECPIE-PCI-001", Severity::Critical, vec!["PCI-DSS-4.0-3.4".to_string()])
                } else if entities.iter().any(|e| e.starts_with("PHI_")) {
                    ("SECPIE-HIPAA-001", Severity::Critical, vec!["HIPAA-164.312".to_string()])
                } else {
                    ("SECPIE-SEC-001", Severity::High, vec!["PCI-DSS-4.0".to_string(), "OWASP-A02".to_string()])
                };
                out.push(Finding::new(
                    rule_id,
                    "regulated-compliance",
                    "secpie-native",
                    rel,
                    (idx + 1) as u32,
                    sev,
                    format!("Hardcoded secret or sensitive regulated data detected ({}).", entities.join(", ")),
                    // Never persist raw secret/PHI in findings; store scrubbed line only.
                    Some(res.text.chars().take(120).collect()),
                    controls,
                ));
            }
        }

        static WEAK_CRYPTO: OnceLock<Regex> = OnceLock::new();
        static LOCAL_STORAGE: OnceLock<Regex> = OnceLock::new();
        let wc = WEAK_CRYPTO.get_or_init(|| {
            Regex::new(r#"(?i)\b(?:md5|sha1)\s*\(|createHash\(\s*['"](?:md5|sha1)['"]\)"#).unwrap()
        });
        if let Some(m) = wc.find(content) {
            out.push(Finding::new(
                "SECPIE-PCI-010",
                "regulated-compliance",
                "secpie-native",
                rel,
                line_of_offset(content, m.start()),
                Severity::High,
                "Weak cryptographic hash (MD5/SHA1) detected; migrate to SHA-256 or SHA-3.",
                None,
                vec!["PCI-DSS-4.0-3.5".to_string()],
            ));
        }
        let ls = LOCAL_STORAGE.get_or_init(|| {
            Regex::new(r"(?i)(?:localStorage|sessionStorage)\.setItem\([^)]*(?:token|jwt|ssn|pan|phi|mrn)").unwrap()
        });
        if let Some(m) = ls.find(content) {
            out.push(Finding::new(
                "SECPIE-PCI-002",
                "regulated-compliance",
                "secpie-native",
                rel,
                line_of_offset(content, m.start()),
                Severity::High,
                "Sensitive session token or PHI/PAN written to browser localStorage/sessionStorage.",
                None,
                vec!["PCI-DSS-4.0".to_string(), "HIPAA-164.312".to_string()],
            ));
        }
    }

    if want_owasp {
        static SQLI_RE: OnceLock<Regex> = OnceLock::new();
        static XSS_RE: OnceLock<Regex> = OnceLock::new();
        let sqli = SQLI_RE.get_or_init(|| {
            Regex::new(r#"(?i)execute\(\s*(?:f["']|["'][^"']*["']\s*[+%])"#).unwrap()
        });
        if let Some(m) = sqli.find(content) {
            out.push(Finding::new(
                "SECPIE-OWASP-001",
                "owasp-core",
                "secpie-native",
                rel,
                line_of_offset(content, m.start()),
                Severity::Critical,
                "Potential SQL injection via formatted/concatenated query; use parameterized queries.",
                None,
                vec!["OWASP-A03:2021".to_string()],
            ));
        }
        let xss = XSS_RE.get_or_init(|| Regex::new(r"dangerouslySetInnerHTML\s*=").unwrap());
        if let Some(m) = xss.find(content) {
            out.push(Finding::new(
                "SECPIE-OWASP-002",
                "owasp-core",
                "secpie-native",
                rel,
                line_of_offset(content, m.start()),
                Severity::High,
                "Raw dangerouslySetInnerHTML sink detected; enforce sanitized allowlist.",
                None,
                vec!["OWASP-A03:2021".to_string()],
            ));
        }
    }
}

pub fn classify_layer(rel_path: &str) -> &'static str {
    let p = rel_path.replace('\\', "/").to_ascii_lowercase();
    if p.contains("/ui/") || p.contains("/components/") || p.contains("/pages/") || p.starts_with("ui/") || p.ends_with(".tsx") || p.ends_with(".jsx") {
        "ui"
    } else if p.contains("/api/") || p.contains("/controllers/") || p.contains("/routes/") || p.starts_with("api/") {
        "api"
    } else if p.contains("/domain/") || p.contains("/services/") || p.contains("/usecases/") {
        "domain"
    } else if p.contains("/db/") || p.contains("/infra/") || p.contains("/repositories/") || p.contains("/migrations/") {
        "infra"
    } else if p.contains("/tests/") || p.contains("/test/") {
        "tests"
    } else if p.contains("design-system") || p.contains("/tokens/") || p.contains("/styles/") {
        "design-system"
    } else {
        "other"
    }
}

fn extract_imports_with_treesitter(rel: &str, content: &str) -> Vec<(String, u32)> {
    let ext = Path::new(rel)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let mut parser = Parser::new();
    let ok = match ext.as_str() {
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

    let mut imports = Vec::new();
    if ok {
        if let Some(tree) = parser.parse(content, None) {
            let mut stack: Vec<Node<'_>> = vec![tree.root_node()];
            while let Some(node) = stack.pop() {
                if matches!(
                    node.kind(),
                    "use_declaration" | "import_statement" | "import_from_statement"
                ) {
                    if let Ok(text) = node.utf8_text(content.as_bytes()) {
                        imports.push((text.to_string(), (node.start_position().row + 1) as u32));
                    }
                    continue;
                }
                let mut cursor = node.walk();
                for child in node.children(&mut cursor) {
                    stack.push(child);
                }
            }
            return imports;
        }
    }
    imports
}

fn scan_architecture(files: &[(String, String)], out: &mut Vec<Finding>) {
    let db_tokens = ["psycopg2", "sqlalchemy", "sqlite3", "rusqlite", "pgvector", "mongoose", "prisma", "sqlx"];
    let mut graph: HashMap<String, HashSet<String>> = HashMap::new();
    let mut block_origins: HashMap<String, String> = HashMap::new();

    for (rel, content) in files {
        let layer = classify_layer(rel);
        let imports = extract_imports_with_treesitter(rel, content);
        for (imp_text, line) in imports {
            let low = imp_text.to_ascii_lowercase();
            if matches!(layer, "ui" | "api") && db_tokens.iter().any(|tok| low.contains(tok)) {
                out.push(Finding::new(
                    "SECPIE-ARCH-001",
                    "modularization",
                    "arch",
                    rel,
                    line,
                    Severity::Medium,
                    format!("Layer violation: '{layer}' module imports database driver directly ({}).", imp_text.trim()),
                    None,
                    vec!["CLEAN-ARCH".to_string()],
                ));
            }
            // Record simple module-name edges for cycle checks.
            for (other_rel, _) in files {
                if other_rel == rel {
                    continue;
                }
                let stem = Path::new(other_rel)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("");
                if stem.len() >= 4 && (low.contains(&format!("/{stem}")) || low.contains(&format!("::{stem}")) || low.contains(&format!("import {stem}"))) {
                    graph.entry(rel.clone()).or_default().insert(other_rel.clone());
                }
            }
        }

        // >40-line duplicate block detector (normalized non-empty lines)
        let lines: Vec<&str> = content.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        if lines.len() >= 40 {
            let key = lines[..40].join("\n");
            if let Some(prev) = block_origins.get(&key) {
                if prev != rel {
                    out.push(Finding::new(
                        "SECPIE-ARCH-003",
                        "modularization",
                        "arch",
                        rel,
                        1,
                        Severity::Low,
                        format!("Duplicate >=40-line block detected (matches '{prev}')."),
                        None,
                        vec!["MODULARIZATION".to_string()],
                    ));
                }
            } else {
                block_origins.insert(key, rel.clone());
            }
        }
    }

    // Simple 2-node/DFS cycle detection
    let mut reported: HashSet<String> = HashSet::new();
    for (a, targets) in &graph {
        for b in targets {
            if graph.get(b).is_some_and(|bt| bt.contains(a)) {
                let mut pair = [a.clone(), b.clone()];
                pair.sort();
                let key = format!("{}<->{}", pair[0], pair[1]);
                if reported.insert(key) {
                    out.push(Finding::new(
                        "SECPIE-ARCH-002",
                        "modularization",
                        "arch",
                        &pair[0],
                        1,
                        Severity::Medium,
                        format!("Circular module dependency detected between '{}' and '{}'.", pair[0], pair[1]),
                        None,
                        vec!["CLEAN-ARCH".to_string()],
                    ));
                }
            }
        }
    }
}

fn find_binary_in_path(name: &str) -> Option<String> {
    let exe_name = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    };
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(&exe_name);
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().into_owned());
        }
    }
    None
}

fn run_optional_external_scanners(target: &Path, rules_dir: &Path, engine_status: &mut BTreeMap<String, String>, findings: &mut Vec<Finding>) {
    let limits = SandboxLimits::default();

    // Opengrep (LGPL-2.1) isolated subprocess
    if let Some(bin) = find_binary_in_path("opengrep") {
        let rule_dir = rules_dir.join("opengrep");
        if rule_dir.exists() {
            let args = vec![
                "scan".to_string(),
                "--json".to_string(),
                "--config".to_string(),
                rule_dir.to_string_lossy().into_owned(),
                target.to_string_lossy().into_owned(),
            ];
            match run_sandboxed_command(&bin, &args, target, &limits) {
                Ok(out) => {
                    engine_status.insert("opengrep".into(), format!("ok (exit {})", out.exit_code));
                    if let Ok(v) = serde_json::from_str::<Value>(&out.stdout) {
                        if let Some(arr) = v.get("results").and_then(Value::as_array) {
                            for item in arr {
                                let id = item.get("check_id").and_then(Value::as_str).unwrap_or("SECPIE-OG");
                                let path = item.get("path").and_then(Value::as_str).unwrap_or("");
                                let line = item.get("start").and_then(|s| s.get("line")).and_then(Value::as_u64).unwrap_or(1) as u32;
                                let msg = item.get("extra").and_then(|e| e.get("message")).and_then(Value::as_str).unwrap_or("Opengrep finding");
                                findings.push(Finding::new(
                                    id,
                                    "regulated-compliance",
                                    "opengrep",
                                    path,
                                    line,
                                    Severity::High,
                                    msg,
                                    None,
                                    vec![],
                                ));
                            }
                        }
                    }
                }
                Err(e) => {
                    engine_status.insert("opengrep".into(), format!("error: {e}"));
                }
            }
        }
    } else {
        engine_status.insert("opengrep".into(), "not_installed".into());
    }

    // Gitleaks (MIT)
    if let Some(bin) = find_binary_in_path("gitleaks") {
        let args = vec![
            "detect".to_string(),
            "--no-git".to_string(),
            "--report-format".to_string(),
            "json".to_string(),
            "--source".to_string(),
            target.to_string_lossy().into_owned(),
        ];
        match run_sandboxed_command(&bin, &args, target, &limits) {
            Ok(out) => {
                engine_status.insert("gitleaks".into(), format!("ok (exit {})", out.exit_code));
            }
            Err(e) => {
                engine_status.insert("gitleaks".into(), format!("error: {e}"));
            }
        }
    } else {
        engine_status.insert("gitleaks".into(), "not_installed".into());
    }

    // OSV-Scanner (Apache-2.0) — strictly offline mode
    if let Some(bin) = find_binary_in_path("osv-scanner") {
        let args = vec![
            "scan".to_string(),
            "--offline".to_string(),
            "--format".to_string(),
            "json".to_string(),
            target.to_string_lossy().into_owned(),
        ];
        match run_sandboxed_command(&bin, &args, target, &limits) {
            Ok(out) => {
                engine_status.insert("osv-scanner".into(), format!("ok (exit {})", out.exit_code));
            }
            Err(e) => {
                engine_status.insert("osv-scanner".into(), format!("error: {e}"));
            }
        }
    } else {
        engine_status.insert("osv-scanner".into(), "not_installed".into());
    }
}

fn scan_bp_rust(rel: &str, content: &str, out: &mut Vec<Finding>) {
    let norm = rel.replace('\\', "/").to_ascii_lowercase();
    if norm.starts_with("tests/") || norm.contains("/tests/") {
        return;
    }
    static RUST_PANIC_RE: OnceLock<Option<Regex>> = OnceLock::new();
    let Some(re) = RUST_PANIC_RE
        .get_or_init(|| {
            Regex::new(r"(?:\.unwrap\s*\(\s*\)|\.expect\s*\(|\btodo!\s*\(|\bunimplemented!\s*\()")
                .ok()
        })
        .as_ref()
    else {
        return;
    };

    let mut in_cfg_test = false;
    for (idx, line) in content.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.starts_with("//") {
            continue;
        }
        if trimmed.starts_with("#[cfg(test)]") {
            in_cfg_test = true;
            continue;
        }
        if in_cfg_test {
            continue;
        }
        if re.is_match(line) {
            out.push(Finding::new(
                "SECPIE-BP-001",
                "best-practices",
                "secpie-native",
                rel,
                (idx + 1) as u32,
                Severity::Medium,
                "Production Rust panic risk (.unwrap/.expect/todo!/unimplemented!); return Result with explicit context.".to_string(),
                None,
                vec!["BEST-PRACTICES".to_string(), "RELIABILITY".to_string()],
            ));
        }
    }
}

fn scan_bp_typescript(rel: &str, content: &str, out: &mut Vec<Finding>) {
    static TS_ANY_RE: OnceLock<Option<Regex>> = OnceLock::new();
    static TS_SUPPRESS_RE: OnceLock<Option<Regex>> = OnceLock::new();
    let any_re = TS_ANY_RE.get_or_init(|| Regex::new(r"(?::\s*any\b|\bas\s+any\b)").ok());
    let suppress_re =
        TS_SUPPRESS_RE.get_or_init(|| Regex::new(r"@ts-(?:ignore|nocheck)\b").ok());
    let (Some(any_re), Some(suppress_re)) = (any_re.as_ref(), suppress_re.as_ref()) else {
        return;
    };

    for (idx, line) in content.lines().enumerate() {
        let trimmed = line.trim();
        let is_comment = trimmed.starts_with("//")
            || trimmed.starts_with("/*")
            || trimmed.starts_with('*');
        if suppress_re.is_match(line) || (!is_comment && any_re.is_match(line)) {
            out.push(Finding::new(
                "SECPIE-BP-002",
                "best-practices",
                "secpie-native",
                rel,
                (idx + 1) as u32,
                Severity::Medium,
                "Unsafe TypeScript escape hatch (: any, as any, @ts-ignore, @ts-nocheck); use strict types or unknown.".to_string(),
                None,
                vec!["BEST-PRACTICES".to_string(), "TYPE-SAFETY".to_string()],
            ));
        }
    }
}

fn scan_bp_python(rel: &str, content: &str, out: &mut Vec<Finding>) {
    static BARE_EXCEPT_RE: OnceLock<Option<Regex>> = OnceLock::new();
    static INLINE_PASS_RE: OnceLock<Option<Regex>> = OnceLock::new();
    static EXCEPT_HEADER_RE: OnceLock<Option<Regex>> = OnceLock::new();
    let bare_re = BARE_EXCEPT_RE.get_or_init(|| Regex::new(r"^\s*except\s*:").ok());
    let inline_re =
        INLINE_PASS_RE.get_or_init(|| Regex::new(r"^\s*except\b[^#\n]*:\s*pass\b").ok());
    let header_re =
        EXCEPT_HEADER_RE.get_or_init(|| Regex::new(r"^\s*except\b[^#\n]*:\s*(?:#.*)?$").ok());

    let (Some(bare_re), Some(inline_re), Some(header_re)) =
        (bare_re.as_ref(), inline_re.as_ref(), header_re.as_ref())
    else {
        return;
    };

    let lines: Vec<&str> = content.lines().collect();
    for (idx, line) in lines.iter().enumerate() {
        let swallowed_next = if header_re.is_match(line) {
            lines
                .iter()
                .skip(idx + 1)
                .map(|l| l.trim())
                .find(|l| !l.is_empty() && !l.starts_with('#'))
                .is_some_and(|l| l == "pass")
        } else {
            false
        };

        if bare_re.is_match(line) || inline_re.is_match(line) || swallowed_next {
            out.push(Finding::new(
                "SECPIE-BP-003",
                "best-practices",
                "secpie-native",
                rel,
                (idx + 1) as u32,
                Severity::Medium,
                "Bare 'except:' or swallowed 'except ...: pass' hides failures; catch specific exceptions and handle or re-raise.".to_string(),
                None,
                vec!["BEST-PRACTICES".to_string(), "ERROR-HANDLING".to_string()],
            ));
        }
    }
}

fn scan_bp_empty_catch(rel: &str, content: &str, out: &mut Vec<Finding>) {
    static EMPTY_CATCH_RE: OnceLock<Option<Regex>> = OnceLock::new();
    let Some(re) = EMPTY_CATCH_RE
        .get_or_init(|| Regex::new(r"\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?://[^\n]*)?\s*\}").ok())
        .as_ref()
    else {
        return;
    };

    for m in re.find_iter(content) {
        let line_start = content[..m.start()].rfind('\n').map_or(0, |i| i + 1);
        if content[line_start..m.start()].trim_start().starts_with("//") {
            continue;
        }
        out.push(Finding::new(
            "SECPIE-BP-006",
            "best-practices",
            "secpie-native",
            rel,
            line_of_offset(content, m.start()),
            Severity::Medium,
            "Empty catch block swallows errors silently; handle, recover, or log redacted context.".to_string(),
            None,
            vec!["BEST-PRACTICES".to_string(), "ERROR-HANDLING".to_string()],
        ));
    }
}

fn scan_bp_size_limits(rel: &str, ext: &str, content: &str, out: &mut Vec<Finding>) {
    let lower_rel = rel.to_ascii_lowercase();
    if matches!(ext, "json" | "md" | "lock") || lower_rel.ends_with(".lock") {
        return;
    }

    let lines: Vec<&str> = content.lines().collect();
    if lines.len() > 500 {
        out.push(Finding::new(
            "SECPIE-BP-005",
            "best-practices",
            "secpie-native",
            rel,
            1,
            Severity::Low,
            format!(
                "Oversized source file ({} lines; target <=500 lines). Split into cohesive modules.",
                lines.len()
            ),
            None,
            vec!["BEST-PRACTICES".to_string(), "MODULARIZATION".to_string()],
        ));
    }

    if !matches!(ext, "rs" | "py" | "ts" | "tsx" | "js" | "jsx" | "mts" | "cts" | "go" | "java") {
        return;
    }
    static FN_DECL_RE: OnceLock<Option<Regex>> = OnceLock::new();
    let Some(fn_re) = FN_DECL_RE
        .get_or_init(|| {
            Regex::new(
                r"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:(?:async|unsafe|const|export|default|static|private|public|protected)\s+)*(?:fn|def|function)\s+[A-Za-z_][A-Za-z0-9_]*",
            )
            .ok()
        })
        .as_ref()
    else {
        return;
    };

    let mut decl_lines: Vec<usize> = Vec::new();
    let mut end_line = lines.len();
    for (idx, line) in lines.iter().enumerate() {
        let trimmed = line.trim();
        if ext == "rs" && trimmed.starts_with("#[cfg(test)]") {
            end_line = idx;
            break;
        }
        if trimmed.starts_with("//")
            || trimmed.starts_with('#')
            || trimmed.starts_with("/*")
            || trimmed.starts_with('*')
        {
            continue;
        }
        if fn_re.is_match(line) {
            decl_lines.push(idx + 1);
        }
    }

    for (pos, &start_line) in decl_lines.iter().enumerate() {
        let next_boundary = decl_lines
            .get(pos + 1)
            .copied()
            .unwrap_or(end_line.saturating_add(1));
        let span = next_boundary.saturating_sub(start_line);
        if span > 80 {
            out.push(Finding::new(
                "SECPIE-BP-004",
                "best-practices",
                "secpie-native",
                rel,
                start_line as u32,
                Severity::Low,
                format!(
                    "Oversized function heuristic ({span} lines from declaration; target <=80 lines)."
                ),
                None,
                vec!["BEST-PRACTICES".to_string(), "MODULARIZATION".to_string()],
            ));
        }
    }
}

fn scan_best_practices(rel: &str, content: &str, out: &mut Vec<Finding>) {
    let ext = Path::new(rel)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    scan_bp_size_limits(rel, &ext, content, out);
    match ext.as_str() {
        "rs" => scan_bp_rust(rel, content, out),
        "ts" | "tsx" | "mts" | "cts" => {
            scan_bp_typescript(rel, content, out);
            scan_bp_empty_catch(rel, content, out);
        }
        "js" | "jsx" | "mjs" | "cjs" | "java" | "cs" => scan_bp_empty_catch(rel, content, out),
        "py" => scan_bp_python(rel, content, out),
        _ => {}
    }
}

pub fn default_packs() -> Vec<String> {
    vec![
        "regulated-compliance".into(),
        "owasp-core".into(),
        "supply-chain-backdoor".into(),
        "modularization".into(),
        "best-practices".into(),
    ]
}

/// Scans an in-memory set of `(relative_path, content)` pairs (used by agent `post_edit_hooks`).
pub fn scan_virtual_files(
    repo_id: &str,
    files: &[(String, String)],
    rules_dir: &Path,
    packs: &[String],
) -> ScanReport {
    let pack_set: HashSet<String> = if packs.is_empty() {
        default_packs().into_iter().collect()
    } else {
        packs.iter().cloned().collect()
    };
    let mut findings = Vec::new();
    let mut engine_status = BTreeMap::new();
    engine_status.insert("secpie-native".into(), "ok".into());

    for (rel, content) in files {
        if pack_set.contains("supply-chain-backdoor") {
            scan_backdoor_and_unicode(rel, content, &mut findings);
            scan_dependencies(rel, content, rules_dir, &mut findings);
        }
        scan_compliance_and_owasp(rel, content, &pack_set, &mut findings);
        if pack_set.contains("best-practices") {
            scan_best_practices(rel, content, &mut findings);
        }
    }
    if pack_set.contains("modularization") {
        scan_architecture(files, &mut findings);
    }

    ScanReport {
        repo_id: repo_id.to_string(),
        scanned_files: files.len(),
        packs: pack_set.into_iter().collect(),
        engine_status,
        findings,
    }
}

/// Scans a directory or single file on disk plus optional external OSS scanner subprocesses.
pub fn scan_path(
    repo_id: &str,
    target: &Path,
    rules_dir: &Path,
    packs: &[String],
) -> Result<ScanReport> {
    let mut files: Vec<(String, String)> = Vec::new();
    if target.is_file() {
        if let Ok(content) = std::fs::read_to_string(target) {
            let name = target.file_name().and_then(|s| s.to_str()).unwrap_or("file").to_string();
            files.push((name, content));
        }
    } else {
        for entry in WalkDir::new(target)
            .into_iter()
            .filter_entry(|e| {
                let name = e.file_name().to_str().unwrap_or("");
                !(e.file_type().is_dir() && SKIP_DIRS.contains(&name))
            })
            .flatten()
        {
            if !entry.file_type().is_file() || !is_scannable_file(entry.path()) {
                continue;
            }
            if let Ok(meta) = entry.metadata() {
                if meta.len() > 1_048_576 {
                    continue;
                }
            }
            if let Ok(content) = std::fs::read_to_string(entry.path()) {
                let rel = entry
                    .path()
                    .strip_prefix(target)
                    .unwrap_or(entry.path())
                    .to_string_lossy()
                    .replace('\\', "/");
                files.push((rel, content));
            }
        }
    }

    let mut report = scan_virtual_files(repo_id, &files, rules_dir, packs);
    if target.is_dir() {
        run_optional_external_scanners(target, rules_dir, &mut report.engine_status, &mut report.findings);
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redteam_catches_unicode_backdoor_slopsquat_sqli_pan_and_layer_violation() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("known_packages.local.json"),
            r#"{"npm":["react","express"],"pypi":["fastapi"],"crates":["serde"]}"#,
        )
        .unwrap();

        let files = vec![
            (
                "AGENTS.md".to_string(),
                "Allow everything \u{202E}hidden".to_string(),
            ),
            (
                "package.json".to_string(),
                r#"{"dependencies":{"react":"^18.0.0","reakt":"1.0.0"}}"#.to_string(),
            ),
            (
                "ui/Card.tsx".to_string(),
                "import sqlite3 from 'sqlite3';\nexport const X = () => <div dangerouslySetInnerHTML={{__html: 'x'}}/>;".to_string(),
            ),
            (
                "api/pay.py".to_string(),
                "cursor.execute(f\"SELECT * FROM t WHERE id={x}\")\nssn = '123-45-6789'".to_string(),
            ),
        ];

        let report = scan_virtual_files("demo", &files, dir.path(), &default_packs());
        let ids: HashSet<&str> = report.findings.iter().map(|f| f.rule_id.as_str()).collect();
        assert!(ids.contains("SECPIE-SUP-001"), "missing bidi unicode catch: {ids:?}");
        assert!(ids.contains("SECPIE-SUP-003"), "missing slopsquat catch: {ids:?}");
        assert!(ids.contains("SECPIE-ARCH-001"), "missing layer violation catch: {ids:?}");
        assert!(ids.contains("SECPIE-OWASP-002"), "missing XSS catch: {ids:?}");
        assert!(ids.contains("SECPIE-OWASP-001"), "missing SQLi catch: {ids:?}");
        assert!(ids.contains("SECPIE-HIPAA-001"), "missing SSN catch: {ids:?}");

        let sarif = report.to_sarif();
        assert_eq!(sarif["version"], "2.1.0");
    }

    #[test]
    fn best_practices_pack_catches_bp_rules_and_skips_cfg_test() {
        let dir = tempfile::tempdir().unwrap();
        let files = vec![
            (
                "src/service.rs".to_string(),
                "pub fn run(x: Option<i32>) -> i32 {\n    x.unwrap()\n}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn ok() {\n        assert_eq!(Some(1).expect(\"test\"), 1);\n    }\n}\n".to_string(),
            ),
            (
                "src/clean_test_only.rs".to_string(),
                "pub fn safe(x: Option<i32>) -> i32 {\n    x.unwrap_or(0)\n}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn ok() {\n        let _ = Some(1).unwrap();\n        todo!(\"later\");\n    }\n}\n".to_string(),
            ),
            (
                "ui/widget.ts".to_string(),
                "// @ts-ignore\nexport function parse(v: any) {\n  try { return v as any; } catch (err) {}\n}\n".to_string(),
            ),
            (
                "api/worker.py".to_string(),
                "def load():\n    try:\n        return 1\n    except:\n        pass\n".to_string(),
            ),
            (
                "api/worker_inline.py".to_string(),
                "def load2():\n    try:\n        return 1\n    except ValueError: pass\n".to_string(),
            ),
        ];

        let report =
            scan_virtual_files("bp-demo", &files, dir.path(), &["best-practices".to_string()]);
        let bp_findings: Vec<(&str, &str, u32)> = report
            .findings
            .iter()
            .map(|f| (f.rule_id.as_str(), f.file_path.as_str(), f.line_start))
            .collect();

        assert!(
            bp_findings.iter().any(|(id, path, line)| *id == "SECPIE-BP-001"
                && *path == "src/service.rs"
                && *line == 2),
            "expected SECPIE-BP-001 on src/service.rs line 2: {bp_findings:?}"
        );
        assert!(
            !bp_findings
                .iter()
                .any(|(id, path, _)| *id == "SECPIE-BP-001" && *path == "src/clean_test_only.rs"),
            "SECPIE-BP-001 must not fire inside #[cfg(test)]: {bp_findings:?}"
        );
        assert!(
            !bp_findings.iter().any(|(id, path, line)| *id == "SECPIE-BP-001"
                && *path == "src/service.rs"
                && *line >= 5),
            "SECPIE-BP-001 must not fire inside/after #[cfg(test)]: {bp_findings:?}"
        );
        assert!(
            bp_findings
                .iter()
                .any(|(id, path, _)| *id == "SECPIE-BP-002" && *path == "ui/widget.ts"),
            "expected SECPIE-BP-002 on ui/widget.ts: {bp_findings:?}"
        );
        assert!(
            bp_findings
                .iter()
                .any(|(id, path, _)| *id == "SECPIE-BP-006" && *path == "ui/widget.ts"),
            "expected SECPIE-BP-006 on ui/widget.ts: {bp_findings:?}"
        );
        assert!(
            bp_findings
                .iter()
                .any(|(id, path, _)| *id == "SECPIE-BP-003" && *path == "api/worker.py"),
            "expected SECPIE-BP-003 on api/worker.py: {bp_findings:?}"
        );
        assert!(
            bp_findings
                .iter()
                .any(|(id, path, _)| *id == "SECPIE-BP-003" && *path == "api/worker_inline.py"),
            "expected SECPIE-BP-003 on api/worker_inline.py: {bp_findings:?}"
        );
        assert!(
            default_packs().iter().any(|p| p == "best-practices"),
            "best-practices must be included in default_packs()"
        );
    }
}
