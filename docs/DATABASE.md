# Database
SQLite file `rookwise.db` in the app data folder. Migrations are `src-tauri/migrations/NNNN_*.sql`, applied in order and tracked with `PRAGMA user_version`.

- `games`: id, source (local|lichess|chesscom|pgn), external_id, dedupe_key (UNIQUE), pgn, players, result, played_at, time_class, time_control, opening, eco, ratings, user_color, analysis_json, acc_white, acc_black
- `accounts`: platform (PK), username, last_sync, last_error
- `kv`: key/value JSON (puzzle progress, repertoire, favourite positions)

Backups use `VACUUM INTO` to `backups/rookwise-<unix>.db`. Restore is scheduled via `restore.pending` and applied before the DB opens on next start.
