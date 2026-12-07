//! Lichess OAuth2 (authorization code + PKCE). Runs in an in-app window; the
//! redirect is received on a one-shot loopback listener. Tokens live in the
//! OS credential manager and never reach the webview.
use crate::db::{account_touch, e2s, Db};
use crate::net::{client, token};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{distributions::Alphanumeric, Rng};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const CLIENT_ID: &str = "rookwise-desktop"; // public client: PKCE, no secret

fn rand_str(n: usize) -> String {
    rand::thread_rng().sample_iter(&Alphanumeric).take(n).map(char::from).collect()
}

fn query_param(query: &str, key: &str) -> Option<String> {
    query.split('&').filter_map(|kv| kv.split_once('=')).find(|(k, _)| *k == key).and_then(|(_, v)| urlencoding::decode(v).ok().map(|c| c.into_owned()))
}

fn close_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("lichess-auth") {
        let _ = w.close();
    }
}

#[tauri::command]
pub async fn lichess_login(app: AppHandle, db: State<'_, Db>) -> Result<String, String> {
    let verifier = rand_str(64);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = rand_str(24);
    let listener = TcpListener::bind("127.0.0.1:0").await.map_err(e2s)?;
    let port = listener.local_addr().map_err(e2s)?.port();
    let redirect = format!("http://127.0.0.1:{}/callback", port);
    let url = format!(
        "https://lichess.org/oauth?response_type=code&client_id={}&redirect_uri={}&code_challenge_method=S256&code_challenge={}&state={}",
        CLIENT_ID,
        urlencoding::encode(&redirect),
        challenge,
        state
    );
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    let tx = Mutex::new(Some(tx));
    let win = WebviewWindowBuilder::new(&app, "lichess-auth", WebviewUrl::External(url.parse().map_err(e2s)?))
        .title("Connect Lichess")
        .inner_size(520.0, 740.0)
        .build()
        .map_err(e2s)?;
    win.on_window_event(move |ev| {
        if let WindowEvent::Destroyed = ev {
            if let Some(t) = tx.lock().ok().and_then(|mut g| g.take()) {
                let _ = t.send(());
            }
        }
    });

    let accepted = tokio::select! {
        r = tokio::time::timeout(Duration::from_secs(300), listener.accept()) => r,
        _ = rx => { return Err("Sign-in was cancelled".into()); }
    };
    let (mut sock, _) = match accepted {
        Ok(Ok(s)) => s,
        _ => {
            close_window(&app);
            return Err("Sign-in timed out".into());
        }
    };
    let mut buf = vec![0u8; 4096];
    let n = sock.read(&mut buf).await.map_err(e2s)?;
    let req = String::from_utf8_lossy(&buf[..n]).to_string();
    let query = req.lines().next().and_then(|l| l.split_whitespace().nth(1)).and_then(|p| p.split_once('?')).map(|x| x.1).unwrap_or("").to_string();
    let page = "<html><body style='font-family:system-ui;background:#0e1218;color:#e7ecf3;display:grid;place-items:center;height:100vh'><p>ROOKWISE is connected. You can close this window.</p></body></html>";
    let _ = sock.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", page.len(), page).as_bytes()).await;
    close_window(&app);

    if let Some(err) = query_param(&query, "error") {
        return Err(format!("Lichess refused the request: {}", err));
    }
    if query_param(&query, "state").as_deref() != Some(state.as_str()) {
        return Err("Sign-in response did not match (state check failed)".into());
    }
    let code = query_param(&query, "code").ok_or("No authorization code received")?;

    let c = client()?;
    let r = c
        .post("https://lichess.org/api/token")
        .form(&[("grant_type", "authorization_code"), ("code", code.as_str()), ("code_verifier", verifier.as_str()), ("redirect_uri", redirect.as_str()), ("client_id", CLIENT_ID)])
        .send()
        .await
        .map_err(e2s)?;
    if !r.status().is_success() {
        return Err(format!("Token exchange failed (HTTP {})", r.status().as_u16()));
    }
    let tok = r.json::<Value>().await.map_err(e2s)?["access_token"].as_str().ok_or("No access token returned")?.to_string();
    keyring::Entry::new("rookwise", "lichess").map_err(e2s)?.set_password(&tok).map_err(e2s)?;

    let acct: Value = c.get("https://lichess.org/api/account").bearer_auth(&tok).send().await.map_err(e2s)?.json().await.map_err(e2s)?;
    let name = acct["username"].as_str().ok_or("Could not read account name")?.to_string();
    account_touch(&db.conn.lock().map_err(e2s)?, "lichess", &name, None)?;
    Ok(name)
}

#[tauri::command]
pub async fn lichess_logout(db: State<'_, Db>) -> Result<(), String> {
    if let Some(t) = token("lichess") {
        let _ = client()?.delete("https://lichess.org/api/token").bearer_auth(t).send().await; // best-effort revoke
    }
    if let Ok(e) = keyring::Entry::new("rookwise", "lichess") {
        let _ = e.delete_credential();
    }
    db.conn.lock().map_err(e2s)?.execute("DELETE FROM accounts WHERE platform='lichess'", []).map_err(e2s)?;
    Ok(())
}

#[tauri::command]
pub fn lichess_token_present() -> bool {
    token("lichess").is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_query() {
        let q = "code=abc%20d&state=xyz";
        assert_eq!(query_param(q, "code").as_deref(), Some("abc d"));
        assert_eq!(query_param(q, "state").as_deref(), Some("xyz"));
        assert_eq!(query_param(q, "nope"), None);
    }
    #[test]
    fn pkce_challenge_matches_rfc7636_example() {
        let v = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(URL_SAFE_NO_PAD.encode(Sha256::digest(v.as_bytes())), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }
}
