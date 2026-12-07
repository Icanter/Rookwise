import { useEffect, useState } from "react";
import { BOARD_THEMES, LEVELS, usePrefs } from "../stores/prefs";
import { api, errText, type Account, type SyncReport } from "../services/tauri";
import { Card, useToast } from "../components/ui";
import { fmtAgo } from "../utils/misc";

export default function Settings() {
  const p = usePrefs();
  const toast = useToast();
  const [accts, setAccts] = useState<Account[]>([]);
  const [names, setNames] = useState({ chesscom: "", lichess: "" });
  const [busy, setBusy] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [key, setKey] = useState("");
  const [backups, setBackups] = useState<string[]>([]);
  const [dir, setDir] = useState("");
  const [months, setMonths] = useState(3);
  const refresh = () => { api.accounts().then(setAccts); api.backupList().then(setBackups); };
  useEffect(() => { refresh(); api.coachKeyStatus().then(setHasKey); api.dataDir().then(setDir); }, []);
  const acct = (pl: string) => accts.find((a) => a.platform === pl);
  const report = (r: SyncReport) => toast.show(r.error ? `${r.error} (${r.added} added before stopping)` : `${r.added} new, ${r.duplicates} already saved`, r.error ? "err" : "ok");
  const run = async (id: string, fn: () => Promise<void>) => { setBusy(id); try { await fn(); } catch (e) { toast.show(errText(e), "err"); } setBusy(""); refresh(); };
  const row = "flex items-center gap-2 flex-wrap";

  return (
    <div className="h-full overflow-auto p-5">
      <div className="max-w-3xl mx-auto grid gap-4">
        <h1 className="h1">Settings</h1>

        <Card title="Chess.com">
          <p className="muted text-[13px] mb-3 leading-relaxed">Chess.com's public API is read-only: ROOKWISE imports your games and statistics by username. Chess.com does not offer live play or sign-in to third-party apps, so live games stay on chess.com.</p>
          {acct("chesscom") ? (
            <div className={row}><span>Linked as <b>{acct("chesscom")!.username}</b></span><span className="muted">last sync {fmtAgo(acct("chesscom")!.last_sync)}</span>
              <select aria-label="Months to sync" className="input w-auto" value={months} onChange={(e) => setMonths(+e.target.value)}>{[1, 3, 6, 12, 36, 120].map((m) => <option key={m} value={m}>{m} mo</option>)}</select>
              <button className="btn btn-primary" disabled={!!busy} onClick={() => run("cc", async () => report(await api.chesscomSync(acct("chesscom")!.username, months)))}>{busy === "cc" ? "Syncing..." : "Sync now"}</button>
              <button className="btn" onClick={() => run("ccx", () => api.unlinkAccount("chesscom"))}>Unlink</button>
              {acct("chesscom")!.last_error && <span className="text-bad text-xs w-full">{acct("chesscom")!.last_error}</span>}</div>
          ) : (
            <div className={row}><input className="input w-56" placeholder="Chess.com username" value={names.chesscom} onChange={(e) => setNames({ ...names, chesscom: e.target.value })} />
              <button className="btn btn-primary" onClick={() => run("ccl", async () => { await api.chesscomProfile(names.chesscom); await api.linkAccount("chesscom", names.chesscom); })}>Link account</button></div>
          )}
        </Card>

        <Card title="Lichess">
          <p className="muted text-[13px] mb-3 leading-relaxed">Sign in with OAuth2 (PKCE) in a ROOKWISE window. The token is kept in the Windows Credential Manager, never in the app database. You can also link by username only, which imports public games.</p>
          {acct("lichess") ? (
            <div className={row}><span>Connected as <b>{acct("lichess")!.username}</b></span><span className="muted">last sync {fmtAgo(acct("lichess")!.last_sync)}</span>
              <button className="btn btn-primary" disabled={!!busy} onClick={() => run("li", async () => report(await api.lichessSync(acct("lichess")!.username, 1000)))}>{busy === "li" ? "Syncing..." : "Sync now"}</button>
              <button className="btn" onClick={() => run("lix", api.lichessLogout)}>Sign out</button></div>
          ) : (
            <div className={row}><button className="btn btn-primary" disabled={!!busy} onClick={() => run("lil", async () => { const n = await api.lichessLogin(); toast.show(`Connected to Lichess as ${n}`); })}>{busy === "lil" ? "Waiting for sign-in..." : "Sign in with Lichess"}</button>
              <span className="muted">or</span><input className="input w-44" placeholder="username" value={names.lichess} onChange={(e) => setNames({ ...names, lichess: e.target.value })} />
              <button className="btn" onClick={() => run("lilk", async () => { await api.lichessProfile(names.lichess); await api.linkAccount("lichess", names.lichess); })}>Link</button></div>
          )}
        </Card>

        <Card title="Engine and coach">
          <div className="grid gap-3">
            <div className={row}><span className="w-40 muted">Default engine strength</span><select className="input w-auto" value={p.engineLevel} onChange={(e) => p.set({ engineLevel: e.target.value })}>{LEVELS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
            <div className={row}><span className="w-40 muted">Custom Stockfish path</span><input className="input flex-1" placeholder="Leave empty to use the bundled Stockfish" value={p.enginePath} onChange={(e) => p.set({ enginePath: e.target.value })} /></div>
            <div className={row}><span className="w-40 muted">AI explanations</span>
              {hasKey ? <><span>API key saved in Credential Manager</span><button className="btn" onClick={async () => { await api.coachKeyClear(); setHasKey(false); }}>Remove key</button></> :
                <><input className="input flex-1" type="password" placeholder="Anthropic API key (optional)" value={key} onChange={(e) => setKey(e.target.value)} /><button className="btn" onClick={() => run("key", async () => { await api.coachKeySet(key); setKey(""); setHasKey(true); })}>Save</button></>}</div>
            <p className="muted text-xs">Analysis and offline explanations never leave your PC. AI explanations send the current position, moves and engine lines to api.anthropic.com only when you press an AI button.</p>
          </div>
        </Card>

        <Card title="Appearance">
          <div className="grid gap-3">
            <div className={row}><span className="w-40 muted">Theme</span>{(["dark", "light"] as const).map((t) => <button key={t} className={`btn ${p.theme === t ? "btn-primary" : ""}`} onClick={() => p.set({ theme: t })}>{t}</button>)}
              <span className="muted ml-4">Accent</span><input type="color" aria-label="Accent colour" value={p.accent || "#2dd4bf"} onChange={(e) => p.set({ accent: e.target.value })} /></div>
            <div className={row}><span className="w-40 muted">Board colours</span>{BOARD_THEMES.map((t) => <button key={t.id} className="btn px-2" onClick={() => p.set({ boardLight: t.light, boardDark: t.dark })} title={t.name}><span className="inline-block w-4 h-4" style={{ background: t.light }} /><span className="inline-block w-4 h-4" style={{ background: t.dark }} />{t.name}</button>)}
              <input type="color" aria-label="Light squares" value={p.boardLight} onChange={(e) => p.set({ boardLight: e.target.value })} /><input type="color" aria-label="Dark squares" value={p.boardDark} onChange={(e) => p.set({ boardDark: e.target.value })} /></div>
            <div className={row}><span className="w-40 muted">Piece style</span>{(["solid", "line"] as const).map((t) => <button key={t} className={`btn ${p.pieceStyle === t ? "btn-primary" : ""}`} onClick={() => p.set({ pieceStyle: t })}>{t}</button>)}</div>
            <div className={row}><span className="w-40 muted">Board size</span><input type="range" min={50} max={100} value={p.boardSize} onChange={(e) => p.set({ boardSize: +e.target.value })} aria-label="Board size" /><span>{p.boardSize}%</span></div>
            <div className="flex gap-5 flex-wrap">{([["coords", "Coordinates"], ["legalDots", "Legal move dots"], ["animations", "Move animation"], ["sound", "Sound"]] as const).map(([k, l]) => <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={p[k]} onChange={(e) => p.set({ [k]: e.target.checked })} />{l}</label>)}</div>
          </div>
        </Card>

        <Card title="Data and privacy">
          <div className="grid gap-3">
            <label className="flex items-center gap-2"><input type="checkbox" checked={p.autoSync} onChange={(e) => p.set({ autoSync: e.target.checked })} />Sync linked accounts automatically at start-up (at most every 6 hours)</label>
            <div className={row}><button className="btn" onClick={() => run("bk", async () => { toast.show(`Backup created: ${await api.backupCreate()}`); })}>Create backup</button>
              {backups[0] && <><select id="bk" className="input w-auto" defaultValue={backups[0]}>{backups.map((b) => <option key={b}>{b}</option>)}</select>
                <button className="btn" onClick={() => run("rs", async () => { await api.backupRestore((document.getElementById("bk") as HTMLSelectElement).value); toast.show("Restore scheduled. Restart ROOKWISE to apply it."); })}>Restore on next start</button></>}</div>
            <p className="muted text-xs break-all">Data folder: {dir}. ROOKWISE only contacts chess.com, lichess.org and, if you add a key and press an AI button, api.anthropic.com. No telemetry.</p>
            <div><button className="btn" onClick={p.reset}>Reset appearance</button></div>
          </div>
        </Card>

        <Card title="Keyboard shortcuts"><div className="grid grid-cols-2 gap-1 text-[13px] muted"><span>Ctrl+1…9: switch page</span><span>← →: previous / next move</span><span>↑ ↓: first / last move</span><span>F: flip board</span></div></Card>
      </div>
    </div>
  );
}
