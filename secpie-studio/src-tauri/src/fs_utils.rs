use crate::helpers::{find_binary_in_path, strip_windows_verbatim, TEMPLATE_REPO_POSIX, TEMPLATE_REPO_WIN};
use rand::rngs::OsRng;
use rand::RngCore;
use secpie_sandbox::{run_sandboxed_command, SandboxLimits};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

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

pub fn sha256_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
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
        for attempt in 0..3 {
            match fs::rename(&tmp_path, dest) {
                Ok(()) => return Ok(()),
                Err(e) if attempt < 2 && e.kind() == std::io::ErrorKind::PermissionDenied => {
                    std::thread::sleep(Duration::from_millis(15));
                }
                Err(e) => return Err(format!("Failed to replace '{}': {e}", dest.display())),
            }
        }
        Ok(())
    })();
    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

pub fn validate_safe_username(user: &str) -> bool {
    if user.is_empty() || user.len() > 128 || user.trim() != user {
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
        Value::Array(items) => items.iter_mut().for_each(|i| rewrite_repo_root_paths(i, repo_root)),
        Value::Object(map) => map.values_mut().for_each(|i| rewrite_repo_root_paths(i, repo_root)),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn merges_json_recursively_preserving_user_keys() {
        let mut existing = json!({
            "theme": "One Dark",
            "telemetry": { "diagnostics": true, "metrics": true }
        });
        let patch = json!({
            "telemetry": { "diagnostics": false, "metrics": false }
        });
        merge_json_values(&mut existing, &patch);
        assert_eq!(existing["theme"], "One Dark");
        assert_eq!(existing["telemetry"]["diagnostics"], false);
    }

    #[test]
    fn hashes_file_with_sha256() -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("sample.bin");
        fs::write(&path, b"secpie-studio")?;
        assert_eq!(sha256_file(&path)?, sha256_bytes(b"secpie-studio"));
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
