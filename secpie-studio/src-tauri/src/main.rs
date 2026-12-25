#![forbid(unsafe_code)]
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod editor_commands;
mod fs_utils;
mod gpu_probe;
mod helpers;
mod models;
mod ollama_chat;
mod ollama_commands;
mod plugin_commands;
mod probe;
mod store_commands;
mod studio_state;
mod tool_install;
mod window_manager;
mod zed_commands;

use helpers::strip_windows_verbatim;
use studio_state::load_studio_prefs_sync;
use tauri::{Manager, WindowEvent};
use window_manager::{build_workspace_session, validate_workspace_dir, StudioWindowRegistry};

fn bind_initial_workspace(app: &tauri::App) {
    let cli_arg = std::env::args().nth(1);
    let explicit_path = cli_arg
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or_else(|| load_studio_prefs_sync().last_workspace_root);

    let (raw_path, is_explicit) = match explicit_path {
        Some(p) => (p, true),
        None => (strip_windows_verbatim(&helpers::find_repo_root()), false),
    };
    let Ok(canon) = validate_workspace_dir(&raw_path) else {
        return;
    };
    let session = build_workspace_session("main", &canon);
    let _ = app.state::<StudioWindowRegistry>().insert(session);
    if is_explicit {
        let dir_name = canon
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Workspace");
        if let Some(main_win) = app.get_webview_window("main") {
            let _ = main_win.set_title(&format!(
                "SecPie Studio \u{2014} {dir_name} ({})",
                strip_windows_verbatim(&canon)
            ));
        }
    }
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(StudioWindowRegistry::default())
        .setup(|app| {
            bind_initial_workspace(app);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                window
                    .state::<StudioWindowRegistry>()
                    .remove(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_meta,
            commands::detect_hardware,
            commands::save_wizard_config,
            commands::verify_models,
            commands::run_smoke_scan,
            zed_commands::wire_zed_config,
            zed_commands::launch_zed,
            store_commands::list_findings,
            store_commands::list_memory,
            store_commands::list_audit_and_provenance,
            store_commands::run_eval_scorecard,
            store_commands::run_autofix_loop,
            window_manager::open_workspace_window,
            window_manager::pick_and_open_workspace_window,
            window_manager::list_open_windows,
            window_manager::get_window_session,
            window_manager::set_window_workspace,
            editor_commands::pick_workspace_folder,
            editor_commands::list_workspace_tree,
            editor_commands::read_workspace_file,
            editor_commands::write_workspace_file,
            editor_commands::scan_single_file,
            studio_state::open_demo_workspace,
            studio_state::get_studio_state,
            studio_state::save_studio_state,
            plugin_commands::get_antigravity_plugin_status,
            plugin_commands::install_antigravity_plugin,
            plugin_commands::test_antigravity_plugin,
            ollama_commands::get_ollama_status,
            ollama_commands::pull_ollama_model,
            ollama_commands::unload_ollama_model,
            ollama_commands::save_model_slots,
            ollama_chat::ollama_chat,
            ollama_chat::start_ollama_daemon,
            tool_install::open_tool_download,
            tool_install::check_tool_install_status,
            tool_install::launch_downloaded_installer,
        ])
        .build(tauri::generate_context!());

    match app {
        Ok(application) => application.run(|_app_handle, _event| {}),
        Err(err) => {
            eprintln!("error while building SecPie Studio: {err}");
            std::process::exit(1);
        }
    }
}
