//! Chess.com in its own window.
//!
//! Chess.com has no API for playing from a third-party app, and driving or reading its site with
//! scripts would break its terms and its fair-play rules. So this is only a browser window: the
//! user plays on chess.com exactly as in any browser. ROOKWISE injects no script, reads nothing
//! from the page, and the window has no access to the app's commands (it is not in the
//! capability file). When the window closes, the UI imports recent games through the public
//! Published-Data API, which is the same import as Settings > Sync.
use crate::db::e2s;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const LABEL: &str = "chesscom";
const START_URL: &str = "https://www.chess.com/play/online";

/// Must stay out of capabilities/default.json: a remote site gets no IPC.
pub fn label() -> &'static str {
    LABEL
}

#[tauri::command]
pub async fn chesscom_open(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.unminimize();
        w.set_focus().map_err(e2s)?;
        return Ok(());
    }
    let win = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(START_URL.parse().map_err(e2s)?))
        .title("Chess.com - play here, ROOKWISE imports the game afterwards")
        .inner_size(1200.0, 860.0)
        .build()
        .map_err(e2s)?;
    let handle = app.clone();
    win.on_window_event(move |ev| {
        if let WindowEvent::Destroyed = ev {
            let _ = handle.emit("chesscom-closed", ());
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_window_gets_no_ipc() {
        // The main window is the only one granted commands. If this ever lists the chess.com window,
        // a remote website could call the app's Rust commands.
        let caps = include_str!("../capabilities/default.json");
        let v: serde_json::Value = serde_json::from_str(caps).unwrap();
        let windows: Vec<&str> = v["windows"].as_array().unwrap().iter().filter_map(|w| w.as_str()).collect();
        assert_eq!(windows, vec!["main"]);
        assert!(!windows.contains(&label()));
        assert!(v.get("remote").is_none());
    }

    #[test]
    fn start_url_is_https_chesscom() {
        let u: tauri::Url = START_URL.parse().unwrap();
        assert_eq!(u.scheme(), "https");
        assert_eq!(u.host_str(), Some("www.chess.com"));
    }
}
