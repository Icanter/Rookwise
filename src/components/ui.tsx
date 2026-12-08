import { create } from "zustand";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { type Cls } from "../features/analysis/scoring";
import { ClsIcon } from "../features/analysis/ClsIcon";
import { usePrefs } from "../stores/prefs";

interface ToastS { msg: string; kind: "ok" | "err"; n: number; show: (m: string, k?: "ok" | "err") => void }
export const useToast = create<ToastS>((set) => ({ msg: "", kind: "ok", n: 0, show: (msg, kind = "ok") => set((s) => ({ msg, kind, n: s.n + 1 })) }));
export function Toaster() {
  const { msg, kind, n } = useToast();
  const [vis, setVis] = useState(false);
  useEffect(() => { if (!msg) return; setVis(true); const t = setTimeout(() => setVis(false), 4500); return () => clearTimeout(t); }, [n]);
  if (!vis) return null;
  return <div role="status" className={`fixed bottom-4 right-4 z-50 max-w-sm card !p-4 border-l-4 ${kind === "err" ? "border-l-bad" : "border-l-accent"}`}>{msg}</div>;
}

export const Card = ({ title, right, children, className = "" }: { title?: string; right?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`card ${className}`}>
    {title && <div className="card-h"><span>{title}</span>{right}</div>}
    <div>{children}</div>
  </section>
);

export const Stat = ({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) => (
  <div><div className="text-xl font-semibold tabular-nums">{value}</div><div className="muted text-xs">{label}{sub ? ` · ${sub}` : ""}</div></div>
);

export const Empty = ({ children }: { children: ReactNode }) => <div className="muted text-center py-8 px-4">{children}</div>;

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: string }[] }) {
  return (
    <div role="tablist" className="flex gap-1">
      {items.map((i) => (
        <button key={i.id} role="tab" aria-selected={value === i.id} className={`tab ${value === i.id ? "tab-on" : ""}`} onClick={() => onChange(i.id)}>{i.label}</button>
      ))}
    </div>
  );
}

export function ClsBadge({ cls }: { cls: Cls }) {
  return <ClsIcon cls={cls} size={18} />;
}

/** Board column + resizable side panel. Width persists. */
const SPLIT_MIN = 260, SPLIT_MAX = 760, SPLIT_DEFAULT = 380;

/** Board column + resizable side panel. Drag the divider (or focus it and use the arrow keys); double-click resets. Width persists. */
export function Split({ children, side, storeKey, swap = false }: { children: ReactNode; side: ReactNode; storeKey: string; swap?: boolean }) {
  const [w, setW] = useState(() => { try { return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Number(localStorage.getItem("split." + storeKey)) || SPLIT_DEFAULT)); } catch { return SPLIT_DEFAULT; } });
  const [dragging, setDragging] = useState(false);
  const wRef = useRef(w);
  wRef.current = w;
  const save = (v: number) => { try { localStorage.setItem("split." + storeKey, String(v)); } catch { /* ignore */ } };
  const clamp = (v: number) => Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Math.round(v)));
  useEffect(() => {
    if (!dragging) return;
    const navW = document.querySelector("nav")?.getBoundingClientRect().width ?? 72;
    const mv = (e: PointerEvent) => setW(clamp(swap ? e.clientX - navW : window.innerWidth - e.clientX));
    const up = () => { setDragging(false); save(wRef.current); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
    document.body.style.cursor = "col-resize";
    return () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); document.body.style.cursor = ""; };
  }, [dragging, swap, storeKey]);
  const nudge = (d: number) => setW((x) => { const n = clamp(x + d); save(n); return n; });
  return (
    <div className={`flex h-full gap-0 ${swap ? "flex-row-reverse" : ""} ${dragging ? "select-none" : ""}`}>
      <div className="flex-1 min-w-0 overflow-auto p-4">{children}</div>
      <div role="separator" aria-orientation="vertical" aria-label="Resize side panel" aria-valuemin={SPLIT_MIN} aria-valuemax={SPLIT_MAX} aria-valuenow={w} tabIndex={0} title="Drag to resize, double-click to reset"
        className="group w-2 shrink-0 cursor-col-resize flex justify-center touch-none"
        onPointerDown={(e) => { e.preventDefault(); setDragging(true); }}
        onDoubleClick={() => { setW(SPLIT_DEFAULT); save(SPLIT_DEFAULT); }}
        onKeyDown={(e) => { const dir = swap ? 1 : -1; if (e.key === "ArrowLeft") { e.preventDefault(); nudge(-dir * 20); } if (e.key === "ArrowRight") { e.preventDefault(); nudge(dir * 20); } }}>
        <div className={`w-px h-full transition-colors ${dragging ? "bg-accent" : "bg-line group-hover:bg-accent/70 group-focus-visible:bg-accent"}`} />
      </div>
      <div className="shrink-0 overflow-auto p-3 flex flex-col gap-3" style={{ width: w }}>{side}</div>
    </div>
  );
}

export const BOARD_MIN = 40, BOARD_MAX = 140;

/** Board container whose width follows the "board size" preference. Drag the corner grip (or focus it and use the arrow keys); double-click resets. */
export function BoardBox({ size, children }: { size: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; w: number } | null>(null);
  const set = (v: number) => usePrefs.getState().set({ boardSize: Math.min(BOARD_MAX, Math.max(BOARD_MIN, Math.round(v))) });
  const unit = () => Math.max(200, window.innerHeight - 200) / 100; // px per size percent
  useEffect(() => {
    if (!drag) return;
    const mv = (e: PointerEvent) => {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      set((drag.w + 2 * (Math.abs(dx) > Math.abs(dy) ? dx : dy)) / unit()); // the box is centred, so it grows on both sides
    };
    const up = () => setDrag(null);
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
    document.body.style.cursor = "nwse-resize";
    return () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); document.body.style.cursor = ""; };
  }, [drag]);
  return (
    <div ref={ref} className={`relative mx-auto grid gap-2 ${drag ? "select-none" : ""}`} style={{ width: `min(100%, calc((100vh - 200px) * ${size / 100}))` }}>
      {children}
      <div role="slider" tabIndex={0} aria-label="Board size" aria-valuemin={BOARD_MIN} aria-valuemax={BOARD_MAX} aria-valuenow={size} title="Drag to resize the board, double-click to reset"
        className="absolute -right-3 -bottom-3 w-6 h-6 grid place-items-center rounded-md text-muted hover:text-fg hover:bg-raised cursor-nwse-resize touch-none"
        onPointerDown={(e) => { e.preventDefault(); setDrag({ x: e.clientX, y: e.clientY, w: ref.current?.offsetWidth ?? 600 }); }}
        onDoubleClick={() => set(100)}
        onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); set(size + 5); } if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); set(size - 5); } }}>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M11 5L5 11M11 9l-2 2" /></svg>
      </div>
    </div>
  );
}

export function LineChart({ data, height = 150, color = "rgb(var(--accent))", onPick, marker, yDomain, zeroLine = false, fill = false }: {
  data: { x: number; y: number }[]; height?: number; color?: string; onPick?: (i: number) => void; marker?: number; yDomain?: [number, number]; zeroLine?: boolean; fill?: boolean;
}) {
  if (data.length < 2) return <div className="muted text-xs py-6 text-center">Not enough data yet</div>;
  const W = 600, H = height, pad = 6;
  const xs = data.map((d) => d.x), ys = data.map((d) => d.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs) || 1;
  const [y0, y1] = yDomain ?? [Math.min(...ys) - 10, Math.max(...ys) + 10];
  const sx = (x: number) => pad + ((x - x0) / (x1 - x0 || 1)) * (W - 2 * pad);
  const sy = (y: number) => H - pad - ((y - y0) / (y1 - y0 || 1)) * (H - 2 * pad);
  const d = data.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)} ${sy(p.y).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img"
      onClick={(e) => {
        if (!onPick) return;
        const r = e.currentTarget.getBoundingClientRect();
        const x = x0 + (((e.clientX - r.left) / r.width) * W - pad) / (W - 2 * pad) * (x1 - x0);
        let bi = 0; data.forEach((p, i) => { if (Math.abs(p.x - x) < Math.abs(data[bi].x - x)) bi = i; });
        onPick(bi);
      }} style={{ cursor: onPick ? "pointer" : "default", height }}>
      {zeroLine && <line x1={pad} x2={W - pad} y1={sy(0)} y2={sy(0)} stroke="rgb(var(--line))" strokeDasharray="4 4" />}
      {fill && <path d={`${d} L${sx(data[data.length - 1].x)} ${sy(y0)} L${sx(data[0].x)} ${sy(y0)} Z`} fill={color} opacity={0.15} />}
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
      {marker != null && data[marker] && <circle cx={sx(data[marker].x)} cy={sy(data[marker].y)} r={5} fill="rgb(var(--warn))" />}
    </svg>
  );
}

export function useHotkeys(map: Record<string, (e: KeyboardEvent) => void>, deps: unknown[] = []) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return;
      const k = (e.ctrlKey ? "ctrl+" : "") + e.key.toLowerCase();
      if (map[k]) { e.preventDefault(); map[k](e); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, deps);
}
