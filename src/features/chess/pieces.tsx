// Original lightweight SVG pieces (no bundled image assets). Two styles: solid and line.
const SHAPES: Record<string, JSX.Element> = {
  p: (<><circle cx="50" cy="30" r="11" /><path d="M34 78 Q38 54 50 48 Q62 54 66 78 Z" /><rect x="28" y="78" width="44" height="8" rx="3" /></>),
  r: (<path d="M30 86 V76 H36 L38 46 H32 V26 H42 V34 H46 V26 H54 V34 H58 V26 H68 V46 H62 L64 76 H70 V86 Z" />),
  n: (<><path d="M30 86 C30 64 40 58 44 48 C36 48 30 52 26 56 L24 50 C28 42 34 36 38 30 L36 20 L46 26 C58 22 70 30 72 46 C74 58 70 72 72 86 Z" /><circle cx="47" cy="37" r="2.6" className="eye" /></>),
  b: (<><circle cx="50" cy="18" r="5" /><path d="M50 24 C64 34 66 46 58 54 H42 C34 46 36 34 50 24 Z" /><path d="M42 54 H58 L64 78 H36 Z" /><rect x="28" y="78" width="44" height="8" rx="3" /><path d="M50 32 V44 M44 38 H56" className="cut" /></>),
  q: (<><path d="M28 80 L22 38 L37 54 L36 30 L50 50 L64 30 L63 54 L78 38 L72 80 Z" /><circle cx="22" cy="34" r="4" /><circle cx="36" cy="26" r="4" /><circle cx="64" cy="26" r="4" /><circle cx="78" cy="34" r="4" /><rect x="26" y="80" width="48" height="7" rx="3" /></>),
  k: (<><path d="M46 12 H54 V20 H62 V27 H54 V35 H46 V27 H38 V20 H46 Z" /><path d="M36 80 C30 62 32 48 50 42 C68 48 70 62 64 80 Z" /><rect x="28" y="80" width="44" height="7" rx="3" /></>),
};

export function PieceDefs() {
  const kinds = ["p", "r", "n", "b", "q", "k"];
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
      <defs>
        {["pc", "pl"].flatMap((st) =>
          (["w", "b"] as const).flatMap((c) =>
            kinds.map((k) => (
              <symbol key={st + c + k} id={`${st}-${c}${k}`} viewBox="0 0 100 100">
                <g className={`${st}-${c}`} strokeLinejoin="round" strokeLinecap="round">{SHAPES[k]}</g>
              </symbol>
            ))
          )
        )}
      </defs>
      <style>{`
        .pc-w { fill:#fbfcfe; stroke:#161a22; stroke-width:3; }
        .pc-b { fill:#262b35; stroke:#e8edf3; stroke-width:2.4; }
        .pc-w .cut { stroke:#161a22; fill:none; } .pc-b .cut { stroke:#e8edf3; fill:none; }
        .pc-w .eye { fill:#161a22; stroke:none; } .pc-b .eye { fill:#e8edf3; stroke:none; }
        .pl-w { fill:none; stroke:#fbfcfe; stroke-width:3.6; } .pl-b { fill:none; stroke:#0d1016; stroke-width:3.6; }
        .pl-w .cut { stroke:#fbfcfe; fill:none; } .pl-b .cut { stroke:#0d1016; fill:none; }
        .pl-w .eye { fill:#fbfcfe; stroke:none; } .pl-b .eye { fill:#0d1016; stroke:none; }
      `}</style>
    </svg>
  );
}
