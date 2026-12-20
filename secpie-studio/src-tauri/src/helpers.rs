use rand::rngs::OsRng;
use rand::RngCore;
use secpie_sandbox::{run_sandboxed_command, SandboxLimits};
use secpie_scrub::scrub_text;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;
use uuid::Uuid;

pub const DEFAULT_INFERENCE_URL: &str = "http://127.0.0.1:8081/v1";
pub const DEFAULT_EMBEDDING_URL: &str = "http://127.0.0.1:8082/v1";
pub const TEMPLATE_REPO_WIN: &str = r"H:\SGH\SecPie";
pub const TEMPLATE_REPO_POSIX: &str = "H:/SGH/SecPie";

fn has_core_markers(dir: &Path) -> bool {
    dir.join("agents").is_dir() || dir.join("rules").is_dir() || dir.join("Cargo.toml").is_file()
}

fn walk_up_for_core(start: &Path) -> Option<PathBuf> {
    for ancestor in start.ancestors() {
        if has_core_markers(&ancestor.join("secpie-core"))
            || has_core_markers(&ancestor.join("resources").join("secpie-core"))
        {
            return Some(ancestor.to_path_buf());
        }
        if ancestor.file_name().and_then(|n| n.to_str()) == Some("secpie-core")
            && has_core_markers(ancestor)
        {
            if let Some(parent) = ancestor.parent() {
                if parent.file_name().and_then(|n| n.to_str()) == Some("resources") {
                    if let Some(root) = parent.parent() {
                        return Some(root.to_path_buf());
                    }
                }
                return Some(parent.to_path_buf());
            }
        }
    }
    None
}

pub fn find_repo_root() -> PathBuf {
    for key in ["SECPIE_REPO_ROOT", "SECPIE_WORKSPACE_ROOT"] {
        if let Ok(raw) = std::env::var(key) {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                let candidate = PathBuf::from(trimmed);
                if let Some(found) = walk_up_for_core(&candidate) {
                    return found;
                }
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(found) = walk_up_for_core(&exe) {
            return found;
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        if let Some(found) = walk_up_for_core(&cwd) {
            return found;
        }
        return cwd;
    }
    PathBuf::from(".")
}

pub fn core_dir(repo_root: &Path) -> PathBuf {
    let direct = repo_root.join("secpie-core");
    if has_core_markers(&direct) {
        return direct;
    }
    let bundled = repo_root.join("resources").join("secpie-core");
    if has_core_markers(&bundled) {
        return bundled;
    }
    direct
}

pub fn load_env_map(env_path: &Path) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let Ok(content) = fs::read_to_string(env_path) else {
        return map;
    };
    for line in content.lines() {
        let trimmed = line.trim().trim_start_matches('\u{FEFF}');
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((key, val)) = trimmed.split_once('=') {
            let k = key.trim();
            let v = val.trim();
            if !k.is_empty() {
                map.insert(k.to_string(), v.to_string());
            }
        }
    }
    map
}

pub fn resolve_configured_path(
    core: &Path,
    env_map: &BTreeMap<String, String>,
    key: &str,
    default_rel: PathBuf,
) -> PathBuf {
    let raw = std::env::var(key)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| env_map.get(key).cloned().filter(|s| !s.trim().is_empty()));
    let Some(val) = raw else {
        return default_rel;
    };
    let path = PathBuf::from(val.trim());
    if path.is_absolute() {
        path
    } else {
        core.join(path)
    }
}

pub fn find_binary_in_path(name: &str) -> Option<PathBuf> {
    let exe_name = if cfg!(windows) && !name.to_ascii_lowercase().ends_with(".exe") {
        format!("{name}.exe")
    } else {
        name.to_string()
    };
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(&exe_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

pub fn find_zed_binary() -> Option<PathBuf> {
    if let Some(found) = find_binary_in_path("zed") {
        return Some(found);
    }
    if cfg!(windows) {
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
            let candidate = PathBuf::from(local_app_data)
                .join("Programs")
                .join("Zed")
                .join("Zed.exe");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        let sys_candidate = PathBuf::from(r"C:\Program Files\Zed\Zed.exe");
        if sys_candidate.is_file() {
            return Some(sys_candidate);
        }
    }
    None
}

pub fn validate_profile_id(profile: &str) -> Result<(&'static str, &'static str), String> {
    match profile.trim().to_ascii_lowercase().as_str() {
        "rtx3080" | "local-rtx3080" => Ok(("rtx3080", "local-rtx3080")),
        "laptop-cpu" | "local-cpu" => Ok(("laptop-cpu", "local-cpu")),
        other => Err(format!(
            "Unsupported profile '{other}'. Expected 'rtx3080' or 'laptop-cpu'."
        )),
    }
}

pub fn validate_clean_path_str(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Path cannot be empty.".to_string());
    }
    if trimmed.contains('\0') || trimmed.contains('\r') || trimmed.contains('\n') {
        return Err("Path contains forbidden control characters.".to_string());
    }
    if trimmed.starts_with(r"\\") && !trimmed.starts_with(r"\\?\") {
        return Err(format!("UNC network path rejected: {trimmed}"));
    }
    if trimmed.to_ascii_uppercase().starts_with(r"\\?\UNC\") {
        return Err(format!("UNC verbatim path rejected: {trimmed}"));
    }
    let check_part = if trimmed.len() >= 2 && trimmed.as_bytes()[1] == b':' {
        &trimmed[2..]
    } else {
        trimmed
    };
    if check_part.contains(':') {
        return Err(format!("Alternate data stream or illegal colon rejected: {trimmed}"));
    }
    Ok(trimmed.to_string())
}

pub fn strip_windows_verbatim(path: &Path) -> String {
    let raw = path.to_string_lossy();
    raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string()
}

pub fn to_forward_slashes(path: &Path) -> String {
    strip_windows_verbatim(path).replace('\\', "/")
}

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("Failed to open '{}': {e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Failed reading '{}': {e}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

pub fn atomic_write_text(dest: &Path, content: &str) -> Result<(), String> {
    let parent = dest
        .parent()
        .ok_or_else(|| format!("Destination has no parent directory: {}", dest.display()))?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Failed to create directory '{}': {e}", parent.display()))?;
    let tmp_name = format!(".secpie-tmp-{}.tmp", Uuid::new_v4().simple());
    let tmp_path = parent.join(tmp_name);
    let write_res = (|| -> Result<(), String> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|e| format!("Failed to create temp file '{}': {e}", tmp_path.display()))?;
        file.write_all(content.as_bytes())
            .map_err(|e| format!("Failed to write temp file '{}': {e}", tmp_path.display()))?;
        file.sync_all()
            .map_err(|e| format!("Failed to sync temp file '{}': {e}", tmp_path.display()))?;
        drop(file);
        fs::rename(&tmp_path, dest)
            .map_err(|e| format!("Failed to replace '{}': {e}", dest.display()))
    })();
    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

pub fn validate_safe_username(user: &str) -> bool {
    if user.is_empty() || user.len() > 128 {
        return false;
    }
    if user.trim() != user {
        return false;
    }
    user.chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '\\' | ' '))
}

pub fn sandbox_limits_with_env(extra_keys: &[&str], timeout_secs: u64) -> SandboxLimits {
    let mut limits = SandboxLimits::default();
    limits.timeout = Duration::from_secs(timeout_secs);
    for key in extra_keys {
        limits.allowed_env_keys.push((*key).to_string());
    }
    limits
}

/// Generates a 32-byte CSPRNG hex API key if absent. Returns `(created, acl_restricted)`.
pub fn ensure_api_key_file(key_path: &Path) -> Result<(bool, bool), String> {
    if key_path.exists() {
        return Ok((false, false));
    }
    let parent = key_path
        .parent()
        .ok_or_else(|| format!("API key path has no parent: {}", key_path.display()))?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Failed to create data directory '{}': {e}", parent.display()))?;

    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let token = hex::encode(bytes);

    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(key_path)
        .map_err(|e| format!("Failed to create API key file '{}': {e}", key_path.display()))?;
    file.write_all(token.as_bytes())
        .map_err(|e| format!("Failed to write API key file '{}': {e}", key_path.display()))?;
    file.sync_all()
        .map_err(|e| format!("Failed to sync API key file '{}': {e}", key_path.display()))?;
    drop(file);

    let acl_restricted = tighten_key_acl_windows(key_path, parent);
    Ok((true, acl_restricted))
}

fn tighten_key_acl_windows(key_path: &Path, cwd: &Path) -> bool {
    if !cfg!(windows) {
        return false;
    }
    let Some(icacls) = find_binary_in_path("icacls") else {
        return false;
    };
    let Ok(user) = std::env::var("USERNAME") else {
        return false;
    };
    if !validate_safe_username(&user) {
        return false;
    }
    let args = vec![
        key_path.to_string_lossy().into_owned(),
        "/inheritance:r".to_string(),
        "/grant:r".to_string(),
        format!("{user}:(R,W)"),
    ];
    let limits = sandbox_limits_with_env(&[], 10);
    run_sandboxed_command(&icacls.to_string_lossy(), &args, cwd, &limits)
        .is_ok_and(|out| out.exit_code == 0)
}

pub fn parse_nvidia_smi_line(stdout: &str) -> (Option<String>, Option<u64>, Option<u64>) {
    let Some(line) = stdout.lines().map(str::trim).find(|l| !l.is_empty()) else {
        return (None, None, None);
    };
    let mut parts = line.splitn(3, ',');
    let name = parts
        .next()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let total_mb = parts
        .next()
        .and_then(|s| s.trim().parse::<u64>().ok());
    let used_mb = parts
        .next()
        .and_then(|s| s.trim().parse::<u64>().ok());
    (name, total_mb, used_mb)
}

pub fn merge_json_values(base: &mut Value, patch: &Value) {
    match (base, patch) {
        (Value::Object(base_map), Value::Object(patch_map)) => {
            for (key, patch_val) in patch_map {
                match base_map.get_mut(key) {
                    Some(existing) if existing.is_object() && patch_val.is_object() => {
                        merge_json_values(existing, patch_val);
                    }
                    _ => {
                        base_map.insert(key.clone(), patch_val.clone());
                    }
                }
            }
        }
        (dest, src) => {
            *dest = src.clone();
        }
    }
}

pub fn rewrite_repo_root_paths(val: &mut Value, repo_root: &Path) {
    let win_root = strip_windows_verbatim(repo_root);
    let posix_root = win_root.replace('\\', "/");
    match val {
        Value::String(s) => {
            if s.contains(TEMPLATE_REPO_WIN) {
                *s = s.replace(TEMPLATE_REPO_WIN, &win_root);
            }
            if s.contains(TEMPLATE_REPO_POSIX) {
                *s = s.replace(TEMPLATE_REPO_POSIX, &posix_root);
            }
        }
        Value::Array(items) => {
            for item in items {
                rewrite_repo_root_paths(item, repo_root);
            }
        }
        Value::Object(map) => {
            for item in map.values_mut() {
                rewrite_repo_root_paths(item, repo_root);
            }
        }
        _ => {}
    }
}

pub fn scrub_opt(opt: Option<String>) -> Option<String> {
    opt.map(|s| scrub_text(&s).text)
}

pub fn zed_settings_path() -> Result<PathBuf, String> {
    if cfg!(windows) {
        let appdata = std::env::var_os("APPDATA")
            .ok_or_else(|| "APPDATA environment variable is not set.".to_string())?;
        Ok(PathBuf::from(appdata).join("Zed").join("settings.json"))
    } else {
        let home = std::env::var_os("HOME")
            .ok_or_else(|| "HOME environment variable is not set.".to_string())?;
        Ok(PathBuf::from(home).join(".config").join("zed").join("settings.json"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn validates_profiles_strictly() {
        assert_eq!(validate_profile_id("rtx3080"), Ok(("rtx3080", "local-rtx3080")));
        assert_eq!(validate_profile_id("LOCAL-CPU"), Ok(("laptop-cpu", "local-cpu")));
        assert!(validate_profile_id("rtx3080\nSECPIE_AIRGAP_MODE=false").is_err());
    }

    #[test]
    fn parses_nvidia_smi_output() {
        let (name, total, used) = parse_nvidia_smi_line("NVIDIA GeForce RTX 3080, 10240, 1536\n");
        assert_eq!(name.as_deref(), Some("NVIDIA GeForce RTX 3080"));
        assert_eq!(total, Some(10240));
        assert_eq!(used, Some(1536));
        assert_eq!(parse_nvidia_smi_line(""), (None, None, None));
    }

    #[test]
    fn rejects_control_chars_unc_and_ads() {
        assert!(validate_clean_path_str("src/main.rs").is_ok());
        assert!(validate_clean_path_str("bad\npath").is_err());
        assert!(validate_clean_path_str(r"\\evil\share\x").is_err());
        assert!(validate_clean_path_str(r"\\?\UNC\evil\share\x").is_err());
        assert!(validate_clean_path_str("file.txt:stream").is_err());
    }

    #[test]
    fn merges_json_recursively_preserving_user_keys() {
        let mut existing = json!({
            "theme": "One Dark",
            "telemetry": { "diagnostics": true, "metrics": true },
            "context_servers": { "other": { "command": "other" } }
        });
        let patch = json!({
            "telemetry": { "diagnostics": false, "metrics": false },
            "context_servers": { "secpie-local": { "command": "secpie.exe" } }
        });
        merge_json_values(&mut existing, &patch);
        assert_eq!(existing["theme"], "One Dark");
        assert_eq!(existing["telemetry"]["diagnostics"], false);
        assert_eq!(existing["context_servers"]["other"]["command"], "other");
        assert_eq!(existing["context_servers"]["secpie-local"]["command"], "secpie.exe");
    }

    #[test]
    fn hashes_file_with_sha256() -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("sample.bin");
        fs::write(&path, b"secpie-studio")?;
        let actual = sha256_file(&path)?;
        let mut expected_hasher = Sha256::new();
        expected_hasher.update(b"secpie-studio");
        assert_eq!(actual, hex::encode(expected_hasher.finalize()));
        Ok(())
    }

    #[test]
    fn validates_safe_windows_usernames() {
        assert!(validate_safe_username("Harshal"));
        assert!(validate_safe_username(r"CORP\alice.smith"));
        assert!(!validate_safe_username("alice;rm -rf /"));
        assert!(!validate_safe_username(""));
    }
}
