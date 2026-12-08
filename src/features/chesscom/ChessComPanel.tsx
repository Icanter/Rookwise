import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText } from "../../services/tauri";
import { Card, useToast } from "../../components/ui";

type Board = { x: number; y: number; size: number };
const KEY = "rookwise.chesscom.board";
const DEFAULT: Board = { x: 330, y: 70, size: 760 };

function load(): Board {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? ""); if (typeof v?.x === "number" && typeof v?.y === "number" && typeof v?.size === "number") return v; } catch { /* storage may be unavailable */ }
  return DEFAULT;
}

function Num({ label, value, step, onChange }: { label: string; value: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-[13px]"><span className="muted">{label}</span>
      <span className="flex items-center gap-1">
        <button className="btn px-2 py-0.5" aria-label={`${label} minus`} onClick={() => onChange(value - step)}>−</button>
        <input aria-label={label} className="input w-20 text-center" value={value} onChange={(e) => { const n = parseInt(e.target.value, 10); if (!Number.isNaN(n)) onChange(n); }} />
        <button className="btn px-2 py-0.5" aria-label={`${label} plus`} onClick={() => onChange(value + step)}>+</button>
      </span></label>
  );
}

/** Chess.com in the user's own Chrome (app mode, separate profile), optionally clipped to just the board.
 *  ROOKWISE never reads or controls the page: it only launches Chrome and changes how much of the window shows. */
export function ChessComPanel() {
  const toast = useToast();
  const [chrome, setChrome] = useState<string | null | undefined>(undefined);
  const [running, setRunning] = useState(false);
  const [focus, setFocus] = useState(false);
  const [top, setTop] = useState(false);
  const [b, setB] = useState<Board>(load);
  const [win, setWin] = useState({ w: 1200, h: 880 });
  const timer = useRef<number>();

  const fail = (e: unknown) => toast.show(errText(e), "err");
  useEffect(() => { api.chromeDetect().then(setChrome).catch(() => setChrome(null)); }, []);
  useEffect(() => {
    const t = window.setInterval(() => { api.chromeState().then((s) => { setRunning(s.running); if (!s.running) setFocus(false); }).catch(() => {}); }, 1500);
    api.chromeState().then((s) => setRunning(s.running)).catch(() => {});
    return () => clearInterval(t);
  }, []);

  const apply = useCallback((nb: Board) => {
    try { localStorage.setItem(KEY, JSON.stringify(nb)); } catch { /* ignore */ }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { api.chromeClip({ x: nb.x, y: nb.y, w: nb.size, h: nb.size }).catch(fail); }, 150);
  }, []);
  const set = (patch: Partial<Board>) => { const nb = { ...b, ...patch, size: Math.max(120, patch.size ?? b.size) }; setB(nb); if (focus) apply(nb); };

  const open = async () => { try { await api.chromeOpen(); setRunning(true); } catch (e) { fail(e); } };
  const toggleFocus = async () => {
    try {
      if (focus) { await api.chromeUnclip(); setFocus(false); }
      else { await api.chromeClip({ x: b.x, y: b.y, w: b.size, h: b.size }); setFocus(true); }
    } catch (e) { fail(e); }
  };
  const resize = async () => { try { const s = await api.chromeState(); const g = s.window; if (g) await api.chromePlace(g.x, g.y, win.w, win.h); if (focus) apply(b); } catch (e) { fail(e); } };

  return (
    <Card title="Chess.com">
      {chrome === undefined ? null : chrome ? (
        <>
          <p className="help mb-3">Opens chess.com in your Chrome with its own saved login. Your normal Chrome profile and tabs are not touched. ROOKWISE reads and controls nothing on the page.</p>
          <div className="flex gap-2 flex-wrap">
            <button className="btn btn-primary" onClick={() => void open()}>{running ? "Show Chess.com window" : "Open in Chrome"}</button>
            {running && <button className={`btn ${focus ? "tile-on" : ""}`} aria-pressed={focus} onClick={() => void toggleFocus()}>{focus ? "Board focus: on" : "Board focus: off"}</button>}
            {running && <button className="btn" onClick={() => void api.chromeClose().catch(fail)}>Close</button>}
          </div>
          {running && (
            <div className="grid sm:grid-cols-2 gap-x-8 gap-y-2 mt-4">
              <div className="grid gap-2"><div className="text-[13px] font-medium">Board area <span className="muted font-normal">(pixels from the page's top-left)</span></div>
                <Num label="Left" value={b.x} step={10} onChange={(v) => set({ x: v })} />
                <Num label="Top" value={b.y} step={10} onChange={(v) => set({ y: v })} />
                <Num label="Size" value={b.size} step={10} onChange={(v) => set({ size: v })} />
                <button className="btn w-fit" onClick={() => set(DEFAULT)}>Reset</button></div>
              <div className="grid gap-2"><div className="text-[13px] font-medium">Window</div>
                <Num label="Width" value={win.w} step={20} onChange={(v) => setWin({ ...win, w: v })} />
                <Num label="Height" value={win.h} step={20} onChange={(v) => setWin({ ...win, h: v })} />
                <div className="flex gap-2 items-center"><button className="btn" onClick={() => void resize()}>Apply size</button>
                  <label className="flex items-center gap-1.5 text-[13px]"><input type="checkbox" checked={top} onChange={(e) => { setTop(e.target.checked); api.chromeTopmost(e.target.checked).catch(fail); }} />Keep on top</label></div></div>
            </div>
          )}
          <p className="help mt-3">Tip: turn Board focus on, then adjust Left, Top and Size until only the board shows. Chess.com scales the board with the window, so use Window size to make it bigger or smaller, then re-adjust. Turn focus off to use the full page (menus, chat, new game). Fair play: no engine or analysis during a game.</p>
        </>
      ) : (
        <>
          <p className="help mb-3">Google Chrome was not found. Use the built-in window instead (no board focus mode).</p>
          <button className="btn btn-primary" onClick={() => void api.chesscomOpen().catch(fail)}>Open built-in window</button>
        </>
      )}
      {chrome && <div className="mt-3"><button className="muted text-xs hover:text-fg underline" onClick={() => void api.chesscomOpen().catch(fail)}>Use the built-in window instead</button></div>}
    </Card>
  );
}
