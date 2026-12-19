/// Anti-tamper path guard preventing automated patches from mutating SecPie control files.
///
/// Returns `true` if `rel_or_abs` resolves to any normalized path touching:
/// `evals/golden/`, `rules/`, `deny.toml`, `crates/secpie-sandbox/`, or `models/models.manifest.json`.
pub fn is_protected_path(rel_or_abs: &str) -> bool {
    let segs = normalize_path_segments(rel_or_abs);
    if segs.is_empty() {
        return false;
    }
    contains_seq(&segs, &["evals", "golden"])
        || contains_seq(&segs, &["crates", "secpie-sandbox"])
        || contains_seq(&segs, &["models", "models.manifest.json"])
        || segs
            .iter()
            .any(|s| s == "rules" || s == "deny.toml" || s == "models.manifest.json")
}

fn normalize_path_segments(raw: &str) -> Vec<String> {
    let replaced = raw.replace('\\', "/");
    let trimmed = replaced.strip_prefix("//?/").unwrap_or(&replaced);
    let mut segments: Vec<String> = Vec::new();

    for part in trimmed.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            segments.pop();
            continue;
        }
        // Skip bare Windows drive letters such as `C:` or `h:`.
        if segments.is_empty()
            && part.len() == 2
            && part.as_bytes()[0].is_ascii_alphabetic()
            && part.as_bytes()[1] == b':'
        {
            continue;
        }
        // Strip NTFS alternate data stream suffixes such as `deny.toml:stream`.
        let base = part.split(':').next().unwrap_or(part);
        if !base.is_empty() {
            segments.push(base.to_ascii_lowercase());
        }
    }
    segments
}

fn contains_seq(haystack: &[String], needle: &[&str]) -> bool {
    if needle.is_empty() || haystack.len() < needle.len() {
        return false;
    }
    haystack
        .windows(needle.len())
        .any(|win| win.iter().zip(needle.iter()).all(|(a, b)| a == b))
}
