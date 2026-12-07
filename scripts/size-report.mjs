// Verifies the REAL release build against the 100 MB limits and writes size-report.json.
// Usage: node scripts/size-report.mjs [--limit-mb 100]
import { readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const LIMIT = (() => { const i = process.argv.indexOf("--limit-mb"); return (i > -1 ? +process.argv[i + 1] : 100) * 1048576; })();
const bundle = join("src-tauri", "target", "release", "bundle", "nsis");
const rel = join("src-tauri", "target", "release");
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const mb = (n) => (n / 1048576).toFixed(2) + " MB";

if (!existsSync(bundle)) { console.error("No NSIS bundle found. Run `npm run tauri build` first."); process.exit(2); }
const installers = readdirSync(bundle).filter((f) => f.endsWith(".exe")).map((f) => ({ file: f, bytes: statSync(join(bundle, f)).size }));
if (!installers.length) { console.error("No installer .exe in", bundle); process.exit(2); }

// Installed footprint = files the installer copies: the app exe + sidecar (Stockfish) + resources + uninstaller (~0.1 MB).
const files = ["rookwise.exe", "stockfish.exe"].map((f) => join(rel, f)).filter(existsSync)
  .map((p) => ({ path: relative(".", p), bytes: statSync(p).size }));
const resDir = join(rel, "resources");
if (existsSync(resDir)) walk(resDir).forEach((p) => files.push({ path: relative(".", p), bytes: statSync(p).size }));
const installed = files.reduce((a, f) => a + f.bytes, 0) + 150 * 1024;

const report = {
  limitBytes: LIMIT,
  installer: installers.map((i) => ({ ...i, human: mb(i.bytes), ok: i.bytes < LIMIT })),
  installedFootprint: { bytes: installed, human: mb(installed), ok: installed < LIMIT },
  webview2: "Not bundled. Windows 10/11 ship the WebView2 runtime; the installer uses the small downloadBootstrapper for the rare machine without it.",
  largestFiles: [...files].sort((a, b) => b.bytes - a.bytes).slice(0, 10).map((f) => ({ ...f, human: mb(f.bytes) })),
};
writeFileSync("size-report.json", JSON.stringify(report, null, 2));
console.log("\nROOKWISE size report");
report.installer.forEach((i) => console.log(`  installer  ${i.file}: ${i.human}  ${i.ok ? "OK" : "OVER LIMIT"}`));
console.log(`  installed  ~${report.installedFootprint.human}  ${report.installedFootprint.ok ? "OK" : "OVER LIMIT"}`);
console.log("  largest files:");
report.largestFiles.forEach((f) => console.log(`    ${f.human.padStart(10)}  ${f.path}`));
if (!report.installer.every((i) => i.ok) || !report.installedFootprint.ok) { console.error(`\nFAILED: over the ${mb(LIMIT)} limit`); process.exit(1); }
