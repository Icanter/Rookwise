//! Stockfish UCI process manager. One engine process, started on demand,
//! killed on app exit. The UI never talks to the engine directly.
use serde::Serialize;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use tauri::{AppHandle, Emitter, Manager, State};

struct Inner {
    child: Child,
    stdin: ChildStdin,
    searching: bool,
    pending: Option<(u64, Vec<String>)>,
    cur: u64,
    next: u64,
}

#[derive(Default)]
pub struct EngineState(Mutex<Option<Arc<Mutex<Inner>>>>);

impl EngineState {
    pub fn shutdown(&self) {
        if let Ok(mut g) = self.0.lock() {
            if let Some(arc) = g.take() {
                if let Ok(mut i) = arc.lock() {
                    let _ = writeln!(i.stdin, "quit");
                    let _ = i.child.kill();
                    let _ = i.child.wait();
                }
            }
        }
    }
}

#[derive(Serialize, Clone)]
struct InfoEv {
    id: u64,
    multipv: u32,
    depth: u32,
    cp: Option<i32>,
    mate: Option<i32>,
    nodes: u64,
    nps: u64,
    pv: Vec<String>,
}

#[derive(Serialize, Clone)]
struct BestEv {
    id: u64,
    best: Option<String>,
}

const ALLOWED_OPTIONS: &[&str] = &["Skill Level", "UCI_LimitStrength", "UCI_Elo", "MultiPV", "Threads", "Hash"];

fn clean(s: &str, max: usize) -> Result<&str, String> {
    if s.len() > max || s.chars().any(|c| c.is_control()) {
        return Err("Invalid engine input".into());
    }
    Ok(s)
}

fn valid_fen(fen: &str) -> Result<&str, String> {
    clean(fen, 120)?;
    if fen.split_whitespace().count() < 4 || !fen.chars().all(|c| c.is_ascii_alphanumeric() || " /-".contains(c)) {
        return Err("Invalid FEN".into());
    }
    Ok(fen)
}

fn parse_info(id: u64, line: &str) -> Option<InfoEv> {
    let t: Vec<&str> = line.split_whitespace().collect();
    if !t.contains(&"pv") || !t.contains(&"score") {
        return None;
    }
    let mut ev = InfoEv { id, multipv: 1, depth: 0, cp: None, mate: None, nodes: 0, nps: 0, pv: vec![] };
    let mut i = 1;
    while i < t.len() {
        match t[i] {
            "depth" => ev.depth = t.get(i + 1)?.parse().ok()?,
            "multipv" => ev.multipv = t.get(i + 1)?.parse().ok()?,
            "nodes" => ev.nodes = t.get(i + 1)?.parse().unwrap_or(0),
            "nps" => ev.nps = t.get(i + 1)?.parse().unwrap_or(0),
            "score" => {
                match *t.get(i + 1)? {
                    "cp" => ev.cp = t.get(i + 2)?.parse().ok(),
                    "mate" => ev.mate = t.get(i + 2)?.parse().ok(),
                    _ => {}
                }
                i += 2;
            }
            "pv" => {
                ev.pv = t[i + 1..].iter().map(|s| s.to_string()).collect();
                break;
            }
            _ => {}
        }
        i += 1;
    }
    Some(ev)
}

fn bundled_path() -> std::path::PathBuf {
    let exe = std::env::current_exe().unwrap_or_default();
    let dir = exe.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    if cfg!(windows) {
        dir.join("stockfish.exe")
    } else {
        dir.join("stockfish")
    }
}

#[tauri::command]
pub fn engine_start(app: AppHandle, state: State<'_, EngineState>, path: Option<String>) -> Result<(), String> {
    let mut slot = state.0.lock().map_err(|e| e.to_string())?;
    if slot.is_some() {
        return Ok(());
    }
    let exe = match path.filter(|p| !p.trim().is_empty()) {
        Some(p) => {
            let pb = std::path::PathBuf::from(clean(&p, 500)?);
            if !pb.is_file() {
                return Err(format!("Engine file not found: {}", p));
            }
            pb
        }
        None => {
            let b = bundled_path();
            if b.is_file() {
                b
            } else {
                std::path::PathBuf::from("stockfish")
            }
        }
    };
    let mut cmd = Command::new(&exe);
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|e| format!("Could not start Stockfish ({}): {}", exe.display(), e))?;
    let mut stdin = child.stdin.take().ok_or("no stdin")?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let threads = thread::available_parallelism().map(|n| (n.get() / 2).clamp(1, 4)).unwrap_or(1);
    let _ = writeln!(stdin, "uci\nsetoption name Threads value {}\nsetoption name Hash value 64\nisready", threads);
    let inner = Arc::new(Mutex::new(Inner { child, stdin, searching: false, pending: None, cur: 0, next: 0 }));
    let reader_inner = inner.clone();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if line.starts_with("info ") {
                let id = reader_inner.lock().map(|i| i.cur).unwrap_or(0);
                if let Some(ev) = parse_info(id, &line) {
                    let _ = app.emit("engine-info", ev);
                }
            } else if line.starts_with("bestmove") {
                let mut i = match reader_inner.lock() {
                    Ok(i) => i,
                    Err(_) => break,
                };
                let best = line.split_whitespace().nth(1).filter(|m| *m != "(none)").map(String::from);
                let id = i.cur;
                i.searching = false;
                let _ = app.emit("engine-best", BestEv { id, best });
                if let Some((pid, cmds)) = i.pending.take() {
                    i.cur = pid;
                    i.searching = true;
                    let _ = writeln!(i.stdin, "{}", cmds.join("\n"));
                }
            } else if line == "readyok" {
                let _ = app.emit("engine-ready", ());
            }
        }
        // Stockfish has exited (crash, killed, or quit). Free the slot so the next engine_start
        // launches a fresh process instead of returning Ok with a dead one. A deliberate quit has
        // already emptied the slot, so the pointer check leaves a newer engine untouched.
        if let Some(st) = app.try_state::<EngineState>() {
            if let Ok(mut g) = st.0.lock() {
                if g.as_ref().map_or(false, |a| Arc::ptr_eq(a, &reader_inner)) {
                    *g = None;
                }
            }
        }
        let _ = app.emit("engine-exit", ());
    });
    *slot = Some(inner);
    Ok(())
}

#[tauri::command]
pub fn engine_go(
    state: State<'_, EngineState>,
    fen: String,
    multipv: Option<u32>,
    depth: Option<u32>,
    movetime_ms: Option<u32>,
    options: Option<Vec<(String, String)>>,
) -> Result<u64, String> {
    valid_fen(&fen)?;
    let arc = state.0.lock().map_err(|e| e.to_string())?.clone().ok_or("Engine is not running")?;
    let mut cmds: Vec<String> = Vec::new();
    for (k, v) in options.unwrap_or_default() {
        if !ALLOWED_OPTIONS.contains(&k.as_str()) || clean(&v, 20).is_err() {
            return Err(format!("Option not allowed: {}", k));
        }
        cmds.push(format!("setoption name {} value {}", k, v));
    }
    cmds.push(format!("setoption name MultiPV value {}", multipv.unwrap_or(1).clamp(1, 8)));
    cmds.push(format!("position fen {}", fen));
    cmds.push(match (depth, movetime_ms) {
        (_, Some(ms)) => format!("go movetime {}", ms.clamp(10, 600_000)),
        (Some(d), None) => format!("go depth {}", d.clamp(1, 40)),
        (None, None) => "go depth 16".to_string(),
    });
    let mut i = arc.lock().map_err(|e| e.to_string())?;
    i.next += 1;
    let id = i.next;
    if i.searching {
        i.pending = Some((id, cmds));
        writeln!(i.stdin, "stop").map_err(|e| e.to_string())?;
    } else {
        i.cur = id;
        i.searching = true;
        writeln!(i.stdin, "{}", cmds.join("\n")).map_err(|e| e.to_string())?;
    }
    Ok(id)
}

#[tauri::command]
pub fn engine_stop(state: State<'_, EngineState>) -> Result<(), String> {
    if let Some(arc) = state.0.lock().map_err(|e| e.to_string())?.clone() {
        let mut i = arc.lock().map_err(|e| e.to_string())?;
        i.pending = None;
        if i.searching {
            writeln!(i.stdin, "stop").map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn engine_quit(state: State<'_, EngineState>) -> Result<(), String> {
    state.shutdown();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_info_line() {
        let l = "info depth 18 seldepth 24 multipv 2 score cp -34 nodes 123456 nps 900000 hashfull 10 pv e7e5 g1f3 b8c6";
        let e = parse_info(7, l).unwrap();
        assert_eq!((e.id, e.depth, e.multipv, e.cp, e.mate), (7, 18, 2, Some(-34), None));
        assert_eq!(e.pv, vec!["e7e5", "g1f3", "b8c6"]);
    }
    #[test]
    fn parses_mate() {
        let e = parse_info(1, "info depth 5 multipv 1 score mate 3 nodes 10 nps 5 pv d1h5").unwrap();
        assert_eq!(e.mate, Some(3));
    }
    #[test]
    fn rejects_injection() {
        assert!(valid_fen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1").is_ok());
        assert!(valid_fen("8/8/8/8/8/8/8/8 w - - 0 1\nquit").is_err());
        assert!(clean("1\nquit", 20).is_err());
    }
}
