-- ROOKWISE schema v1
CREATE TABLE games (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  source        TEXT    NOT NULL,              -- local | lichess | chesscom | pgn
  external_id   TEXT,
  dedupe_key    TEXT    NOT NULL UNIQUE,       -- sha256(white|black|date|movetext)
  pgn           TEXT    NOT NULL,
  white         TEXT    NOT NULL DEFAULT '',
  black         TEXT    NOT NULL DEFAULT '',
  result        TEXT    NOT NULL DEFAULT '*',
  played_at     INTEGER NOT NULL DEFAULT 0,    -- unix seconds
  time_class    TEXT    NOT NULL DEFAULT '',
  time_control  TEXT    NOT NULL DEFAULT '',
  opening       TEXT    NOT NULL DEFAULT '',
  eco           TEXT    NOT NULL DEFAULT '',
  white_elo     INTEGER,
  black_elo     INTEGER,
  user_color    TEXT,                          -- white | black | NULL
  analysis_json TEXT,
  acc_white     REAL,                          -- accuracy % from engine review
  acc_black     REAL,
  created_at    INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE INDEX idx_games_played ON games(played_at DESC);
CREATE INDEX idx_games_source ON games(source);

CREATE TABLE accounts (
  platform   TEXT PRIMARY KEY,                 -- lichess | chesscom
  username   TEXT NOT NULL,
  last_sync  INTEGER,
  last_error TEXT
);

CREATE TABLE kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
