import { ClsBadge } from "../../components/ui";
import type { PlyReview } from "../analysis/review";

export function MoveList({ sans, cursor, onGo, startFen, review }: { sans: string[]; cursor: number; onGo: (i: number) => void; startFen?: string; review?: PlyReview[] }) {
  const blackFirst = startFen?.split(" ")[1] === "b";
  const rows: { n: number; w?: number; b?: number }[] = [];
  sans.forEach((_, i) => {
    const idx = i + (blackFirst ? 1 : 0);
    const n = Math.floor(idx / 2) + 1;
    if (!rows[n - 1]) rows[n - 1] = { n };
    if (idx % 2 === 0) rows[n - 1].w = i + 1; else rows[n - 1].b = i + 1;
  });
  const cell = (ply?: number) => ply ? (
    <button className={`flex-1 text-left px-2 py-1 rounded flex items-center gap-1.5 ${cursor === ply ? "bg-accent/25 text-fg" : "hover:bg-raised"}`} onClick={() => onGo(ply)}>
      <span className="font-medium">{sans[ply - 1]}</span>{review?.[ply - 1] && <ClsBadge cls={review[ply - 1].cls} />}
    </button>
  ) : <span className="flex-1" />;
  return (
    <div className="max-h-72 overflow-auto text-[13px]" aria-label="Move list">
      {rows.filter(Boolean).map((r) => (
        <div key={r.n} className="flex items-center">
          <span className="w-9 muted text-right pr-2 tabular-nums">{r.n}.</span>{cell(r.w)}{cell(r.b)}
        </div>
      ))}
      {!sans.length && <div className="muted p-2">No moves yet.</div>}
    </div>
  );
}
