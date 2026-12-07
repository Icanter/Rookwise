# Architecture

```
React UI (webview)  --invoke/events-->  Rust core
 pages, features, stores                 engine.rs  Stockfish UCI sidecar (one process, started on demand)
 chess.js rules                          db.rs      SQLite (rusqlite, WAL), migrations via PRAGMA user_version
 review/coach/memory logic               net.rs     Chess.com + Lichess + optional AI HTTP (reqwest, rustls)
                                         auth.rs    Lichess OAuth2 PKCE, loopback redirect, OS keyring
                                         pgn.rs     size-limited PGN header parsing, game splitting, dedupe keys
```

- The webview has `core:default` permissions only and a strict CSP (`connect-src` excludes the internet). All network access is in Rust.
- Tokens and the optional AI key live in the Windows Credential Manager (`keyring`). Nothing secret is in the DB or source.
- Engine input is validated (FEN charset, allow-listed UCI options) to prevent UCI command injection.
- PGN input is capped (50 MB, 50,000 games); move legality is checked by chess.js when a game is opened.
- Game review runs in the UI against the engine (depth 14, MultiPV 2) and stores a JSON review plus accuracy columns in SQLite.

## Move classification (win-probability points lost, mover's view)
Win% = 50 + 50 * (2 / (1 + e^(-0.00368208 * cp)) - 1) (Lichess curve).
Best: engine's first move or <= 0.5. Excellent <= 2. Good <= 5. Inaccuracy <= 10. Mistake <= 20. Blunder > 20.
Great: best move and the 2nd-best line is >= 15 win% worse, position not decided. Brilliant: within 2% of best, gives up >= 2 pawns of
material over the next ply, still >= 45% to win and not already >= 97%. Accuracy per move = 103.1668 * e^(-0.04354 * loss) - 3.1669.
Brilliant/Great are approximations (one-ply material test).
