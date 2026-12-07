use crate::pgn;
use rusqlite::{params, params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

const MIGRATIONS: &[&str] = &[include_str!("../migrations/0001_init.sql")];

pub struct Db {
    pub conn: Mutex<Connection>,
    pub dir: PathBuf,
}

pub fn e2s<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

pub fn migrate(c: &Connection) -> Result<(), String> {
    let v: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(e2s)?;
    for (i, sql) in MIGRATIONS.iter().enumerate() {
        if (i as i64) >= v {
            c.execute_batch(&format!("BEGIN;\n{}\nPRAGMA user_version = {};\nCOMMIT;", sql, i + 1)).map_err(e2s)?;
        }
    }
    Ok(())
}

fn valid_backup_name(n: &str) -> bool {
    n.starts_with("rookwise-") && n.ends_with(".db") && n[9..n.len() - 3].chars().all(|c| c.is_ascii_digit()) && n.len() > 12
}

impl Db {
    pub fn open(dir: &Path) -> Result<Db, String> {
        std::fs::create_dir_all(dir).map_err(e2s)?;
        let db_path = dir.join("rookwise.db");
        // Apply a restore scheduled by the previous session, before the DB is opened.
        let pending = dir.join("restore.pending");
        if let Ok(name) = std::fs::read_to_string(&pending) {
            let name = name.trim();
            let src = dir.join("backups").join(name);
            if valid_backup_name(name) && src.is_file() {
                for ext in ["-wal", "-shm"] {
                    let _ = std::fs::remove_file(dir.join(format!("rookwise.db{}", ext)));
                }
                std::fs::copy(&src, &db_path).map_err(e2s)?;
            }
            let _ = std::fs::remove_file(&pending);
        }
        let c = Connection::open(&db_path).map_err(e2s)?;
        let _ = c.pragma_update(None, "journal_mode", "WAL");
        migrate(&c)?;
        Ok(Db { conn: Mutex::new(c), dir: dir.to_path_buf() })
    }

    pub fn memory() -> Result<Connection, String> {
        let c = Connection::open_in_memory().map_err(e2s)?;
        migrate(&c)?;
        Ok(c)
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct NewGame {
    pub source: String,
    pub external_id: Option<String>,
    pub pgn: String,
    pub white: String,
    pub black: String,
    pub result: String,
    pub played_at: i64,
    pub time_class: String,
    pub time_control: String,
    pub opening: String,
    pub eco: String,
    pub white_elo: Option<i64>,
    pub black_elo: Option<i64>,
    pub user_color: Option<String>,
}

#[derive(Serialize)]
pub struct GameRow {
    pub id: i64,
    pub source: String,
    pub white: String,
    pub black: String,
    pub result: String,
    pub played_at: i64,
    pub time_class: String,
    pub time_control: String,
    pub opening: String,
    pub eco: String,
    pub white_elo: Option<i64>,
    pub black_elo: Option<i64>,
    pub user_color: Option<String>,
    pub has_analysis: bool,
    pub acc_white: Option<f64>,
    pub acc_black: Option<f64>,
    pub pgn: Option<String>,
    pub analysis_json: Option<String>,
}

#[derive(Deserialize, Default)]
pub struct GameFilter {
    pub q: Option<String>,
    pub source: Option<String>,
    pub time_class: Option<String>,
    pub outcome: Option<String>, // win | loss | draw
    pub with_pgn: Option<bool>,
    pub with_analysis: Option<bool>,
    pub only_analyzed: Option<bool>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

pub fn insert_game(c: &Connection, g: &NewGame) -> Result<bool, String> {
    if g.pgn.len() > pgn::MAX_PGN_BYTES || g.pgn.trim().is_empty() {
        return Err("Invalid PGN".into());
    }
    let date = if g.played_at > 0 { g.played_at.to_string() } else { String::new() };
    let key = pgn::dedupe_key(&g.white, &g.black, &date, &g.pgn);
    let n = c
        .execute(
            "INSERT OR IGNORE INTO games (source, external_id, dedupe_key, pgn, white, black, result, played_at, time_class, time_control, opening, eco, white_elo, black_elo, user_color)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)",
            params![g.source, g.external_id, key, g.pgn, g.white, g.black, g.result, g.played_at, g.time_class, g.time_control, g.opening, g.eco, g.white_elo, g.black_elo, g.user_color],
        )
        .map_err(e2s)?;
    Ok(n == 1)
}

pub fn account_touch(c: &Connection, platform: &str, username: &str, err: Option<&str>) -> Result<(), String> {
    c.execute(
        "INSERT INTO accounts (platform, username, last_sync, last_error) VALUES (?1,?2,strftime('%s','now'),?3)
         ON CONFLICT(platform) DO UPDATE SET username=?2, last_sync=CASE WHEN ?3 IS NULL THEN strftime('%s','now') ELSE last_sync END, last_error=?3",
        params![platform, username, err],
    )
    .map_err(e2s)?;
    Ok(())
}

pub fn account_last_sync(c: &Connection, platform: &str) -> Option<i64> {
    c.query_row("SELECT last_sync FROM accounts WHERE platform=?1", [platform], |r| r.get::<_, Option<i64>>(0)).ok().flatten()
}

#[tauri::command]
pub fn save_game(db: State<'_, Db>, game: NewGame) -> Result<bool, String> {
    let c = db.conn.lock().map_err(e2s)?;
    insert_game(&c, &game)
}

#[derive(Serialize)]
pub struct ImportReport {
    pub games: usize,
    pub added: usize,
    pub duplicates: usize,
}

#[tauri::command]
pub fn import_pgn(db: State<'_, Db>, text: String, user: Option<String>) -> Result<ImportReport, String> {
    let games = pgn::split_games(&text)?;
    let mut c = db.conn.lock().map_err(e2s)?;
    let tx = c.transaction().map_err(e2s)?;
    let mut rep = ImportReport { games: games.len(), added: 0, duplicates: 0 };
    for g in &games {
        let ng = pgn::game_from_pgn(g, "pgn", None, user.as_deref().filter(|u| !u.is_empty()));
        if insert_game(&tx, &ng)? {
            rep.added += 1;
        } else {
            rep.duplicates += 1;
        }
    }
    tx.commit().map_err(e2s)?;
    Ok(rep)
}

#[tauri::command]
pub fn list_games(db: State<'_, Db>, filter: GameFilter) -> Result<Vec<GameRow>, String> {
    let c = db.conn.lock().map_err(e2s)?;
    let mut sql = String::from(
        "SELECT id, source, white, black, result, played_at, time_class, time_control, opening, eco, white_elo, black_elo, user_color, analysis_json IS NOT NULL, acc_white, acc_black, pgn, analysis_json FROM games WHERE 1=1",
    );
    let mut args: Vec<String> = Vec::new();
    if let Some(q) = filter.q.as_ref().filter(|q| !q.trim().is_empty()) {
        sql.push_str(" AND (white LIKE ? OR black LIKE ? OR opening LIKE ? OR eco LIKE ?)");
        let like = format!("%{}%", q.trim());
        for _ in 0..4 {
            args.push(like.clone());
        }
    }
    if let Some(s) = filter.source.as_ref().filter(|s| !s.is_empty()) {
        sql.push_str(" AND source = ?");
        args.push(s.clone());
    }
    if let Some(t) = filter.time_class.as_ref().filter(|s| !s.is_empty()) {
        sql.push_str(" AND time_class = ?");
        args.push(t.clone());
    }
    if filter.only_analyzed.unwrap_or(false) {
        sql.push_str(" AND analysis_json IS NOT NULL");
    }
    match filter.outcome.as_deref() {
        Some("win") => sql.push_str(" AND ((user_color='white' AND result='1-0') OR (user_color='black' AND result='0-1'))"),
        Some("loss") => sql.push_str(" AND ((user_color='white' AND result='0-1') OR (user_color='black' AND result='1-0'))"),
        Some("draw") => sql.push_str(" AND result='1/2-1/2'"),
        _ => {}
    }
    sql.push_str(" ORDER BY played_at DESC, id DESC LIMIT ? OFFSET ?");
    args.push(filter.limit.unwrap_or(200).clamp(1, 50_000).to_string());
    args.push(filter.offset.unwrap_or(0).max(0).to_string());
    let with_pgn = filter.with_pgn.unwrap_or(false);
    let with_analysis = filter.with_analysis.unwrap_or(false);
    let mut st = c.prepare(&sql).map_err(e2s)?;
    let rows = st
        .query_map(params_from_iter(args.iter()), |r| {
            Ok(GameRow {
                id: r.get(0)?,
                source: r.get(1)?,
                white: r.get(2)?,
                black: r.get(3)?,
                result: r.get(4)?,
                played_at: r.get(5)?,
                time_class: r.get(6)?,
                time_control: r.get(7)?,
                opening: r.get(8)?,
                eco: r.get(9)?,
                white_elo: r.get(10)?,
                black_elo: r.get(11)?,
                user_color: r.get(12)?,
                has_analysis: r.get::<_, i64>(13)? != 0,
                acc_white: r.get(14)?,
                acc_black: r.get(15)?,
                pgn: if with_pgn { r.get(16).ok() } else { None },
                analysis_json: if with_analysis { r.get(17).ok() } else { None },
            })
        })
        .map_err(e2s)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(e2s)
}

#[tauri::command]
pub fn delete_game(db: State<'_, Db>, id: i64) -> Result<(), String> {
    db.conn.lock().map_err(e2s)?.execute("DELETE FROM games WHERE id=?1", [id]).map_err(e2s)?;
    Ok(())
}

#[tauri::command]
pub fn save_analysis(db: State<'_, Db>, id: i64, json: String, acc_white: f64, acc_black: f64) -> Result<(), String> {
    if json.len() > 8 * 1024 * 1024 {
        return Err("Analysis too large".into());
    }
    db.conn.lock().map_err(e2s)?.execute("UPDATE games SET analysis_json=?2, acc_white=?3, acc_black=?4 WHERE id=?1", params![id, json, acc_white, acc_black]).map_err(e2s)?;
    Ok(())
}

#[tauri::command]
pub fn kv_get(db: State<'_, Db>, key: String) -> Result<Option<String>, String> {
    let c = db.conn.lock().map_err(e2s)?;
    match c.query_row("SELECT v FROM kv WHERE k=?1", [key], |r| r.get::<_, String>(0)) {
        Ok(v) => Ok(Some(v)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e2s(e)),
    }
}

#[tauri::command]
pub fn kv_set(db: State<'_, Db>, key: String, value: String) -> Result<(), String> {
    if key.len() > 100 || value.len() > 4 * 1024 * 1024 {
        return Err("Value too large".into());
    }
    db.conn
        .lock()
        .map_err(e2s)?
        .execute("INSERT INTO kv (k,v) VALUES (?1,?2) ON CONFLICT(k) DO UPDATE SET v=?2", params![key, value])
        .map_err(e2s)?;
    Ok(())
}

#[derive(Serialize)]
pub struct AccountRow {
    pub platform: String,
    pub username: String,
    pub last_sync: Option<i64>,
    pub last_error: Option<String>,
}

#[tauri::command]
pub fn accounts_list(db: State<'_, Db>) -> Result<Vec<AccountRow>, String> {
    let c = db.conn.lock().map_err(e2s)?;
    let mut st = c.prepare("SELECT platform, username, last_sync, last_error FROM accounts").map_err(e2s)?;
    let rows = st
        .query_map([], |r| Ok(AccountRow { platform: r.get(0)?, username: r.get(1)?, last_sync: r.get(2)?, last_error: r.get(3)? }))
        .map_err(e2s)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(e2s)
}

#[tauri::command]
pub fn account_link(db: State<'_, Db>, platform: String, username: String) -> Result<(), String> {
    if platform != "chesscom" && platform != "lichess" {
        return Err("Unknown platform".into());
    }
    crate::net::valid_user(&username)?;
    db.conn
        .lock()
        .map_err(e2s)?
        .execute(
            "INSERT INTO accounts (platform, username) VALUES (?1,?2) ON CONFLICT(platform) DO UPDATE SET username=?2, last_error=NULL",
            params![platform, username],
        )
        .map_err(e2s)?;
    Ok(())
}

#[tauri::command]
pub fn account_unlink(db: State<'_, Db>, platform: String) -> Result<(), String> {
    db.conn.lock().map_err(e2s)?.execute("DELETE FROM accounts WHERE platform=?1", [platform]).map_err(e2s)?;
    Ok(())
}

#[tauri::command]
pub fn backup_create(db: State<'_, Db>) -> Result<String, String> {
    let dir = db.dir.join("backups");
    std::fs::create_dir_all(&dir).map_err(e2s)?;
    let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(e2s)?.as_secs();
    let name = format!("rookwise-{}.db", ts);
    let path = dir.join(&name);
    db.conn.lock().map_err(e2s)?.execute("VACUUM INTO ?1", [path.to_string_lossy().to_string()]).map_err(e2s)?;
    Ok(name)
}

#[tauri::command]
pub fn backup_list(db: State<'_, Db>) -> Result<Vec<String>, String> {
    let dir = db.dir.join("backups");
    let mut v: Vec<String> = std::fs::read_dir(&dir)
        .map(|rd| rd.filter_map(|e| e.ok()).filter_map(|e| e.file_name().into_string().ok()).filter(|n| valid_backup_name(n)).collect())
        .unwrap_or_default();
    v.sort();
    v.reverse();
    Ok(v)
}

#[tauri::command]
pub fn backup_restore(db: State<'_, Db>, name: String) -> Result<(), String> {
    if !valid_backup_name(&name) || !db.dir.join("backups").join(&name).is_file() {
        return Err("Unknown backup".into());
    }
    std::fs::write(db.dir.join("restore.pending"), name).map_err(e2s)?;
    Ok(())
}

#[tauri::command]
pub fn data_dir(app: AppHandle) -> Result<String, String> {
    Ok(app.path().app_data_dir().map_err(e2s)?.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(id: &str) -> NewGame {
        pgn::game_from_pgn(&format!("[White \"a\"]\n[Black \"b\"]\n[Result \"1-0\"]\n[UTCDate \"2024.01.02\"]\n\n1. e4 e5 {{{}}} 1-0", id), "pgn", None, Some("a"))
    }

    #[test]
    fn migrations_apply_and_are_idempotent() {
        let c = Db::memory().unwrap();
        migrate(&c).unwrap();
        let v: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v as usize, MIGRATIONS.len());
    }

    #[test]
    fn duplicates_are_detected() {
        let c = Db::memory().unwrap();
        assert!(insert_game(&c, &sample("x")).unwrap());
        assert!(!insert_game(&c, &sample("y")).unwrap()); // comments do not change the dedupe key
    }

    #[test]
    fn backup_names_are_validated() {
        assert!(valid_backup_name("rookwise-1700000000.db"));
        assert!(!valid_backup_name("../rookwise-1.db"));
        assert!(!valid_backup_name("rookwise-.db"));
        assert!(!valid_backup_name("evil.db"));
    }
}
