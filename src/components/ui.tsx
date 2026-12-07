import { create } from "zustand";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CLS_META, type Cls } from "../features/analysis/scoring";

interface ToastS { msg: string; kind: "ok" | "err"; n: number; show: (m: string, k?: "ok" | "err") => void }
export const useToast = create<ToastS>((set) => ({ msg: "", kind: "ok", n: 0, show: (msg, kind = "ok") => set((s) => ({ msg, kind, n: s.n + 1 })) }));
export function Toaster() {
  const { msg, kind, n } = useToast();
  const [vis, setVis] = useState(false);
  useEffect(() => { if (!msg) return; setVis(true); const t = setTimeout(() => setVis(false), 4500); return () => clearTimeout(t); }, [n]);
  if (!vis) return null;
  return <div role="status" className={`fixed bottom-4 right-4 z-50 max-w-sm card px-4 py-3 shadow-xl border-l-4 ${kind === "err" ? "border-l-bad" : "border-l-accent"}`}>{msg}</div>;
}

export const Card = ({ title, right, children, className = "" }: { title?: string; right?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`card ${className}`}>
    {title && <div className="card-h"><span>{title}</span>{right}</div>}
    <div className="p-4">{children}</div>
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
  const m = CLS_META[cls];
  return <span className="inline-flex items-center justify-center rounded-full text-[10px] font-bold w-5 h-5 text-black" style={{ background: m.color }} title={m.label}>{m.sym || "·"}</span>;
}

/** Board column + resizable side panel. Width persists. */
export function Split({ children, side, storeKey, swap = false }: { children: ReactNode; side: ReactNode; storeKey: string; swap?: boolean }) {
  const [w, setW] = useState(() => Number(localStorage.getItem("split." + storeKey)) || 380);
  const drag = useRef(false);
  useEffect(() => {
    const mv = (e: PointerEvent) => { if (drag.current) setW((p) => { const n = Math.min(640, Math.max(280, swap ? e.clientX - 72 : window.innerWidth - e.clientX - 12)); return n === p ? p : n; }); };
    const up = () => { if (drag.current) { drag.current = false; localStorage.setItem("split." + storeKey, String(w)); } };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
  }, [w, swap, storeKey]);
  return (
    <div className={`flex h-full gap-0 ${swap ? "flex-row-reverse" : ""}`}>
      <div className="flex-1 min-w-0 overflow-auto p-4">{children}</div>
      <div role="separator" aria-orientation="vertical" tabIndex={0} className="w-1.5 cursor-col-resize hover:bg-accent/40 shrink-0"
        onPointerDown={() => { drag.current = true; }}
        onKeyDown={(e) => { if (e.key === "ArrowLeft") setW((x) => x + 20); if (e.key === "ArrowRight") setW((x) => x - 20); }} />
      <div className="shrink-0 overflow-auto p-3 flex flex-col gap-3" style={{ width: w }}>{side}</div>
    </div>
  );
}

export function BoardBox({ size, children }: { size: number; children: ReactNode }) {
  return <div className="mx-auto grid gap-2" style={{ width: `min(100%, calc((100vh - 200px) * ${size / 100}))` }}>{children}</div>;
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
