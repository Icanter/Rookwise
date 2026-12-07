// Builds the optional data packs from open datasets (both CC0):
//   public/openings.json  <- github.com/lichess-org/chess-openings
//   public/puzzles.json   <- database.lichess.org/lichess_db_puzzle.csv.zst (needs the `zstd` CLI)
// Usage: node scripts/build-data.mjs [--skip-puzzles]
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createWriteStream, mkdirSync, writeFileSync, statSync, existsSync } from "node:fs";
import { pipeline } from "node:stream/promises";

mkdirSync("public", { recursive: true });

async function openings() {
  const rows = [];
  for (const f of ["a", "b", "c", "d", "e"]) {
    const r = await fetch(`https://raw.githubusercontent.com/lichess-org/chess-openings/master/${f}.tsv`);
    if (!r.ok) throw new Error(`openings ${f}.tsv: HTTP ${r.status}`);
    const lines = (await r.text()).split(/\r?\n/).slice(1).filter(Boolean);
    for (const l of lines) {
      const [eco, name, pgn] = l.split("\t");
      if (!pgn) continue;
      const sans = pgn.replace(/\d+\.(\.\.)?/g, " ").split(/\s+/).filter(Boolean).join(" ");
      rows.push([eco, name, sans]);
    }
  }
  writeFileSync("public/openings.json", JSON.stringify(rows));
  console.log(`openings.json: ${rows.length} lines, ${(statSync("public/openings.json").size / 1024).toFixed(0)} KB`);
}

async function puzzles() {
  const url = "https://database.lichess.org/lichess_db_puzzle.csv.zst";
  const zst = "puzzles.csv.zst";
  if (!existsSync(zst)) {
    console.log("Downloading puzzle database (~250 MB)...");
    const r = await fetch(url);
    if (!r.ok) throw new Error(`puzzles: HTTP ${r.status}`);
    await pipeline(r.body, createWriteStream(zst));
  }
  const z = spawn("zstd", ["-dc", zst], { stdio: ["ignore", "pipe", "inherit"] });
  const rl = createInterface({ input: z.stdout });
  const buckets = new Map(); // rating bucket (100) -> rows
  const themed = new Map();  // key theme -> rows
  const KEY = ["mateIn1", "mateIn2", "mateIn3", "fork", "pin", "skewer", "discoveredAttack", "hangingPiece", "backRankMate", "endgame", "sacrifice", "deflection", "trappedPiece"];
  let first = true;
  for await (const line of rl) {
    if (first) { first = false; continue; }
    const [id, fen, moves, rating, rd, pop, plays, themes] = line.split(",");
    if (+pop < 90 || +plays < 500 || +rd > 90) continue;
    const row = [id, fen, moves, +rating, themes];
    const b = Math.floor(+rating / 100);
    const arr = buckets.get(b) ?? []; if (arr.length < 40) { arr.push(row); buckets.set(b, arr); }
    for (const t of themes.split(" ")) if (KEY.includes(t)) { const a = themed.get(t) ?? []; if (a.length < 120) { a.push(row); themed.set(t, a); } }
  }
  const seen = new Set(), out = [];
  for (const row of [...[...buckets.values()].flat(), ...[...themed.values()].flat()]) if (!seen.has(row[0])) { seen.add(row[0]); out.push(row); }
  writeFileSync("public/puzzles.json", JSON.stringify(out));
  console.log(`puzzles.json: ${out.length} puzzles, ${(statSync("public/puzzles.json").size / 1024).toFixed(0)} KB`);
}

await openings();
if (!process.argv.includes("--skip-puzzles")) await puzzles();
