import { Chess, type Square } from "chess.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePrefs } from "../../stores/prefs";
import { ClsGlyph } from "../analysis/ClsIcon";
import type { Cls } from "../analysis/scoring";

export interface Arrow { from: string; to: string; color: string }
interface Props {
  fen: string;
  orientation?: "w" | "b";
  /** which side the user may move; "both" for analysis/local, null = read-only */
  movable?: "w" | "b" | "both" | null;
  lastMove?: { from: string; to: string } | null;
  arrows?: Arrow[];
  /** move-classification badge shown on a square (game review) */
  badge?: { square: string; cls: Cls } | null;
  hint?: string | null;
  onMove?: (from: string, to: string, promotion?: string) => boolean | void;
}

const FILES = "abcdefgh";
const sqXY = (sq: string, flip: boolean) => {
  const f = FILES.indexOf(sq[0]), r = parseInt(sq[1], 10) - 1;
  return { x: (flip ? 7 - f : f) * 100, y: (flip ? r : 7 - r) * 100 };
};

export function Board({ fen, orientation = "w", movable = "both", lastMove, arrows = [], badge, hint, onMove }: Props) {
  const p = usePrefs();
  const flip = orientation === "b";
  const svgRef = useRef<SVGSVGElement>(null);
  const chess = useMemo(() => { try { return new Chess(fen); } catch { return new Chess(); } }, [fen]);
  const [sel, setSel] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: string; x: number; y: number } | null>(null);
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null);
  useEffect(() => { setSel(null); setDrag(null); setPromo(null); }, [fen]);

  const turn = chess.turn();
  const canMove = (c: string) => movable === "both" || movable === c;
  const legalFrom = (sq: string) => chess.moves({ square: sq as Square, verbose: true });
  const targets = sel ? legalFrom(sel) : [];
  const check = chess.inCheck() ? chess.board().flat().find((s) => s && s.type === "k" && s.color === turn)?.square : null;

  const toSquare = (clientX: number, clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    const f = Math.floor(((clientX - r.left) / r.width) * 8), rk = Math.floor(((clientY - r.top) / r.height) * 8);
    if (f < 0 || f > 7 || rk < 0 || rk > 7) return null;
    return FILES[flip ? 7 - f : f] + (flip ? rk + 1 : 8 - rk);
  };
  const toUnits = (clientX: number, clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((clientX - r.left) / r.width) * 800, y: ((clientY - r.top) / r.height) * 800 };
  };

  const attempt = (from: string, to: string) => {
    const mv = legalFrom(from).find((m) => m.to === to);
    if (!mv) return false;
    if (mv.promotion) { setPromo({ from, to }); return true; }
    onMove?.(from, to);
    return true;
  };

  const down = (e: React.PointerEvent) => {
    if (promo) return;
    const sq = toSquare(e.clientX, e.clientY);
    if (!sq) return;
    const piece = chess.get(sq as Square);
    if (sel && sel !== sq && targets.some((m) => m.to === sq)) { attempt(sel, sq); setSel(null); return; }
    if (piece && piece.color === turn && canMove(piece.color)) {
      setSel(sq);
      const u = toUnits(e.clientX, e.clientY);
      setDrag({ from: sq, ...u });
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } else setSel(null);
  };
  const move = (e: React.PointerEvent) => { if (drag) setDrag({ ...drag, ...toUnits(e.clientX, e.clientY) }); };
  const up = (e: React.PointerEvent) => {
    if (!drag) return;
    const to = toSquare(e.clientX, e.clientY);
    const from = drag.from;
    setDrag(null);
    if (to && to !== from && attempt(from, to)) setSel(null);
  };

  const squares = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const file = flip ? 7 - f : f, rank = flip ? r : 7 - r;
    const name = FILES[file] + (rank + 1);
    const lightSq = (file + rank) % 2 === 1;
    const hl = lastMove && (lastMove.from === name || lastMove.to === name);
    squares.push(
      <g key={name}>
        <rect x={f * 100} y={r * 100} width={100} height={100} fill={lightSq ? p.boardLight : p.boardDark} />
        {hl && <rect x={f * 100} y={r * 100} width={100} height={100} fill="rgb(var(--accent))" opacity={0.35} />}
        {sel === name && <rect x={f * 100} y={r * 100} width={100} height={100} fill="rgb(var(--warn))" opacity={0.4} />}
        {hint === name && <rect x={f * 100} y={r * 100} width={100} height={100} fill="rgb(var(--good))" opacity={0.5} />}
        {check === name && <circle cx={f * 100 + 50} cy={r * 100 + 50} r={48} fill="rgb(var(--bad))" opacity={0.55} />}
        {p.coords && f === 0 && <text x={f * 100 + 5} y={r * 100 + 20} fontSize={19} fontWeight={600} fill={lightSq ? p.boardDark : p.boardLight}>{rank + 1}</text>}
        {p.coords && r === 7 && <text x={f * 100 + 80} y={r * 100 + 94} fontSize={19} fontWeight={600} fill={lightSq ? p.boardDark : p.boardLight}>{FILES[file]}</text>}
      </g>
    );
  }

  const pieces = chess.board().flat().filter(Boolean).map((s) => {
    const { x, y } = sqXY(s!.square, flip);
    const dragging = drag?.from === s!.square;
    const slide = p.animations && lastMove && lastMove.to === s!.square && !dragging;
    const from = slide ? sqXY(lastMove!.from, flip) : null;
    const id = `${p.pieceStyle === "line" ? "pl" : "pc"}-${s!.color}${s!.type}`;
    return (
      <g key={s!.square} transform={dragging ? `translate(${drag!.x - 50} ${drag!.y - 50})` : `translate(${x} ${y})`} style={{ pointerEvents: "none" }}>
        <g className={slide ? "piece-slide" : undefined} style={slide ? ({ "--dx": `${from!.x - x}px`, "--dy": `${from!.y - y}px` } as React.CSSProperties) : undefined} opacity={dragging ? 0.95 : 1}>
          <use href={`#${id}`} width={100} height={100} />
        </g>
      </g>
    );
  });

  return (
    <svg ref={svgRef} viewBox="0 0 800 800" className="w-full h-full touch-none rounded-md" role="img" aria-label={`Chess board, ${turn === "w" ? "White" : "Black"} to move`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
      {squares}
      {p.legalDots && targets.map((m) => {
        const { x, y } = sqXY(m.to, flip);
        return m.captured || m.flags.includes("e")
          ? <circle key={m.to} cx={x + 50} cy={y + 50} r={44} fill="none" stroke="rgb(var(--fg))" strokeOpacity={0.45} strokeWidth={8} pointerEvents="none" />
          : <circle key={m.to} cx={x + 50} cy={y + 50} r={15} fill="rgb(var(--fg))" fillOpacity={0.4} pointerEvents="none" />;
      })}
      {pieces}
      {badge && (() => { const q = sqXY(badge.square, flip); return <g transform={`translate(${q.x + 58} ${q.y + 2}) scale(1.6)`} pointerEvents="none"><ClsGlyph cls={badge.cls} /></g>; })()}
      {arrows.map((a, i) => {
        const s = sqXY(a.from, flip), t = sqXY(a.to, flip);
        const x1 = s.x + 50, y1 = s.y + 50, x2 = t.x + 50, y2 = t.y + 50;
        const len = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / len, uy = (y2 - y1) / len;
        const ex = x2 - ux * 26, ey = y2 - uy * 26;
        return (
          <g key={i} pointerEvents="none" opacity={0.85}>
            <line x1={x1} y1={y1} x2={ex} y2={ey} stroke={a.color} strokeWidth={16} strokeLinecap="round" />
            <polygon points={`${x2},${y2} ${ex - uy * 24},${ey + ux * 24} ${ex + uy * 24},${ey - ux * 24}`} fill={a.color} />
          </g>
        );
      })}
      {promo && (() => {
        const t = sqXY(promo.to, flip);
        const down = t.y < 400;
        return (
          <g>
            <rect x={0} y={0} width={800} height={800} fill="#000" opacity={0.45} onPointerDown={(e) => { e.stopPropagation(); setPromo(null); }} />
            {(["q", "r", "b", "n"] as const).map((k, i) => (
              <g key={k} transform={`translate(${t.x} ${down ? t.y + i * 100 : t.y - i * 100})`} style={{ cursor: "pointer" }}
                onPointerDown={(e) => { e.stopPropagation(); onMove?.(promo.from, promo.to, k); setPromo(null); setSel(null); }}>
                <rect width={100} height={100} rx={10} fill="rgb(var(--panel))" stroke="rgb(var(--accent))" strokeWidth={3} />
                <use href={`#${p.pieceStyle === "line" ? "pl" : "pc"}-${turn}${k}`} width={100} height={100} />
              </g>
            ))}
          </g>
        );
      })()}
    </svg>
  );
}

export function EvalBar({ whitePct, label, orientation = "w" }: { whitePct: number; label: string; orientation?: "w" | "b" }) {
  const h = Math.max(2, Math.min(98, whitePct));
  const whiteOnBottom = orientation === "w";
  return (
    <div className="relative w-6 h-full rounded overflow-hidden border border-line bg-[#20242c]" title={`Evaluation ${label}`} role="img" aria-label={`Evaluation ${label}`}>
      <div className="absolute left-0 right-0 bg-[#f4f6f9] transition-all duration-300" style={whiteOnBottom ? { bottom: 0, height: `${h}%` } : { top: 0, height: `${h}%` }} />
      <span className={`absolute left-0 right-0 text-center text-[10px] font-semibold ${h > 50 ? "text-[#20242c]" : "text-[#f4f6f9]"}`} style={{ [whiteOnBottom ? "bottom" : "top"]: 2 } as React.CSSProperties}>{label}</span>
    </div>
  );
}
