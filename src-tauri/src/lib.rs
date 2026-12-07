mod auth;
mod db;
mod engine;
mod net;
mod pgn;

use tauri::{Manager, RunEvent};

pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
            app.manage(db::Db::open(&dir)?);
            app.manage(engine::EngineState::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            engine::engine_start,
            engine::engine_go,
            engine::engine_stop,
            engine::engine_quit,
            db::save_game,
            db::import_pgn,
            db::list_games,
            db::delete_game,
            db::save_analysis,
            db::kv_get,
            db::kv_set,
            db::accounts_list,
            db::account_link,
            db::account_unlink,
            db::backup_create,
            db::backup_list,
            db::backup_restore,
            db::data_dir,
            net::chesscom_profile,
            net::chesscom_sync,
            net::lichess_profile,
            net::lichess_sync,
            net::coach_key_set,
            net::coach_key_clear,
            net::coach_key_status,
            net::coach_ask,
            auth::lichess_login,
            auth::lichess_logout,
            auth::lichess_token_present,
        ])
        .build(tauri::generate_context!())
        .expect("error while building ROOKWISE");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            handle.state::<engine::EngineState>().shutdown();
        }
    });
}
