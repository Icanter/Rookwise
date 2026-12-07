// Downloads the official Stockfish Windows build and installs it as the Tauri sidecar.
// Usage: node scripts/fetch-stockfish.mjs   (env: STOCKFISH_TAG, STOCKFISH_ASSET)
import { execFileSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, copyFileSync, rmSync, statSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { join } from "node:path";

const tag = process.env.STOCKFISH_TAG || "sf_17.1";
const asset = process.env.STOCKFISH_ASSET || "stockfish-windows-x86-64-avx2.zip";
const url = `https://github.com/official-stockfish/Stockfish/releases/download/${tag}/${asset}`;
const out = join("src-tauri", "binaries", "stockfish-x86_64-pc-windows-msvc.exe");
const tmp = join("src-tauri", "binaries", "_sf");

if (existsSync(out)) { console.log("Stockfish already present:", out); process.exit(0); }
mkdirSync(tmp, { recursive: true });
console.log("Downloading", url);
const res = await fetch(url, { redirect: "follow" });
if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}. Check STOCKFISH_TAG / STOCKFISH_ASSET.`);
const zip = join(tmp, "sf.zip");
await pipeline(res.body, createWriteStream(zip));
// tar (bsdtar) ships with Windows 10+ and can extract zip files; unzip is used on Linux/macOS
try { execFileSync("tar", ["-xf", zip, "-C", tmp]); } catch { execFileSync("unzip", ["-o", zip, "-d", tmp]); }
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const exe = walk(tmp).find((p) => /stockfish.*\.exe$/i.test(p));
if (!exe) throw new Error("No stockfish .exe found in the archive");
copyFileSync(exe, out);
rmSync(tmp, { recursive: true, force: true });
console.log(`Installed ${out} (${(statSync(out).size / 1048576).toFixed(1)} MB)`);
