use secpie_sandbox::canonical_jail;
use secpie_scrub::scrub_text;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

pub const DEFAULT_INFERENCE_URL: &str = "http://127.0.0.1:8081/v1";
pub const DEFAULT_EMBEDDING_URL: &str = "http://127.0.0.1:8082/v1";
pub const DEFAULT_OLLAMA_URL: &str = "http://127.0.0.1:11434";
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
                if let Some(found) = walk_up_for_core(&PathBuf::from(trimmed)) {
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

pub fn is_bundled_core(repo_root: &Path) -> bool {
    !has_core_markers(&repo_root.join("secpie-core"))
        && has_core_markers(&repo_root.join("resources").join("secpie-core"))
}

pub fn studio_app_data_dir() -> PathBuf {
    if cfg!(windows) {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            return PathBuf::from(local).join("SecPieStudio");
        }
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            return PathBuf::from(profile)
                .join("AppData")
                .join("Local")
                .join("SecPieStudio");
        }
    } else if let Some(xdg) = std::env::var_os("XDG_DATA_HOME") {
        return PathBuf::from(xdg).join("SecPieStudio");
    } else if let Some(home) = std::env::var_os("HOME") {
        return PathBuf::from(home)
            .join(".local")
            .join("share")
            .join("SecPieStudio");
    }
    find_repo_root().join(".secpie-studio-data")
}

/// Returns `%LOCALAPPDATA%\SecPieStudio` when running from bundled `resources/secpie-core`,
/// or `secpie-core/` in a source clone so NSIS upgrades never wipe mutable configs/keys.
pub fn mutable_data_dir(repo_root: &Path) -> PathBuf {
    if is_bundled_core(repo_root) {
        studio_app_data_dir()
    } else {
        core_dir(repo_root)
    }
}

pub fn secpie_exe_path(core: &Path) -> PathBuf {
    let bin = if cfg!(windows) { "secpie.exe" } else { "secpie" };
    let bundled = core.join(bin);
    if bundled.is_file() {
        return bundled;
    }
    core.join("target").join("release").join(bin)
}

pub fn resolve_target_dir(
    repo_root: &Path,
    env_map: &BTreeMap<String, String>,
    raw: &str,
) -> Result<PathBuf, String> {
    let core = core_dir(repo_root);
    let configured_root =
        resolve_configured_path(&core, env_map, "SECPIE_WORKSPACE_ROOT", repo_root.to_path_buf());
    let candidate = if raw.trim().is_empty() {
        configured_root.clone()
    } else {
        PathBuf::from(validate_clean_path_str(raw)?)
    };
    let jailed = canonical_jail(&configured_root, &candidate)
        .or_else(|_| canonical_jail(repo_root, &candidate))
        .map_err(|e| {
            format!(
                "Workspace path rejected by sandbox jail ({e}). Choose a folder inside '{}'.",
                strip_windows_verbatim(&configured_root)
            )
        })?;
    if !jailed.is_dir() {
        return Err(format!("Path is not an existing directory: {}", jailed.display()));
    }
    Ok(jailed)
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

pub fn load_active_env_map(repo_root: &Path) -> (PathBuf, BTreeMap<String, String>) {
    let mutable = mutable_data_dir(repo_root).join(".env.local");
    if mutable.is_file() {
        let map = load_env_map(&mutable);
        return (mutable, map);
    }
    let core_env = core_dir(repo_root).join(".env.local");
    if core_env.is_file() {
        let map = load_env_map(&core_env);
        return (core_env, map);
    }
    (mutable, BTreeMap::new())
}

pub fn resolve_configured_path(
    base: &Path,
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
        base.join(path)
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
        let mut candidates = Vec::new();
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let base = PathBuf::from(local);
            candidates.push(base.join("Programs").join("Zed").join("Zed.exe"));
            candidates.push(base.join("Programs").join("Zed").join("bin").join("zed.exe"));
            candidates.push(base.join("Zed").join("Zed.exe"));
            candidates.push(base.join("Microsoft").join("WinGet").join("Links").join("zed.exe"));
        }
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            candidates.push(
                PathBuf::from(profile)
                    .join("scoop")
                    .join("shims")
                    .join("zed.exe"),
            );
        }
        candidates.push(PathBuf::from(r"C:\Program Files\Zed\Zed.exe"));
        for candidate in candidates {
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

pub fn validate_profile_id(profile: &str) -> Result<(&'static str, &'static str), String> {
    match profile.trim().to_ascii_lowercase().as_str() {
        "rtx3080" | "local-rtx3080" => Ok(("rtx3080", "local-rtx3080")),
        "laptop-cpu" | "local-cpu" => Ok(("laptop-cpu", "local-cpu")),
        "ollama-rtx3080" => Ok(("rtx3080", "ollama-rtx3080")),
        "ollama-cpu" => Ok(("laptop-cpu", "ollama-cpu")),
        other => Err(format!(
            "Unsupported profile '{other}'. Expected 'rtx3080', 'laptop-cpu', 'ollama-rtx3080', or 'ollama-cpu'."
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
    let after_verbatim = trimmed.strip_prefix(r"\\?\").unwrap_or(trimmed);
    let check_part = if after_verbatim.len() >= 2
        && after_verbatim.as_bytes()[0].is_ascii_alphabetic()
        && after_verbatim.as_bytes()[1] == b':'
    {
        &after_verbatim[2..]
    } else {
        after_verbatim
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

    #[test]
    fn validates_profiles_strictly() {
        assert_eq!(validate_profile_id("rtx3080"), Ok(("rtx3080", "local-rtx3080")));
        assert_eq!(validate_profile_id("LOCAL-CPU"), Ok(("laptop-cpu", "local-cpu")));
        assert_eq!(validate_profile_id("ollama-rtx3080"), Ok(("rtx3080", "ollama-rtx3080")));
        assert!(validate_profile_id("rtx3080\nSECPIE_AIRGAP_MODE=false").is_err());
    }

    #[test]
    fn rejects_control_chars_unc_and_ads() {
        assert!(validate_clean_path_str("src/main.rs").is_ok());
        assert!(validate_clean_path_str(r"C:\Users\alice\repo").is_ok());
        assert!(validate_clean_path_str(r"\\?\C:\Users\alice\repo").is_ok());
        assert!(validate_clean_path_str("bad\npath").is_err());
        assert!(validate_clean_path_str(r"\\evil\share\x").is_err());
        assert!(validate_clean_path_str(r"\\?\UNC\evil\share\x").is_err());
        assert!(validate_clean_path_str("file.txt:stream").is_err());
        assert!(validate_clean_path_str(r"\\?\C:\Users\alice\file.txt:ads").is_err());
    }
}
