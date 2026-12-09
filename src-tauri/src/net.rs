//! Official public APIs only: Chess.com Published-Data API and Lichess API.
//! All HTTP happens here (never in the webview), sequentially and rate-limit aware.
use crate::db::{account_last_sync, account_touch, e2s, insert_game, Db};
use crate::pgn;
use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;
use tauri::State;

const UA: &str = "ROOKWISE/0.1 (desktop chess app)";

pub fn valid_user(u: &str) -> Result<(), String> {
    if (2..=30).contains(&u.len()) && u.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        Ok(())
    } else {
        Err("Usernames are 2-30 letters, digits, _ or -".into())
    }
}

pub fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().user_agent(UA).timeout(Duration::from_secs(45)).build().map_err(e2s)
}

/// For long-lived NDJSON streams (live play): no total timeout, because the response stays open.
pub fn stream_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().user_agent(UA).connect_timeout(Duration::from_secs(15)).build().map_err(e2s)
}

fn http_err(status: u16) -> String {
    match status {
        404 => "Account not found".into(),
        429 => "Rate limited by the server. Wait a minute, then sync again.".into(),
        s => format!("Server returned HTTP {}", s),
    }
}

#[derive(Serialize, Default)]
pub struct SyncReport {
    pub platform: String,
    pub fetched: usize,
    pub added: usize,
    pub duplicates: usize,
    pub rate_limited: bool,
    pub error: Option<String>,
}

pub fn token(name: &str) -> Option<String> {
    keyring::Entry::new("rookwise", name).ok()?.get_password().ok()
}

// ---------------------------------------------------------------- Chess.com
#[tauri::command]
pub async fn chesscom_profile(username: String) -> Result<Value, String> {
    valid_user(&username)?;
    let u = username.to_lowercase();
    let c = client()?;
    let mut out = json!({});
    for (key, path) in [("profile", ""), ("stats", "/stats")] {
        let r = c.get(format!("https://api.chess.com/pub/player/{}{}", u, path)).send().await.map_err(e2s)?;
        if !r.status().is_success() {
            return Err(http_err(r.status().as_u16()));
        }
        out[key] = r.json::<Value>().await.map_err(e2s)?;
    }
    Ok(out)
}

#[tauri::command]
pub async fn chesscom_sync(db: State<'_, Db>, username: String, months: u32) -> Result<SyncReport, String> {
    valid_user(&username)?;
    let user = username.to_lowercase();
    let c = client()?;
    let mut rep = SyncReport { platform: "chesscom".into(), ..Default::default() };
    let r = c.get(format!("https://api.chess.com/pub/player/{}/games/archives", user)).send().await.map_err(e2s)?;
    if !r.status().is_success() {
        return Err(http_err(r.status().as_u16()));
    }
    let v: Value = r.json().await.map_err(e2s)?;
    let all: Vec<String> = v["archives"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let take = (months.clamp(1, 120)) as usize;
    let recent: Vec<String> = all.iter().rev().take(take).cloned().collect(); // newest first
    let mut games = Vec::new();
    for url in recent {
        if !url.starts_with("https://api.chess.com/pub/player/") {
            continue;
        }
        tokio::time::sleep(Duration::from_millis(400)).await; // be polite: one request at a time
        let r = c.get(&url).send().await.map_err(e2s)?;
        let st = r.status().as_u16();
        if st == 429 {
            rep.rate_limited = true;
            rep.error = Some(http_err(429));
            break;
        }
        if !(200..300).contains(&st) {
            rep.error = Some(http_err(st));
            break;
        }
        let m: Value = r.json().await.map_err(e2s)?;
        if let Some(arr) = m["games"].as_array() {
            for g in arr {
                if g["rules"].as_str() != Some("chess") {
                    continue;
                }
                let Some(p) = g["pgn"].as_str() else { continue };
                let mut ng = pgn::game_from_pgn(p, "chesscom", g["uuid"].as_str().map(String::from), Some(&user));
                if let Some(tc) = g["time_class"].as_str() {
                    ng.time_class = tc.into();
                }
                if let Some(t) = g["end_time"].as_i64() {
                    ng.played_at = t;
                }
                games.push(ng);
            }
        }
    }
    rep.fetched = games.len();
    {
        let conn = db.conn.lock().map_err(e2s)?;
        for g in &games {
            if insert_game(&conn, g)? {
                rep.added += 1;
            } else {
                rep.duplicates += 1;
            }
        }
        account_touch(&conn, "chesscom", &user, rep.error.as_deref())?;
    }
    Ok(rep)
}

// ------------------------------------------------------------------ Lichess
#[tauri::command]
pub async fn lichess_profile(username: String) -> Result<Value, String> {
    valid_user(&username)?;
    let r = client()?.get(format!("https://lichess.org/api/user/{}", username)).send().await.map_err(e2s)?;
    if !r.status().is_success() {
        return Err(http_err(r.status().as_u16()));
    }
    r.json::<Value>().await.map_err(e2s)
}

#[tauri::command]
pub async fn lichess_sync(db: State<'_, Db>, username: String, max: u32) -> Result<SyncReport, String> {
    valid_user(&username)?;
    let c = client()?;
    let since_ms = {
        let conn = db.conn.lock().map_err(e2s)?;
        account_last_sync(&conn, "lichess").map(|s| ((s - 86_400).max(0)) * 1000)
    };
    let mut url = format!(
        "https://lichess.org/api/games/user/{}?max={}&moves=true&pgnInJson=true&opening=true&sort=dateDesc",
        username,
        max.clamp(1, 3000)
    );
    if let Some(s) = since_ms.filter(|s| *s > 0) {
        url.push_str(&format!("&since={}", s));
    }
    let mut req = c.get(&url).header("Accept", "application/x-ndjson");
    if let Some(t) = token("lichess") {
        req = req.bearer_auth(t);
    }
    let r = req.send().await.map_err(e2s)?;
    let mut rep = SyncReport { platform: "lichess".into(), ..Default::default() };
    if r.status().as_u16() == 429 {
        rep.rate_limited = true;
        rep.error = Some(http_err(429));
        return Ok(rep);
    }
    if !r.status().is_success() {
        return Err(http_err(r.status().as_u16()));
    }
    let body = r.text().await.map_err(e2s)?;
    let mut games = Vec::new();
    for line in body.lines().filter(|l| !l.trim().is_empty()) {
        let Ok(g) = serde_json::from_str::<Value>(line) else { continue };
        if g["variant"].as_str() != Some("standard") || matches!(g["status"].as_str(), Some("created") | Some("started")) {
            continue;
        }
        let Some(p) = g["pgn"].as_str() else { continue };
        let mut ng = pgn::game_from_pgn(p, "lichess", g["id"].as_str().map(String::from), Some(&username));
        if let Some(s) = g["speed"].as_str() {
            ng.time_class = s.into();
        }
        if let Some(t) = g["createdAt"].as_i64() {
            ng.played_at = t / 1000;
        }
        if let Some(o) = g["opening"]["name"].as_str() {
            ng.opening = o.into();
        }
        games.push(ng);
    }
    rep.fetched = games.len();
    {
        let conn = db.conn.lock().map_err(e2s)?;
        for g in &games {
            if insert_game(&conn, g)? {
                rep.added += 1;
            } else {
                rep.duplicates += 1;
            }
        }
        account_touch(&conn, "lichess", &username, None)?;
    }
    Ok(rep)
}

// ------------------------------------------------- Optional AI explanations
#[tauri::command]
pub fn coach_key_set(key: String) -> Result<(), String> {
    if key.len() < 20 || key.len() > 300 || key.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("That does not look like an API key".into());
    }
    keyring::Entry::new("rookwise", "anthropic-key").map_err(e2s)?.set_password(&key).map_err(e2s)
}

#[tauri::command]
pub fn coach_key_clear() -> Result<(), String> {
    if let Ok(e) = keyring::Entry::new("rookwise", "anthropic-key") {
        let _ = e.delete_credential();
    }
    Ok(())
}

#[tauri::command]
pub fn coach_key_status() -> bool {
    token("anthropic-key").is_some()
}

/// Sent only when the user presses "Ask AI". Contains only the text the UI passes in.
#[tauri::command]
pub async fn coach_ask(system: String, prompt: String) -> Result<String, String> {
    if prompt.len() > 12_000 || system.len() > 4_000 {
        return Err("Prompt too long".into());
    }
    let key = token("anthropic-key").ok_or("No AI key saved. Add one in Settings.")?;
    let body = json!({
        "model": "claude-sonnet-4-6",
        "max_tokens": 800,
        "system": system,
        "messages": [{ "role": "user", "content": prompt }]
    });
    let r = client()?
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .await
        .map_err(e2s)?;
    let st = r.status();
    let v: Value = r.json().await.map_err(e2s)?;
    if !st.is_success() {
        return Err(v["error"]["message"].as_str().unwrap_or("AI request failed").to_string());
    }
    Ok(v["content"][0]["text"].as_str().unwrap_or("").to_string())
}

/// Free, keyless AI used ONLY for the "Why was this move rated that way?" explanation in Analysis.
/// Sent only when the user presses that button; contains just the move/position text the UI builds.
/// Uses Pollinations' anonymous OpenAI-compatible endpoint. It has no sign-in, so it can be rate limited or
/// change without notice; the UI then falls back to the built-in offline explanation.
#[tauri::command]
pub async fn coach_free(system: String, prompt: String) -> Result<String, String> {
    if prompt.len() > 6_000 || system.len() > 4_000 {
        return Err("Prompt too long".into());
    }
    let body = json!({
        "model": "openai",
        "max_tokens": 500,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": prompt }
        ]
    });
    let r = client()?
        .post("https://text.pollinations.ai/openai")
        .json(&body)
        .timeout(std::time::Duration::from_secs(45))
        .send()
        .await
        .map_err(|_| "The free AI service could not be reached".to_string())?;
    let st = r.status();
    if st.as_u16() == 429 {
        return Err("The free AI service is busy. Try again in a minute".into());
    }
    let v: Value = r.json().await.map_err(|_| "The free AI service sent an unreadable answer".to_string())?;
    if !st.is_success() {
        return Err("The free AI service is unavailable right now".into());
    }
    let text = v["choices"][0]["message"]["content"].as_str().unwrap_or("").trim().to_string();
    if text.is_empty() {
        return Err("The free AI service returned an empty answer".into());
    }
    Ok(text.chars().take(2_500).collect())
}
