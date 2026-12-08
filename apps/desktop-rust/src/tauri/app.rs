use super::{agents, chat::ChatRuntime, gateway::GatewayProcess};
use tauri::Manager;

#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

pub fn run() {
    tauri::Builder::default()
        .manage(GatewayProcess::default())
        .manage(ChatRuntime::default())
        .setup(|app| {
            let gateway = app.state::<GatewayProcess>();
            if let Err(error) = gateway.start() {
                gateway.remember_error(error);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_version,
            super::gateway::gateway_status,
            super::gateway::gateway_restart,
            agents::agents_list,
            agents::agents_backends,
            agents::agents_create,
            agents::agents_update,
            agents::agents_delete,
            agents::models_catalog,
            super::chat::chat_stream,
            super::chat::chat_cancel,
            super::chat::permission_respond,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Memo desktop")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<GatewayProcess>().stop();
            }
        });
}
