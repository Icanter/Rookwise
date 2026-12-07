export interface Opening { eco: string; name: string; sans: string[] }
let cache: Opening[] | null = null;

/** Loads public/openings.json (built from the Lichess chess-openings dataset by scripts/build-data.mjs). */
export async function loadOpenings(): Promise<Opening[]> {
  if (cache) return cache;
  try {
    const r = await fetch("/openings.json");
    if (!r.ok) throw new Error("missing");
    const raw = (await r.json()) as [string, string, string][];
    cache = raw.map(([eco, name, m]) => ({ eco, name, sans: m.split(" ") }));
  } catch {
    cache = [];
  }
  return cache;
}

const isPrefix = (a: string[], b: string[]) => a.length <= b.length && a.every((x, i) => x === b[i]);

/** Deepest named opening that is a prefix of the played moves. */
export function identify(list: Opening[], sans: string[]): Opening | null {
  let best: Opening | null = null;
  for (const o of list) if (isPrefix(o.sans, sans) && (!best || o.sans.length > best.sans.length)) best = o;
  return best;
}

export interface Continuation { san: string; lines: number; example: string; eco: string }
export function continuations(list: Opening[], sans: string[]): Continuation[] {
  const m = new Map<string, Continuation>();
  for (const o of list) {
    if (o.sans.length > sans.length && isPrefix(sans, o.sans)) {
      const san = o.sans[sans.length];
      const c = m.get(san);
      if (c) { c.lines++; if (o.sans.length < (list.find((x) => x.name === c.example)?.sans.length ?? 99)) c.example = o.name; }
      else m.set(san, { san, lines: 1, example: o.name, eco: o.eco });
    }
  }
  return [...m.values()].sort((a, b) => b.lines - a.lines);
}
