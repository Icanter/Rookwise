//! Chess.com in the user's own Google Chrome, shown as a dedicated "board window".
//!
//! What this does: launches Chrome in app mode with a separate, persistent profile (so the user's normal
//! Chrome profile and tabs are never touched) and lets the user clip that native window down to the
//! chessboard with the Windows window-region API. The page is never read, scripted or modified, no input
//! is injected and no network traffic is touched: the user plays with the mouse exactly as on chess.com.
//! Clipping only changes which part of the window is visible and clickable, so the board stays interactive
//! at its true on-screen position.
//!
//! Windows only (the window calls). Everywhere else the commands return a clear error.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

pub const START_URL: &str = "https://www.chess.com/play/online";

#[derive(Default)]
pub struct ChromeState(Mutex<Option<Child>>);

#[derive(Serialize, Default, Clone, Debug, PartialEq)]
pub struct Geom {
    /// Whole window (screen coordinates, physical pixels)
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    /// Client area origin and size (screen coordinates)
    pub cx: i32,
    pub cy: i32,
    pub cw: i32,
    pub ch: i32,
}

#[derive(Serialize, Default)]
pub struct Info {
    pub running: bool,
    pub window: Option<Geom>,
}

#[derive(Deserialize, Clone, Copy, Debug)]
pub struct BoardRect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

// ---------------------------------------------------------------- pure helpers (tested on every OS)

/// Looks for chrome.exe in the usual places. `env` reads an environment variable, `exists` tests a path.
pub fn find_chrome(env: &dyn Fn(&str) -> Option<String>, exists: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    let tail = ["Google", "Chrome", "Application", "chrome.exe"];
    for var in ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA", "ProgramW6432"] {
        if let Some(base) = env(var).filter(|b| !b.is_empty()) {
            let mut p = PathBuf::from(base);
            for t in tail {
                p.push(t);
            }
            if exists(&p) {
                return Some(p);
            }
        }
    }
    None
}

pub fn chrome_args(profile: &Path) -> Vec<String> {
    vec![
        format!("--app={}", START_URL),
        format!("--user-data-dir={}", profile.display()),
        "--no-first-run".into(),
        "--no-default-browser-check".into(),
        "--window-size=1200,880".into(),
        "--window-position=120,40".into(),
    ]
}

/// Region (in window coordinates, as SetWindowRgn wants it) that keeps only the board.
/// `win` and `client` are screen coordinates. The result is clamped to the window.
pub fn clip_region(g: &Geom, b: BoardRect) -> Option<(i32, i32, i32, i32)> {
    if b.w < 50 || b.h < 50 || b.w > 6000 || b.h > 6000 || b.x < -500 || b.y < -500 || b.x > 10000 || b.y > 10000 {
        return None;
    }
    let l = (g.cx - g.x + b.x).max(0);
    let t = (g.cy - g.y + b.y).max(0);
    let r = (g.cx - g.x + b.x + b.w).min(g.w);
    let btm = (g.cy - g.y + b.y + b.h).min(g.h);
    if r - l < 20 || btm - t < 20 {
        return None;
    }
    Some((l, t, r, btm))
}

fn profile_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("chesscom-chrome-profile");
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

// ---------------------------------------------------------------- Windows implementation

#[cfg(windows)]
mod win {
    use super::Geom;
    use std::ffi::c_void;

    type Hwnd = isize;
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct Point {
        x: i32,
        y: i32,
    }
    type EnumProc = unsafe extern "system" fn(Hwnd, isize) -> i32;

    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(f: EnumProc, lparam: isize) -> i32;
        fn GetWindowThreadProcessId(h: Hwnd, pid: *mut u32) -> u32;
        fn IsWindowVisible(h: Hwnd) -> i32;
        fn GetClassNameW(h: Hwnd, buf: *mut u16, n: i32) -> i32;
        fn GetWindowTextW(h: Hwnd, buf: *mut u16, n: i32) -> i32;
        fn GetWindowRect(h: Hwnd, r: *mut Rect) -> i32;
        fn GetClientRect(h: Hwnd, r: *mut Rect) -> i32;
        fn ClientToScreen(h: Hwnd, p: *mut Point) -> i32;
        fn SetWindowRgn(h: Hwnd, rgn: *mut c_void, redraw: i32) -> i32;
        fn SetWindowPos(h: Hwnd, after: Hwnd, x: i32, y: i32, w: i32, h2: i32, flags: u32) -> i32;
        fn ShowWindow(h: Hwnd, cmd: i32) -> i32;
        fn SetForegroundWindow(h: Hwnd) -> i32;
        fn PostMessageW(h: Hwnd, msg: u32, w: usize, l: isize) -> i32;
    }
    #[link(name = "gdi32")]
    extern "system" {
        fn CreateRectRgn(l: i32, t: i32, r: i32, b: i32) -> *mut c_void;
    }

    struct Search {
        pid: u32,
        found: Hwnd,
        by_title: bool,
    }

    fn text(f: unsafe extern "system" fn(Hwnd, *mut u16, i32) -> i32, h: Hwnd) -> String {
        let mut buf = [0u16; 256];
        let n = unsafe { f(h, buf.as_mut_ptr(), buf.len() as i32) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    unsafe extern "system" fn visit(h: Hwnd, lparam: isize) -> i32 {
        let s = &mut *(lparam as *mut Search);
        if IsWindowVisible(h) == 0 || text(GetClassNameW, h) != "Chrome_WidgetWin_1" {
            return 1;
        }
        let mut r = Rect::default();
        GetWindowRect(h, &mut r);
        if r.right - r.left < 200 || r.bottom - r.top < 200 {
            return 1;
        }
        let ok = if s.by_title {
            let t = text(GetWindowTextW, h);
            t.contains("Chess.com") && !t.ends_with("Google Chrome")
        } else {
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, &mut pid);
            pid == s.pid
        };
        if ok {
            s.found = h;
            return 0;
        }
        1
    }

    /// The Chrome app window we launched: matched by process id first, then (if Chrome handed the launch to an
    /// already-running instance of our profile) by an app-mode title.
    pub fn find(pid: Option<u32>) -> Option<Hwnd> {
        for by_title in [false, true] {
            if !by_title && pid.is_none() {
                continue;
            }
            let mut s = Search { pid: pid.unwrap_or(0), found: 0, by_title };
            unsafe { EnumWindows(visit, &mut s as *mut Search as isize) };
            if s.found != 0 {
                return Some(s.found);
            }
        }
        None
    }

    pub fn geom(h: Hwnd) -> Option<Geom> {
        let (mut w, mut c) = (Rect::default(), Rect::default());
        let mut p = Point::default();
        unsafe {
            if GetWindowRect(h, &mut w) == 0 || GetClientRect(h, &mut c) == 0 || ClientToScreen(h, &mut p) == 0 {
                return None;
            }
        }
        Some(Geom { x: w.left, y: w.top, w: w.right - w.left, h: w.bottom - w.top, cx: p.x, cy: p.y, cw: c.right - c.left, ch: c.bottom - c.top })
    }

    pub fn clip(h: Hwnd, r: Option<(i32, i32, i32, i32)>) -> bool {
        unsafe {
            match r {
                // Windows owns the region after a successful SetWindowRgn, so it is not freed here.
                Some((l, t, rr, b)) => SetWindowRgn(h, CreateRectRgn(l, t, rr, b), 1) != 0,
                None => SetWindowRgn(h, std::ptr::null_mut(), 1) != 0,
            }
        }
    }

    pub fn place(h: Hwnd, x: i32, y: i32, w: i32, hh: i32) -> bool {
        // SWP_NOZORDER | SWP_NOACTIVATE
        unsafe { SetWindowPos(h, 0, x, y, w, hh, 0x0004 | 0x0010) != 0 }
    }

    pub fn topmost(h: Hwnd, on: bool) -> bool {
        // HWND_TOPMOST = -1, HWND_NOTOPMOST = -2; SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE
        unsafe { SetWindowPos(h, if on { -1 } else { -2 }, 0, 0, 0, 0, 0x0002 | 0x0001 | 0x0010) != 0 }
    }

    pub fn focus(h: Hwnd) {
        unsafe {
            ShowWindow(h, 9); // SW_RESTORE
            SetForegroundWindow(h);
        }
    }

    pub fn close(h: Hwnd) {
        unsafe { PostMessageW(h, 0x0010, 0, 0) }; // WM_CLOSE: Chrome closes normally and saves its profile
    }
}

#[cfg(not(windows))]
mod win {
    use super::Geom;
    pub fn find(_: Option<u32>) -> Option<isize> {
        None
    }
    pub fn geom(_: isize) -> Option<Geom> {
        None
    }
    pub fn clip(_: isize, _: Option<(i32, i32, i32, i32)>) -> bool {
        false
    }
    pub fn place(_: isize, _: i32, _: i32, _: i32, _: i32) -> bool {
        false
    }
    pub fn topmost(_: isize, _: bool) -> bool {
        false
    }
    pub fn focus(_: isize) {}
    pub fn close(_: isize) {}
}

// ---------------------------------------------------------------- commands

fn running_pid(st: &ChromeState) -> Option<u32> {
    let mut g = st.0.lock().ok()?;
    match g.as_mut() {
        Some(c) => match c.try_wait() {
            Ok(None) => Some(c.id()),
            _ => {
                *g = None;
                None
            }
        },
        None => None,
    }
}

fn window(st: &ChromeState) -> Result<isize, String> {
    if !cfg!(windows) {
        return Err("The Chrome board window is only available on Windows.".into());
    }
    win::find(running_pid(st)).ok_or_else(|| "The Chess.com Chrome window is not open.".to_string())
}

#[tauri::command]
pub fn chrome_detect() -> Option<String> {
    find_chrome(&|k| std::env::var(k).ok(), &|p| p.is_file()).map(|p| p.display().to_string())
}

#[tauri::command]
pub fn chrome_open(app: AppHandle, st: State<'_, ChromeState>) -> Result<(), String> {
    if !cfg!(windows) {
        return Err("The Chrome board window is only available on Windows.".into());
    }
    if let Ok(h) = window(&st) {
        win::focus(h);
        return Ok(());
    }
    let exe = find_chrome(&|k| std::env::var(k).ok(), &|p| p.is_file()).ok_or("Google Chrome was not found. Install Chrome, or use the built-in window.")?;
    let child = Command::new(exe).args(chrome_args(&profile_dir(&app)?)).spawn().map_err(|e| format!("Could not start Chrome: {}", e))?;
    let pid = child.id();
    *st.0.lock().map_err(|e| e.to_string())? = Some(child);

    // Tell the UI when the window is closed so the finished game can be imported (public API only).
    let handle = app.clone();
    let started = std::time::Instant::now();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(1000));
        let Some(st) = handle.try_state::<ChromeState>() else { break };
        let Ok(mut g) = st.0.lock() else { break };
        match g.as_mut() {
            Some(c) if c.id() == pid => match c.try_wait() {
                Ok(None) => continue,
                Ok(Some(_)) => {
                    *g = None;
                    // A launch that ends within seconds was handed to an already-running Chrome: not a close.
                    if started.elapsed().as_secs() >= 5 {
                        let _ = handle.emit("chesscom-closed", ());
                    }
                    break;
                }
                Err(_) => break,
            },
            _ => break,
        }
    });
    Ok(())
}

#[tauri::command]
pub fn chrome_state(st: State<'_, ChromeState>) -> Info {
    let pid = running_pid(&st);
    match if cfg!(windows) { win::find(pid) } else { None } {
        Some(h) => Info { running: true, window: win::geom(h) },
        None => Info { running: false, window: None },
    }
}

/// Board Focus Mode: keep only `board` (relative to the page area's top-left, physical pixels) visible.
#[tauri::command]
pub fn chrome_clip(st: State<'_, ChromeState>, board: BoardRect) -> Result<Geom, String> {
    let h = window(&st)?;
    let g = win::geom(h).ok_or("Could not read the window position")?;
    let r = clip_region(&g, board).ok_or("That board area is outside the window or too small")?;
    if !win::clip(h, Some(r)) {
        return Err("Windows refused to clip the window".into());
    }
    Ok(g)
}

/// Normal Chrome view.
#[tauri::command]
pub fn chrome_unclip(st: State<'_, ChromeState>) -> Result<(), String> {
    let h = window(&st)?;
    win::clip(h, None);
    Ok(())
}

#[tauri::command]
pub fn chrome_place(st: State<'_, ChromeState>, x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    if !(320..=7680).contains(&w) || !(240..=4320).contains(&h) || !(-4000..=8000).contains(&x) || !(-4000..=8000).contains(&y) {
        return Err("Window size or position out of range".into());
    }
    let hw = window(&st)?;
    if win::place(hw, x, y, w, h) { Ok(()) } else { Err("Could not move the window".into()) }
}

#[tauri::command]
pub fn chrome_topmost(st: State<'_, ChromeState>, on: bool) -> Result<(), String> {
    let h = window(&st)?;
    if win::topmost(h, on) { Ok(()) } else { Err("Could not change always-on-top".into()) }
}

#[tauri::command]
pub fn chrome_close(st: State<'_, ChromeState>) -> Result<(), String> {
    let h = window(&st)?;
    win::clip(h, None);
    win::close(h);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_chrome_in_program_files() {
        let env = |k: &str| match k {
            "PROGRAMFILES" => Some("C:\\Program Files".to_string()),
            "LOCALAPPDATA" => Some("C:\\Users\\u\\AppData\\Local".to_string()),
            _ => None,
        };
        let want = PathBuf::from("C:\\Program Files").join("Google").join("Chrome").join("Application").join("chrome.exe");
        let hit = find_chrome(&env, &|p| p == want);
        assert_eq!(hit, Some(want));
        assert_eq!(find_chrome(&env, &|_| false), None);
        assert_eq!(find_chrome(&|_| Some(String::new()), &|_| true), None);
    }

    #[test]
    fn launch_args_use_app_mode_and_own_profile() {
        let a = chrome_args(Path::new("/data/profile"));
        assert_eq!(a[0], "--app=https://www.chess.com/play/online");
        assert!(a.iter().any(|x| x == "--user-data-dir=/data/profile"));
        assert!(a.iter().all(|x| x.starts_with("--")));
    }

    #[test]
    fn clip_is_relative_to_window_and_clamped() {
        // window at (100,50) 1200x900; client starts 8px in and 31px down
        let g = Geom { x: 100, y: 50, w: 1200, h: 900, cx: 108, cy: 81, cw: 1184, ch: 811 };
        let r = clip_region(&g, BoardRect { x: 300, y: 40, w: 700, h: 700 }).unwrap();
        assert_eq!(r, (308, 71, 1008, 771));
        // board running past the window edge is clamped
        let r = clip_region(&g, BoardRect { x: 800, y: 400, w: 700, h: 700 }).unwrap();
        assert_eq!(r, (808, 431, 1200, 900));
        // nonsense is refused
        assert!(clip_region(&g, BoardRect { x: 0, y: 0, w: 10, h: 700 }).is_none());
        assert!(clip_region(&g, BoardRect { x: 5000, y: 0, w: 700, h: 700 }).is_none());
        assert!(clip_region(&g, BoardRect { x: 1190, y: 0, w: 700, h: 700 }).is_none());
    }
}
