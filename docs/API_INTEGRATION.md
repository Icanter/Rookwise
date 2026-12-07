# Platform integration

## Chess.com (official Published-Data API, read-only)
- `GET /pub/player/{u}`, `/stats`, `/games/archives`, and each monthly archive. Requests are sequential with a 400 ms gap and a descriptive User-Agent.
- HTTP 429 stops the sync and reports "rate limited"; games fetched so far are kept.
- **Account linking is only a username.** Chess.com provides no OAuth or live-game access for third-party apps, so live play is not offered.

## Lichess
- OAuth2 authorization-code + PKCE (S256). Public client id `rookwise-desktop`, no secret. Redirect to `http://127.0.0.1:<random>/callback`, received by a one-shot listener; `state` is verified.
- Token stored in Windows Credential Manager. Revoked on sign-out (`DELETE /api/token`).
- `GET /api/games/user/{u}` (NDJSON, `pgnInJson`, `since` for incremental sync), `GET /api/user/{u}`, `GET /api/account`.
- Board API live play: planned.

## Both
Dedupe key = SHA-256(white | black | played_at | movetext without comments). Re-syncing never creates duplicates.
