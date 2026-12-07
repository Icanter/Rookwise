import { useEffect } from "react";
import { PieceDefs } from "./features/chess/pieces";
import { applyPrefs, usePrefs } from "./stores/prefs";
import { useNav, type Page } from "./stores/nav";
import { Toaster, useHotkeys, useToast } from "./components/ui";
import { api, errText } from "./services/tauri";
import Dashboard from "./pages/Dashboard";
import Play from "./pages/Play";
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
  puzzles: "M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10c1 1 1 2 1 3h6c0-1 0-2 1-3a6 6 0 0 0-4-10z",
  training: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  analysis: "M3 17l5-6 4 3 8-9M3 21h18",
  openings: "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5",
  history: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  statistics: "M5 20V11M12 20V4M19 20v-6",
  settings: "M4 8h10M18 8h2M4 16h2M10 16h10M16 5v6M8 13v6",
};
const NAV: { id: Page; label: string }[] = [
  { id: "dashboard", label: "Dashboard" }, { id: "play", label: "Play" }, { id: "puzzles", label: "Puzzles" },
  { id: "training", label: "Training" }, { id: "analysis", label: "Analysis" }, { id: "openings", label: "Openings" },
  { id: "history", label: "Game History" }, { id: "statistics", label: "Statistics" }, { id: "settings", label: "Settings" },
];

export default function App() {
  const { page, go, params } = useNav();
  const prefs = usePrefs();
  const toast = useToast();
  useEffect(() => applyPrefs(prefs), []);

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

  useHotkeys(Object.fromEntries(NAV.map((n, i) => [`ctrl+${i + 1}`, () => go(n.id)])));

  const Page = { dashboard: Dashboard, play: Play, puzzles: Puzzles, training: Training, analysis: Analysis, openings: Openings, history: History, statistics: Statistics, settings: Settings }[page];
  return (
    <div className={`h-full flex ${prefs.pieceStyle === "line" ? "line-style" : ""}`}>
      <PieceDefs />
      <nav aria-label="Main" className="w-[72px] shrink-0 bg-panel border-r border-line flex flex-col items-center py-3 gap-1">
        <img src="/icon.svg" alt="ROOKWISE" className="w-9 h-9 mb-3" />
        {NAV.map((n, i) => (
          <button key={n.id} onClick={() => go(n.id)} title={`${n.label} (Ctrl+${i + 1})`} aria-label={n.label} aria-current={page === n.id}
            className={`w-14 py-2 rounded-lg flex flex-col items-center gap-0.5 text-[10px] ${page === n.id ? "bg-raised text-accent" : "text-muted hover:text-fg hover:bg-raised"}`}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[n.id]} /></svg>
            {n.label.replace("Game ", "")}
          </button>
        ))}
      </nav>
      <main className="flex-1 min-w-0 h-full overflow-hidden"><Page key={page + JSON.stringify(params ?? "")} /></main>
      <Toaster />
    </div>
  );
}
