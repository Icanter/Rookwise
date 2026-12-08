# Platform integration

## Chess.com (official Published-Data API, read-only)
- `GET /pub/player/{u}`, `/stats`, `/games/archives`, and each monthly archive. Requests are sequential with a 400 ms gap and a descriptive User-Agent.
- HTTP 429 stops the sync and reports "rate limited"; games fetched so far are kept.
- **Account linking is only a username.** Chess.com provides no OAuth or live-game access for third-party apps, so live play is not offered. Unofficial endpoints are not used: they break the site's terms.
- **Chess.com in Chrome (`src-tauri/src/chrome.rs`, Windows)**: finds chrome.exe, launches `chrome --app=https://www.chess.com/play/online` with a dedicated `--user-data-dir` (app data folder, `chesscom-chrome-profile`), so the user's normal profile and tabs are untouched and the login persists in that profile only. *Board focus* clips the native window with `SetWindowRgn` to a user-adjustable square; the page is never read, scripted or modified and no input is sent, so dragging pieces works at their real position. The window can be resized/moved and kept on top; closing it triggers the usual public-API import. Chess.com's original matchmaking, clocks and moves are untouched.
- **Built-in fallback window (`src-tauri/src/web.rs`)**: the Online tab opens `https://www.chess.com/play/online` in a plain browser window. No script is injected, nothing is read from the page, and the window is not in `capabilities/default.json`, so the site has no access to app commands (a Rust test enforces this). On close, the app emits `chesscom-closed` and the UI runs the normal public-API import for the last month.

## Lichess
- OAuth2 authorization-code + PKCE (S256). Public client id `rookwise-desktop`, no secret. Redirect to `http://127.0.0.1:<random>/callback`, received by a one-shot listener; `state` is verified.
- Token stored in Windows Credential Manager. Revoked on sign-out (`DELETE /api/token`).
- `GET /api/games/user/{u}` (NDJSON, `pgnInJson`, `since` for incremental sync), `GET /api/user/{u}`, `GET /api/account`.
- OAuth scope `board:play`. Tokens issued before the Online tab existed lack it; the app reports "sign out and in again".
- **Live play (Board API, `src-tauri/src/online.rs`)**, standard real-time games only:
  - `GET /api/stream/event` (account events; opened before seeking so no `gameStart` is missed)
  - `POST /api/board/seek` (form: `rated`, `time`, `increment`, `variant=standard`, `color`). The response stays open while the seek is live; dropping it cancels the seek.
  - `GET /api/board/game/stream/{id}` (`gameFull`, then `gameState`, `opponentGone`)
  - `POST /api/board/game/{id}/move/{uci}`, `/resign`, `/abort`, `/draw/yes|no`
  - Streams have no total timeout, a 90 s idle timeout (Lichess sends keep-alives), reconnect with backoff, and a 60 s wait on HTTP 429.
  - **Fair play:** Lichess forbids engine assistance in Board API games. The live-game screen has no engine, hints, evaluation, explorer or coach, and analysis opens after the game ends.
  - A finished game is imported through the normal sync, so it matches synced games exactly and is never stored twice.

## Both
Dedupe key = SHA-256(white | black | played_at | movetext without comments). Re-syncing never creates duplicates.
