#![forbid(unsafe_code)]
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod helpers;
mod models;
mod probe;
mod store_commands;

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::get_app_meta,
            commands::detect_hardware,
            commands::save_wizard_config,
            commands::verify_models,
            commands::wire_zed_config,
            commands::launch_zed,
            commands::run_smoke_scan,
            store_commands::list_findings,
            store_commands::list_memory,
            store_commands::list_audit_and_provenance,
            store_commands::run_eval_scorecard,
            store_commands::run_autofix_loop,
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
