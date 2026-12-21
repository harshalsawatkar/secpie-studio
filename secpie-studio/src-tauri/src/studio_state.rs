use crate::fs_utils::atomic_write_text;
use crate::helpers::{strip_windows_verbatim, studio_app_data_dir, validate_clean_path_str};
use crate::window_manager::{build_workspace_session, validate_workspace_dir, StudioWindowRegistry};
use secpie_llm::validate_airgap_url;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, State, WebviewWindow};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioPrefs {
    #[serde(default)]
    pub setup_completed: bool,
    #[serde(default)]
    pub last_workspace_root: Option<String>,
    #[serde(default)]
    pub recent_workspaces: Vec<String>,
    #[serde(default = "default_profile_str")]
    pub selected_profile: String,
    #[serde(default)]
    pub high_context: bool,
    #[serde(default)]
    pub open_tabs: Vec<String>,
    #[serde(default)]
    pub active_tab: Option<String>,
    #[serde(default)]
    pub model_slots: Option<Value>,
}

fn default_profile_str() -> String {
    "rtx3080".to_string()
}

impl Default for StudioPrefs {
    fn default() -> Self {
        Self {
            setup_completed: false,
            last_workspace_root: None,
            recent_workspaces: Vec::new(),
            selected_profile: default_profile_str(),
            high_context: false,
            open_tabs: Vec::new(),
            active_tab: None,
            model_slots: None,
        }
    }
}

fn prefs_file_path() -> PathBuf {
    studio_app_data_dir().join("studio-prefs.json")
}

pub fn load_studio_prefs_sync() -> StudioPrefs {
    let path = prefs_file_path();
    let Ok(raw) = fs::read_to_string(&path) else {
        return StudioPrefs::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_studio_prefs_sync(mut prefs: StudioPrefs) -> Result<StudioPrefs, String> {
    if let Some(ref slots) = prefs.model_slots {
        if let Some(url) = slots.get("baseUrl").and_then(Value::as_str) {
            validate_airgap_url(url).map_err(|e| format!("Blocked non-loopback model URL: {e}"))?;
        }
    }
    if let Some(ref root) = prefs.last_workspace_root {
        let clean = validate_clean_path_str(root)?;
        prefs.last_workspace_root = Some(clean.clone());
        if !prefs.recent_workspaces.contains(&clean) {
            prefs.recent_workspaces.insert(0, clean);
        }
        prefs.recent_workspaces.truncate(10);
    }
    let rendered = serde_json::to_string_pretty(&prefs)
        .map_err(|e| format!("Failed serializing studio prefs: {e}"))?;
    atomic_write_text(&prefs_file_path(), &(rendered + "\n"))?;
    Ok(prefs)
}

#[tauri::command]
pub fn get_studio_state(_app: AppHandle) -> Result<StudioPrefs, String> {
    Ok(load_studio_prefs_sync())
}

#[tauri::command]
pub fn save_studio_state(_app: AppHandle, prefs: StudioPrefs) -> Result<StudioPrefs, String> {
    save_studio_prefs_sync(prefs)
}

#[tauri::command]
pub fn open_demo_workspace(
    window: WebviewWindow,
    registry: State<'_, StudioWindowRegistry>,
) -> Result<String, String> {
    let demo_dir = studio_app_data_dir().join("demo-workspace");
    let src_dir = demo_dir.join("src");
    fs::create_dir_all(&src_dir)
        .map_err(|e| format!("Failed creating demo workspace: {e}"))?;

    let sample_ts = concat!(
        "// Synthetic scrubbed security sample (zero real secrets or PII)\n",
        "import crypto from \"crypto\";\n\n",
        "export function lookupAccount(db: any, userId: string): string {\n",
        "  const digest = crypto.createHash(\"md5\").update(userId).digest(\"hex\");\n",
        "  const sql = \"SELECT id, plan FROM accounts WHERE id = '\" + userId + \"'\";\n",
        "  return db.query(sql) + digest;\n",
        "}\n"
    );
    let sample_rs = concat!(
        "// Synthetic security demo - safe offline sample\n",
        "pub fn parse_port(raw: &str) -> u16 {\n",
        "    // Access check \u{202E}nimda\u{200B} gate\n",
        "    raw.parse::<u16>().",
        "unwra",
        "p()\n",
        "}\n"
    );
    let sample_readme = "# SecPie Security Demo Workspace\n\nSynthetic sample files demonstrating offline SECPIE-* catches.\n";

    atomic_write_text(&src_dir.join("auth_handler.ts"), sample_ts)?;
    atomic_write_text(&src_dir.join("unicode_check.rs"), sample_rs)?;
    atomic_write_text(&demo_dir.join("README.md"), sample_readme)?;

    let canon = validate_workspace_dir(&strip_windows_verbatim(&demo_dir))?;
    let session = build_workspace_session(window.label(), &canon);
    registry.insert(session.clone())?;
    let _ = window.set_title("SecPie Studio \u{2014} demo-workspace");
    Ok(session.workspace_root)
}
