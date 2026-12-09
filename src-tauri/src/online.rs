//! Live play on Lichess through the official Board API (OAuth scope `board:play`).
//! All HTTP stays in Rust. NDJSON streams are read here and forwarded to the UI as Tauri events:
//!   li-event   raw event from /api/stream/event (gameStart, gameFinish, challenge...)
//!   li-game    { id, data } for every line of /api/board/game/stream/{id} (gameFull, gameState...)
//!   li-status  { stream, id, state, message } for connection state ("open", "reconnecting", "error", "closed")
//!
//! Fair play: the Board API is for humans at a board. Lichess forbids engine assistance, so the
//! live-game screen in the UI has no engine, hints, explorer or coach.
use crate::db::e2s;
use crate::net::{client, stream_client, token};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, State};

const BASE: &str = "https://lichess.org";
/// Lichess sends a keep-alive line every few seconds; silence for this long means the link is dead.
const IDLE_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Default)]
pub struct OnlineState {
    events: Mutex<Option<JoinHandle<()>>>,
    seek: Mutex<Option<JoinHandle<()>>>,
    games: Mutex<HashMap<String, JoinHandle<()>>>,
}

#[derive(Serialize, Clone)]
struct StatusEv<'a> {
    stream: &'a str,
    id: Option<&'a str>,
    state: &'a str,
    message: Option<String>,
}

fn status(app: &AppHandle, stream: &str, id: Option<&str>, state: &str, message: Option<String>) {
    let _ = app.emit("li-status", StatusEv { stream, id, state, message });
}

// ------------------------------------------------------------------ errors

#[derive(Debug, PartialEq)]
pub struct Fail {
    /// Retrying cannot help (bad token, unknown game, rejected request).
    pub fatal: bool,
    /// Wait this long before retrying (rate limits), 0 = use the normal backoff.
    pub wait_secs: u64,
    pub msg: String,
}

impl Fail {
    fn retry(m: impl Into<String>) -> Fail {
        Fail { fatal: false, wait_secs: 0, msg: m.into() }
    }
}

/// Pulls a readable message out of a Lichess error body: {"error":"..."} or {"error":{"field":["..."]}}.
pub fn api_error(body: &str) -> Option<String> {
    let v: Value = serde_json::from_str(body).ok()?;
    let msg = match &v["error"] {
        Value::String(s) => s.clone(),
        Value::Object(m) => {
            let parts: Vec<String> = m
                .iter()
                .flat_map(|(k, val)| match val {
                    Value::Array(a) => a.iter().filter_map(|x| x.as_str().map(|s| format!("{}: {}", k, s))).collect::<Vec<_>>(),
                    Value::String(s) => vec![format!("{}: {}", k, s)],
                    _ => vec![],
                })
                .collect();
            if parts.is_empty() {
                return None;
            }
            parts.join("; ")
        }
        _ => return None,
    };
    Some(msg.chars().take(300).collect())
}

pub fn classify(status: u16, body_msg: Option<String>) -> Fail {
    match status {
        401 | 403 => Fail {
            fatal: true,
            wait_secs: 0,
            msg: "Lichess refused the request. Your sign-in may lack permission to play: sign out and sign in again in Settings.".into(),
        },
        404 => Fail { fatal: true, wait_secs: 0, msg: body_msg.unwrap_or_else(|| "Not found on Lichess".into()) },
        400 => Fail { fatal: true, wait_secs: 0, msg: body_msg.unwrap_or_else(|| "Lichess rejected the request".into()) },
        429 => Fail { fatal: false, wait_secs: 60, msg: "Rate limited by Lichess. Waiting a minute before trying again.".into() },
        s => Fail { fatal: false, wait_secs: 0, msg: body_msg.unwrap_or_else(|| format!("Lichess returned HTTP {}", s)) },
    }
}

async fn fail_from(r: reqwest::Response) -> Fail {
    let st = r.status().as_u16();
    let body = r.text().await.unwrap_or_default();
    classify(st, api_error(&body))
}

// ------------------------------------------------------------------ validation

pub fn valid_game_id(s: &str) -> Result<(), String> {
    if (8..=12).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric()) {
        Ok(())
    } else {
        Err("Invalid game id".into())
    }
}

pub fn valid_uci(m: &str) -> bool {
    let b = m.as_bytes();
    (b.len() == 4 || b.len() == 5)
        && (b'a'..=b'h').contains(&b[0])
        && (b'1'..=b'8').contains(&b[1])
        && (b'a'..=b'h').contains(&b[2])
        && (b'1'..=b'8').contains(&b[3])
        && (b.len() == 4 || matches!(b[4], b'q' | b'r' | b'b' | b'n'))
}

#[derive(Deserialize)]
pub struct SeekReq {
    pub minutes: f64,
    pub increment: u32,
    pub rated: bool,
    pub color: String,
}

/// Standard chess only. Returns the form fields for POST /api/board/seek.
pub fn validate_seek(s: &SeekReq) -> Result<Vec<(&'static str, String)>, String> {
    if !s.minutes.is_finite() || !(0.0..=180.0).contains(&s.minutes) || s.increment > 180 {
        return Err("Time control out of range (0-180 minutes, 0-180 seconds increment)".into());
    }
    if s.minutes == 0.0 && s.increment == 0 {
        return Err("Choose a time control".into());
    }
    const MINUTES: [f64; 5] = [0.25, 0.5, 0.75, 1.0, 1.5];
    let minutes_ok = s.minutes == 0.0 || MINUTES.contains(&s.minutes) || (s.minutes >= 2.0 && s.minutes.fract() == 0.0);
    let inc_ok = s.increment <= 20 || [25, 30, 35, 40, 45, 60, 90, 120, 150, 180].contains(&s.increment);
    if !minutes_ok || !inc_ok {
        return Err("Lichess does not accept that time control. Pick a preset or a whole number of minutes".into());
    }
    // Lichess's Board API (third-party boards) only allows Blitz and slower: estimated duration of at least 180 s.
    if s.minutes * 60.0 + 40.0 * (s.increment as f64) < 180.0 {
        return Err("Lichess does not allow Bullet in third-party apps. Choose 3+0 or slower".into());
    }
    if !["random", "white", "black"].contains(&s.color.as_str()) {
        return Err("Unknown colour".into());
    }
    Ok(vec![
        ("rated", s.rated.to_string()),
        ("time", s.minutes.to_string()),
        ("increment", s.increment.to_string()),
        ("variant", "standard".to_string()),
        ("color", s.color.clone()),
    ])
}

// ------------------------------------------------------------------ NDJSON streams

/// Splits complete lines off the front of `buf` and parses them; a partial last line stays in the buffer.
/// Blank lines (keep-alives) and lines that are not JSON are skipped.
pub fn drain_lines(buf: &mut Vec<u8>) -> Vec<Value> {
    let mut out = Vec::new();
    while let Some(pos) = buf.iter().position(|b| *b == b'\n') {
        let line: Vec<u8> = buf.drain(..=pos).collect();
        let s = String::from_utf8_lossy(&line);
        let t = s.trim();
        if t.is_empty() {
            continue;
        }
        if let Ok(v) = serde_json::from_str::<Value>(t) {
            out.push(v);
        }
    }
    out
}

/// Reads a streamed response until the server closes it, calling `on` for each JSON line.
async fn pump<F: FnMut(Value)>(mut r: reqwest::Response, mut on: F) -> Result<(), Fail> {
    let mut buf: Vec<u8> = Vec::new();
    loop {
        match tokio::time::timeout(IDLE_TIMEOUT, r.chunk()).await {
            Err(_) => return Err(Fail::retry("Connection to Lichess timed out")),
            Ok(Err(e)) => return Err(Fail::retry(e2s(e))),
            Ok(Ok(None)) => return Ok(()),
            Ok(Ok(Some(c))) => {
                buf.extend_from_slice(&c);
                if buf.len() > 2 * 1024 * 1024 {
                    return Err(Fail::retry("Unexpected data from Lichess"));
                }
                for v in drain_lines(&mut buf) {
                    on(v);
                }
            }
        }
    }
}

pub fn is_live(status: &str) -> bool {
    matches!(status, "created" | "started")
}

/// True when a gameFull / gameState line says the game is over (so the stream will not carry more moves).
pub fn is_finished(v: &Value) -> bool {
    let st = match v["type"].as_str() {
        Some("gameFull") => &v["state"]["status"],
        Some("gameState") => &v["status"],
        _ => return false,
    };
    st.as_str().map_or(false, |s| !is_live(s))
}

/// Runs `once` until it finishes (Ok(true)) or fails fatally; otherwise reconnects with backoff.
async fn keep_alive<F, Fut>(app: AppHandle, stream: &'static str, id: Option<String>, mut once: F)
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<bool, Fail>>,
{
    let mut delay = 1u64;
    loop {
        let sleep_for = match once().await {
            Ok(true) => {
                status(&app, stream, id.as_deref(), "closed", None);
                return;
            }
            Ok(false) => {
                status(&app, stream, id.as_deref(), "reconnecting", None);
                delay
            }
            Err(f) => {
                if f.fatal {
                    status(&app, stream, id.as_deref(), "error", Some(f.msg));
                    return;
                }
                status(&app, stream, id.as_deref(), "reconnecting", Some(f.msg));
                if f.wait_secs > 0 { f.wait_secs } else { delay }
            }
        };
        tokio::time::sleep(Duration::from_secs(sleep_for)).await;
        delay = (delay * 2).min(30);
    }
}

fn need_token() -> Result<String, String> {
    token("lichess").ok_or_else(|| "Sign in with Lichess in Settings first (a username link cannot play games).".to_string())
}

async fn events_once(app: &AppHandle, tok: &str) -> Result<bool, Fail> {
    let r = stream_client().map_err(Fail::retry)?.get(format!("{}/api/stream/event", BASE)).bearer_auth(tok).send().await.map_err(|e| Fail::retry(e2s(e)))?;
    if !r.status().is_success() {
        return Err(fail_from(r).await);
    }
    status(app, "events", None, "open", None);
    pump(r, |v| {
        let _ = app.emit("li-event", v);
    })
    .await?;
    Ok(false)
}

async fn game_once(app: &AppHandle, tok: &str, id: &str) -> Result<bool, Fail> {
    let r = stream_client().map_err(Fail::retry)?.get(format!("{}/api/board/game/stream/{}", BASE, id)).bearer_auth(tok).send().await.map_err(|e| Fail::retry(e2s(e)))?;
    if !r.status().is_success() {
        return Err(fail_from(r).await);
    }
    status(app, "game", Some(id), "open", None);
    let mut finished = false;
    pump(r, |v| {
        if is_finished(&v) {
            finished = true;
        }
        let _ = app.emit("li-game", json!({ "id": id, "data": v }));
    })
    .await?;
    Ok(finished)
}

async fn seek_once(tok: &str, form: &[(&'static str, String)]) -> Result<(), Fail> {
    let r = stream_client().map_err(Fail::retry)?.post(format!("{}/api/board/seek", BASE)).bearer_auth(tok).form(form).send().await.map_err(|e| Fail::retry(e2s(e)))?;
    if !r.status().is_success() {
        return Err(fail_from(r).await);
    }
    // The body carries no data: Lichess keeps it open while the seek is live and closes it when a
    // game is created. Dropping this future (cancel) closes the connection, which cancels the seek.
    pump(r, |_| {}).await
}

async fn post_ok(path: &str) -> Result<(), String> {
    let tok = need_token()?;
    let r = client()?.post(format!("{}{}", BASE, path)).bearer_auth(tok).send().await.map_err(e2s)?;
    if r.status().is_success() {
        return Ok(());
    }
    Err(fail_from(r).await.msg)
}

// ------------------------------------------------------------------ commands

/// Opens (or reopens) the account event stream. Call before seeking so no gameStart is missed.
#[tauri::command]
pub fn lichess_online_start(app: AppHandle, state: State<'_, OnlineState>) -> Result<(), String> {
    let tok = need_token()?;
    let mut slot = state.events.lock().map_err(e2s)?;
    if let Some(old) = slot.take() {
        old.abort();
    }
    *slot = Some(tauri::async_runtime::spawn(async move {
        let handle = app.clone();
        keep_alive(handle, "events", None, move || {
            let (a, t) = (app.clone(), tok.clone());
            async move { events_once(&a, &t).await }
        })
        .await;
    }));
    Ok(())
}

#[tauri::command]
pub fn lichess_online_stop(state: State<'_, OnlineState>) -> Result<(), String> {
    if let Some(h) = state.events.lock().map_err(e2s)?.take() {
        h.abort();
    }
    if let Some(h) = state.seek.lock().map_err(e2s)?.take() {
        h.abort();
    }
    for (_, h) in state.games.lock().map_err(e2s)?.drain() {
        h.abort();
    }
    Ok(())
}

#[tauri::command]
pub fn lichess_seek(app: AppHandle, state: State<'_, OnlineState>, req: SeekReq) -> Result<(), String> {
    let form = validate_seek(&req)?;
    let tok = need_token()?;
    let mut slot = state.seek.lock().map_err(e2s)?;
    if let Some(old) = slot.take() {
        old.abort();
    }
    *slot = Some(tauri::async_runtime::spawn(async move {
        status(&app, "seek", None, "open", None);
        match seek_once(&tok, &form).await {
            Ok(()) => status(&app, "seek", None, "closed", None),
            Err(f) => status(&app, "seek", None, "error", Some(f.msg)),
        }
    }));
    Ok(())
}

#[tauri::command]
pub fn lichess_seek_cancel(state: State<'_, OnlineState>) -> Result<(), String> {
    if let Some(h) = state.seek.lock().map_err(e2s)?.take() {
        h.abort();
    }
    Ok(())
}

/// Starts streaming one game. Lichess answers with gameFull first, then gameState lines.
#[tauri::command]
pub fn lichess_game_open(app: AppHandle, state: State<'_, OnlineState>, game_id: String) -> Result<(), String> {
    valid_game_id(&game_id)?;
    let tok = need_token()?;
    let mut games = state.games.lock().map_err(e2s)?;
    if let Some(old) = games.remove(&game_id) {
        old.abort();
    }
    let id = game_id.clone();
    let h = tauri::async_runtime::spawn(async move {
        let handle = app.clone();
        let key = id.clone();
        keep_alive(handle, "game", Some(key), move || {
            let (a, t, i) = (app.clone(), tok.clone(), id.clone());
            async move { game_once(&a, &t, &i).await }
        })
        .await;
    });
    games.insert(game_id, h);
    Ok(())
}

#[tauri::command]
pub async fn lichess_game_move(game_id: String, uci: String, offering_draw: Option<bool>) -> Result<(), String> {
    valid_game_id(&game_id)?;
    if !valid_uci(&uci) {
        return Err("Invalid move".into());
    }
    let mut path = format!("/api/board/game/{}/move/{}", game_id, uci);
    if offering_draw == Some(true) {
        path.push_str("?offeringDraw=true");
    }
    post_ok(&path).await
}

/// resign | abort | draw-yes (offer or accept) | draw-no (decline)
#[tauri::command]
pub async fn lichess_game_action(game_id: String, action: String) -> Result<(), String> {
    valid_game_id(&game_id)?;
    let tail = match action.as_str() {
        "resign" => "resign",
        "abort" => "abort",
        "draw-yes" => "draw/yes",
        "draw-no" => "draw/no",
        _ => return Err("Unknown action".into()),
    };
    post_ok(&format!("/api/board/game/{}/{}", game_id, tail)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drain_handles_split_chunks_and_keepalives() {
        let mut buf = b"{\"type\":\"gameFull\"}\n\n{\"type\":\"gameSt".to_vec();
        let first = drain_lines(&mut buf);
        assert_eq!(first.len(), 1);
        assert_eq!(first[0]["type"], "gameFull");
        assert_eq!(buf, b"{\"type\":\"gameSt".to_vec(), "partial line is kept");
        buf.extend_from_slice(b"ate\",\"moves\":\"e2e4\"}\r\n");
        let second = drain_lines(&mut buf);
        assert_eq!(second.len(), 1);
        assert_eq!(second[0]["moves"], "e2e4");
        assert!(buf.is_empty());
    }

    #[test]
    fn drain_skips_garbage() {
        let mut buf = b"not json\n{\"a\":1}\n".to_vec();
        assert_eq!(drain_lines(&mut buf).len(), 1);
    }

    #[test]
    fn finished_detection() {
        assert!(!is_finished(&json!({"type":"gameFull","state":{"status":"started"}})));
        assert!(is_finished(&json!({"type":"gameFull","state":{"status":"mate"}})));
        assert!(is_finished(&json!({"type":"gameState","status":"resign","winner":"white"})));
        assert!(!is_finished(&json!({"type":"gameState","status":"created"})));
        assert!(!is_finished(&json!({"type":"chatLine","text":"hi"})));
        assert!(!is_finished(&json!({"type":"opponentGone","gone":true})));
    }

    #[test]
    fn error_messages() {
        assert_eq!(api_error("{\"error\":\"Not your turn\"}").as_deref(), Some("Not your turn"));
        assert_eq!(api_error("{\"error\":{\"time\":[\"Must be a number\"]}}").as_deref(), Some("time: Must be a number"));
        assert_eq!(api_error("<html>"), None);
        assert!(classify(401, None).fatal);
        assert!(classify(400, Some("Piece not found".into())).msg.contains("Piece"));
        let rl = classify(429, None);
        assert!(!rl.fatal && rl.wait_secs == 60);
        assert!(!classify(503, None).fatal);
    }

    #[test]
    fn move_and_id_validation() {
        for ok in ["e2e4", "e7e8q", "a1h8", "e1g1"] {
            assert!(valid_uci(ok), "{}", ok);
        }
        for bad in ["", "e2", "e2e4x", "i2e4", "e9e4", "e7e8k", "e2e4\n", "e2e4/../x"] {
            assert!(!valid_uci(bad), "{}", bad);
        }
        assert!(valid_game_id("AbCd1234").is_ok());
        assert!(valid_game_id("AbCd1234wxyz").is_ok());
        assert!(valid_game_id("../etc").is_err());
        assert!(valid_game_id("abc").is_err());
        assert!(valid_game_id("abcd1234/resign").is_err());
    }

    #[test]
    fn seek_validation() {
        let ok = SeekReq { minutes: 5.0, increment: 3, rated: true, color: "random".into() };
        let f = validate_seek(&ok).unwrap();
        assert!(f.contains(&("time", "5".to_string())));
        assert!(f.contains(&("rated", "true".to_string())));
        assert!(f.contains(&("variant", "standard".to_string())));
        // Bullet and faster are refused (Board API), as are values Lichess's form does not offer
        for (m, i) in [(0.25, 0u32), (1.0, 0), (2.0, 1), (1.0, 2)] {
            assert!(validate_seek(&SeekReq { minutes: m, increment: i, rated: false, color: "white".into() }).is_err(), "{m}+{i}");
        }
        assert!(validate_seek(&SeekReq { minutes: 3.0, increment: 0, rated: false, color: "white".into() }).is_ok());
        assert!(validate_seek(&SeekReq { minutes: 7.5, increment: 0, rated: false, color: "white".into() }).is_err());
        assert!(validate_seek(&SeekReq { minutes: 5.0, increment: 22, rated: false, color: "white".into() }).is_err());
        assert!(validate_seek(&SeekReq { minutes: 5.0, increment: 25, rated: false, color: "white".into() }).is_ok());
        assert!(validate_seek(&SeekReq { minutes: 0.0, increment: 0, rated: false, color: "random".into() }).is_err());
        assert!(validate_seek(&SeekReq { minutes: 500.0, increment: 0, rated: false, color: "random".into() }).is_err());
        assert!(validate_seek(&SeekReq { minutes: f64::NAN, increment: 0, rated: false, color: "random".into() }).is_err());
        assert!(validate_seek(&SeekReq { minutes: 5.0, increment: 0, rated: false, color: "purple".into() }).is_err());
    }
}
