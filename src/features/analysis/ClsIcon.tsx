import { CLS_META, type Cls } from "./scoring";

/** Flat round move-classification badge (24x24 box): coloured disc with a white glyph. No gradients. */
export function ClsGlyph({ cls }: { cls: Cls }) {
  const c = CLS_META[cls].color;
  const text = (t: string, size: number) => <text x="12" y="12.4" textAnchor="middle" dominantBaseline="central" fontSize={size} fontWeight={800} fontFamily="Inter, system-ui, sans-serif" fill="#fff">{t}</text>;
  let glyph;
  switch (cls) {
    case "brilliant": glyph = text("!!", 13); break;
    case "great": glyph = text("!", 15); break;
    case "best": glyph = <path transform="translate(5 5) scale(0.58)" fill="#fff" d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z" />; break;
    case "excellent": glyph = <path transform="translate(5.2 5.2) scale(0.6)" fill="none" stroke="#fff" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" d="M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />; break;
    case "good": glyph = <path fill="none" stroke="#fff" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" d="M6.5 12.5l3.8 3.8 7.2-8" />; break;
    case "inaccuracy": glyph = text("?!", 12); break;
    case "mistake": glyph = text("?", 15); break;
    default: glyph = text("??", 13);
  }
  return <><circle cx="12" cy="12" r="12" fill={c} />{glyph}</>;
}

export function ClsIcon({ cls, size = 20 }: { cls: Cls; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={CLS_META[cls].label} className="shrink-0"><title>{CLS_META[cls].label}</title><ClsGlyph cls={cls} /></svg>;
}
