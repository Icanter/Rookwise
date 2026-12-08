import { Fragment, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { PieceDefs } from "./features/chess/pieces";
import { applyPrefs, usePrefs } from "./stores/prefs";
import { useNav, type Page } from "./stores/nav";
import { Toaster, useHotkeys, useToast } from "./components/ui";
import { api, errText } from "./services/tauri";
import Dashboard from "./pages/Dashboard";
import Play from "./pages/Play";
import Online from "./pages/Online";
import { useOnline } from "./features/online/online";
import { isLive } from "./features/online/model";
import Puzzles from "./pages/Puzzles";
import Training from "./pages/Training";
import Analysis from "./pages/Analysis";
import Openings from "./pages/Openings";
import History from "./pages/History";
import Statistics from "./pages/Statistics";
import Settings from "./pages/Settings";

const ICONS: Record<Page, string> = {
  dashboard: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  play: "M7 4l13 8-13 8z",
  online: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  puzzles: "M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10c1 1 1 2 1 3h6c0-1 0-2 1-3a6 6 0 0 0-4-10z",
  training: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  analysis: "M3 17l5-6 4 3 8-9M3 21h18",
  openings: "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5",
  history: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  statistics: "M5 20V11M12 20V4M19 20v-6",
  settings: "M4 8h10M18 8h2M4 16h2M10 16h10M16 5v6M8 13v6",
};
const NAV: { id: Page; label: string }[] = [
  { id: "dashboard", label: "Home" }, { id: "play", label: "Play" }, { id: "online", label: "Online" }, { id: "puzzles", label: "Puzzles" },
  { id: "analysis", label: "Analysis" }, { id: "openings", label: "Openings" },
  { id: "history", label: "History" }, { id: "statistics", label: "Statistics" }, { id: "settings", label: "Settings" },
];

export default function App() {
  const { page, go, params } = useNav();
  const prefs = usePrefs();
  const toast = useToast();
  const liveOnline = useOnline((s) => !!s.game && isLive(s.game.status));
  useEffect(() => applyPrefs(prefs), []);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem("sidebar.collapsed") === "1"; } catch { return false; } });
  const toggleSidebar = () => setCollapsed((c) => { try { localStorage.setItem("sidebar.collapsed", c ? "0" : "1"); } catch { /* ignore */ } return !c; });

  // The Chess.com window (Online tab) was closed: import recent games through the public API.
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    listen("chesscom-closed", async () => {
      try {
        const cc = (await api.accounts()).find((a) => a.platform === "chesscom");
        if (!cc) { toast.show("Chess.com window closed. Link your Chess.com account in Settings to import games."); return; }
        const r = await api.chesscomSync(cc.username, 1);
        toast.show(r.error ? `Chess.com import: ${r.error}` : r.added ? `Imported ${r.added} new Chess.com game${r.added === 1 ? "" : "s"}` : "No new Chess.com games yet. Try Sync now in Settings in a few minutes.", r.error ? "err" : "ok");
      } catch (e) { toast.show(`Chess.com import failed: ${errText(e)}`, "err"); }
    }).then((f) => { if (gone) f(); else off = f; }).catch(() => {});
    return () => { gone = true; off?.(); };
  }, []);

  // Automatic background sync (only when enabled and an account is linked)
  useEffect(() => {
    if (!prefs.autoSync) return;
    (async () => {
      try {
        const accts = await api.accounts();
        let added = 0;
        for (const a of accts) {
          if (a.last_sync && Date.now() / 1000 - a.last_sync < 6 * 3600) continue;
          const r = a.platform === "lichess" ? await api.lichessSync(a.username, 300) : await api.chesscomSync(a.username, 2);
          added += r.added;
        }
        if (added) toast.show(`Synced ${added} new game${added === 1 ? "" : "s"}`);
      } catch (e) { toast.show(`Sync failed: ${errText(e)}`, "err"); }
    })();
  }, []);

  // Ctrl+1..9, then Ctrl+0 for the tenth page
  useHotkeys({ ...Object.fromEntries(NAV.map((n, i) => [`ctrl+${(i + 1) % 10}`, () => go(n.id)])), "ctrl+b": toggleSidebar });

  const Page = { dashboard: Dashboard, play: Play, online: Online, puzzles: Puzzles, training: Training, analysis: Analysis, openings: Openings, history: History, statistics: Statistics, settings: Settings }[page];
  return (
    <div className={`h-full flex ${prefs.pieceStyle === "line" ? "line-style" : ""}`}>
      <PieceDefs />
      <nav aria-label="Main" className={`${collapsed ? "w-[60px]" : "w-[208px]"} shrink-0 bg-panel border-r border-line flex flex-col p-3 gap-0.5 transition-[width] duration-150`}>
        <div className="flex items-center gap-2.5 px-2 py-2 mb-3">
          <img src="/icon.svg" alt="" className="w-6 h-6 shrink-0" />
          {!collapsed && <span className="font-bold tracking-wide text-[15px] flex-1">ROOK<span className="text-muted">WISE</span></span>}
        </div>
        {NAV.map((n, i) => (
          <Fragment key={n.id}>
            {n.id === "settings" && <div aria-hidden="true" className="flex-1" />}
            <button onClick={() => go(n.id)} title={`${n.label} (Ctrl+${(i + 1) % 10})`} aria-label={n.id === "online" && liveOnline ? "Online (game in progress)" : n.label} aria-current={page === n.id}
              className={`relative flex items-center gap-3 px-2.5 py-2 rounded-md text-[13px] transition-colors active:scale-[0.98] ${page === n.id ? "bg-raised text-fg" : "text-muted hover:text-fg hover:bg-raised/60"}`}>
              <svg className="shrink-0" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[n.id]} /></svg>
              {!collapsed && <span>{n.label}</span>}
              {n.id === "online" && liveOnline && <span aria-hidden="true" className="absolute right-2.5 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-good" />}
            </button>
          </Fragment>
        ))}
        <button onClick={toggleSidebar} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} title={`${collapsed ? "Expand" : "Collapse"} sidebar (Ctrl+B)`}
          className="flex items-center gap-3 px-2.5 py-2 rounded-md text-[13px] text-muted hover:text-fg hover:bg-raised/60 active:scale-[0.98] transition-colors">
          <svg className="shrink-0" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={collapsed ? "M13 6l6 6-6 6M5 6l6 6-6 6" : "M11 6l-6 6 6 6M19 6l-6 6 6 6"} /></svg>
          {!collapsed && <span>Collapse</span>}
        </button>
      </nav>
      <main className="flex-1 min-w-0 h-full overflow-hidden"><Page key={page + JSON.stringify(params ?? "")} /></main>
      <Toaster />
    </div>
  );
}
