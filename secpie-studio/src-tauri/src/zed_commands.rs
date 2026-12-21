use crate::fs_utils::{atomic_write_text, merge_json_values, rewrite_repo_root_paths};
use crate::helpers::{
    core_dir, find_repo_root, find_zed_binary, load_active_env_map, mutable_data_dir,
    resolve_target_dir, secpie_exe_path, strip_windows_verbatim, zed_settings_path,
};
use crate::models::{LaunchZedResult, ZedWireResult};
use chrono::Utc;
use serde_json::Value;
use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};

fn rewrite_zed_secpie_paths(val: &mut Value, exe: &Path, core: &Path, data_dir: &Path) {
    let exe_str = strip_windows_verbatim(exe);
    let agents_str = strip_windows_verbatim(&core.join("agents"));
    let rules_str = strip_windows_verbatim(&core.join("rules"));
    let db_str = strip_windows_verbatim(&data_dir.join("secpie_local.db"));
    let key_str = strip_windows_verbatim(&data_dir.join("llama.api_key"));

    match val {
        Value::Object(map) => {
            if let Some(Value::String(cmd)) = map.get_mut("command") {
                if cmd.ends_with("secpie.exe") || cmd.ends_with("secpie") {
                    *cmd = exe_str.clone();
                }
            }
            if let Some(Value::Object(env_obj)) = map.get_mut("env") {
                env_obj.insert("SECPIE_AGENTS_DIR".to_string(), Value::String(agents_str.clone()));
                env_obj.insert("SECPIE_RULES_DIR".to_string(), Value::String(rules_str.clone()));
                env_obj.insert("SECPIE_SQLITE_PATH".to_string(), Value::String(db_str.clone()));
                env_obj.insert("SECPIE_API_KEY_FILE".to_string(), Value::String(key_str.clone()));
            }
            for child in map.values_mut() {
                rewrite_zed_secpie_paths(child, exe, core, data_dir);
            }
        }
        Value::Array(items) => {
            for item in items {
                rewrite_zed_secpie_paths(item, exe, core, data_dir);
            }
        }
        _ => {}
    }
}

#[tauri::command]
pub fn wire_zed_config() -> Result<ZedWireResult, String> {
    let repo_root = find_repo_root();
    let core = core_dir(&repo_root);
    let data_dir = mutable_data_dir(&repo_root).join("data");
    let exe = secpie_exe_path(&core);
    let dev_template = repo_root
        .join("secpie-clients")
        .join("zed-acp-config")
        .join("settings.json");
    let template_path = if dev_template.is_file() {
        dev_template
    } else {
        core.join("zed-acp-config").join("settings.json")
    };
    let template_raw = fs::read_to_string(&template_path)
        .map_err(|e| format!("Failed reading Zed template '{}': {e}", template_path.display()))?;
    let mut template_val: Value =
        serde_json::from_str(&template_raw).map_err(|e| format!("Invalid Zed template JSON: {e}"))?;
    rewrite_repo_root_paths(&mut template_val, &repo_root);
    rewrite_zed_secpie_paths(&mut template_val, &exe, &core, &data_dir);
    let merged_keys: Vec<String> = template_val
        .as_object()
        .map(|obj| obj.keys().cloned().collect())
        .unwrap_or_default();

    let target_path = zed_settings_path()?;
    let mut backup_path = String::new();
    let mut merged = if target_path.is_file() {
        let existing_raw = fs::read_to_string(&target_path)
            .map_err(|e| format!("Failed reading existing Zed settings: {e}"))?;
        let ts = Utc::now().format("%Y%m%dT%H%M%SZ");
        let bak_path = target_path.with_file_name(format!("settings.json.bak-{ts}"));
        fs::copy(&target_path, &bak_path)
            .map_err(|e| format!("Failed backing up Zed settings to '{}': {e}", bak_path.display()))?;
        backup_path = strip_windows_verbatim(&bak_path);
        if existing_raw.trim().is_empty() {
            Value::Object(serde_json::Map::new())
        } else {
            serde_json::from_str::<Value>(&existing_raw).map_err(|e| {
                format!(
                    "Existing Zed settings.json could not be parsed as strict JSON: {e}. Backup preserved at '{}'.",
                    bak_path.display()
                )
            })?
        }
    } else {
        Value::Object(serde_json::Map::new())
    };

    merge_json_values(&mut merged, &template_val);
    let rendered = serde_json::to_string_pretty(&merged)
        .map_err(|e| format!("Failed serializing merged Zed settings: {e}"))?;
    atomic_write_text(&target_path, &(rendered + "\n"))?;
    let plugin_ready = repo_root.join("secpie-plugin").join("plugin.json").is_file()
        || repo_root.join("resources").join("secpie-plugin").join("plugin.json").is_file();

    Ok(ZedWireResult {
        wired: true,
        backup_path,
        settings_path: strip_windows_verbatim(&target_path),
        template_path: strip_windows_verbatim(&template_path),
        antigravity_plugin_ready: plugin_ready,
        merged_keys,
    })
}

#[tauri::command]
pub fn launch_zed(workspace_path: String) -> Result<LaunchZedResult, String> {
    let zed_bin = find_zed_binary().ok_or_else(|| {
        "Zed executable ('zed') was not found in PATH or standard install location. Install with: winget install ZedIndustries.Zed".to_string()
    })?;
    let repo_root = find_repo_root();
    let (_env_path, env_map) = load_active_env_map(&repo_root);
    let validated = resolve_target_dir(&repo_root, &env_map, &workspace_path)?;

    Command::new(&zed_bin)
        .arg(&validated)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed launching Zed: {e}"))?;

    let ws_display = strip_windows_verbatim(&validated);
    Ok(LaunchZedResult {
        launched: true,
        message: format!("Launched stock Zed for {ws_display}"),
        executable: strip_windows_verbatim(&zed_bin),
        workspace_path: ws_display,
    })
}
