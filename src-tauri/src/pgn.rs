//! Safe, size-limited PGN header parsing and game splitting.
//! Move legality is validated in the UI (chess.js) when a game is opened.
use crate::db::NewGame;
use sha2::{Digest, Sha256};
use std::collections::HashMap;

pub const MAX_PGN_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_GAMES: usize = 50_000;

pub fn headers(pgn: &str) -> HashMap<String, String> {
    let mut m = HashMap::new();
    for line in pgn.lines() {
        let l = line.trim();
        if l.is_empty() {
            continue;
        }
        if !l.starts_with('[') {
            break;
        }
        if let Some(rest) = l.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
            if let Some((k, v)) = rest.split_once(' ') {
                let v: String = v.trim().trim_matches('"').chars().filter(|c| !c.is_control()).take(200).collect();
                m.insert(k.to_string(), v);
            }
        }
    }
    m
}

pub fn movetext(pgn: &str) -> String {
    let body: Vec<&str> = pgn.lines().filter(|l| !l.trim_start().starts_with('[')).collect();
    let mut out = String::new();
    let mut depth = 0;
    for ch in body.join(" ").chars() {
        match ch {
            '{' => depth += 1,
            '}' if depth > 0 => depth -= 1,
            c if depth == 0 => out.push(c),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn split_games(text: &str) -> Result<Vec<String>, String> {
    if text.len() > MAX_PGN_BYTES {
        return Err("PGN file is larger than 50 MB".into());
    }
    let mut games = Vec::new();
    let mut cur = String::new();
    let mut in_moves = false;
    for line in text.lines() {
        let t = line.trim_start();
        if t.starts_with('[') {
            if in_moves {
                games.push(std::mem::take(&mut cur));
                in_moves = false;
            }
        } else if !t.is_empty() {
            in_moves = true;
        }
        cur.push_str(line);
        cur.push('\n');
    }
    if cur.trim().len() > 0 && (in_moves || cur.contains('[')) {
        games.push(cur);
    }
    if games.len() > MAX_GAMES {
        return Err(format!("More than {} games in one file", MAX_GAMES));
    }
    Ok(games)
}

pub fn dedupe_key(white: &str, black: &str, date: &str, pgn: &str) -> String {
    let mut h = Sha256::new();
    h.update(format!("{}|{}|{}|{}", white, black, date, movetext(pgn)).as_bytes());
    h.finalize().iter().map(|b| format!("{:02x}", b)).collect()
}

/// Days from civil date (Howard Hinnant's algorithm) -> unix seconds.
pub fn ymd_to_epoch(y: i64, m: i64, d: i64, hh: i64, mm: i64, ss: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = (if y >= 0 { y } else { y - 399 }) / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    days * 86400 + hh * 3600 + mm * 60 + ss
}

fn parse_date(h: &HashMap<String, String>) -> i64 {
    let date = h.get("UTCDate").or_else(|| h.get("Date")).map(String::as_str).unwrap_or("");
    let time = h.get("UTCTime").or_else(|| h.get("EndTime")).map(String::as_str).unwrap_or("00:00:00");
    let dp: Vec<i64> = date.split('.').filter_map(|x| x.parse().ok()).collect();
    if dp.len() != 3 || dp[1] < 1 || dp[1] > 12 || dp[2] < 1 || dp[2] > 31 {
        return 0;
    }
    let tp: Vec<i64> = time.split(':').filter_map(|x| x.trim().parse().ok()).collect();
    let (hh, mm, ss) = (tp.first().copied().unwrap_or(0), tp.get(1).copied().unwrap_or(0), tp.get(2).copied().unwrap_or(0));
    ymd_to_epoch(dp[0], dp[1], dp[2], hh, mm, ss)
}

pub fn time_class_from_control(tc: &str) -> String {
    if tc.contains('/') {
        return "daily".into();
    }
    let mut it = tc.split('+');
    let base: i64 = it.next().and_then(|x| x.parse().ok()).unwrap_or(-1);
    let inc: i64 = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
    if base < 0 {
        return String::new();
    }
    let est = base + 40 * inc;
    match est {
        0..=179 => "bullet",
        180..=479 => "blitz",
        480..=1499 => "rapid",
        _ => "classical",
    }
    .into()
}

fn opening_from_url(url: &str) -> String {
    let slug = url.rsplit('/').next().unwrap_or("");
    let words: Vec<&str> = slug.split('-').take_while(|w| !w.chars().next().map_or(false, |c| c.is_ascii_digit())).collect();
    words.join(" ")
}

pub fn game_from_pgn(pgn: &str, source: &str, external_id: Option<String>, user: Option<&str>) -> NewGame {
    let h = headers(pgn);
    let g = |k: &str| h.get(k).cloned().unwrap_or_default();
    let white = g("White");
    let black = g("Black");
    let tc = g("TimeControl");
    let user_color = user.and_then(|u| {
        if white.eq_ignore_ascii_case(u) {
            Some("white".to_string())
        } else if black.eq_ignore_ascii_case(u) {
            Some("black".to_string())
        } else {
            None
        }
    });
    let opening = if !g("Opening").is_empty() { g("Opening") } else { opening_from_url(&g("ECOUrl")) };
    NewGame {
        source: source.into(),
        external_id,
        pgn: pgn.trim().to_string(),
        result: if g("Result").is_empty() { "*".into() } else { g("Result") },
        played_at: parse_date(&h),
        time_class: time_class_from_control(&tc),
        time_control: tc,
        opening,
        eco: g("ECO"),
        white_elo: g("WhiteElo").parse().ok(),
        black_elo: g("BlackElo").parse().ok(),
        white,
        black,
        user_color,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const TWO: &str = "[Event \"A\"]\n[White \"alice\"]\n[Black \"bob\"]\n[Result \"1-0\"]\n[Date \"2024.03.05\"]\n[TimeControl \"300+3\"]\n\n1. e4 e5 {c} 2. Nf3 1-0\n\n[Event \"B\"]\n[White \"bob\"]\n[Black \"alice\"]\n[Result \"1/2-1/2\"]\n\n1. d4 d5 1/2-1/2\n";

    #[test]
    fn splits_two_games() {
        assert_eq!(split_games(TWO).unwrap().len(), 2);
    }
    #[test]
    fn parses_headers_and_user_color() {
        let g = game_from_pgn(&split_games(TWO).unwrap()[0], "pgn", None, Some("ALICE"));
        assert_eq!(g.white, "alice");
        assert_eq!(g.user_color.as_deref(), Some("white"));
        assert_eq!(g.time_class, "blitz");
        assert_eq!(g.result, "1-0");
    }
    #[test]
    fn epoch_is_correct() {
        assert_eq!(ymd_to_epoch(1970, 1, 1, 0, 0, 0), 0);
        assert_eq!(ymd_to_epoch(2024, 3, 5, 0, 0, 0), 1709596800);
    }
    #[test]
    fn dedupe_ignores_comments() {
        let a = dedupe_key("a", "b", "2024.01.01", "[X \"1\"]\n\n1. e4 {hi} e5");
        let b = dedupe_key("a", "b", "2024.01.01", "[X \"1\"]\n\n1. e4 e5");
        assert_eq!(a, b);
    }
    #[test]
    fn size_limit() {
        assert!(split_games(&"x".repeat(MAX_PGN_BYTES + 1)).is_err());
    }
}
