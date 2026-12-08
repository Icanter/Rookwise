import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { useToast } from "../../components/ui";
import { api, errText } from "../../services/tauri";
import { sound } from "../../utils/sound";
import { applyState, fromFull, isLive, turnOf, withPending, type LiveGame, type Side } from "./model";

export interface SeekReq { minutes: number; increment: number; rated: boolean; color: "random" | "white" | "black" }
export type Action = "resign" | "abort" | "draw-yes" | "draw-no";

interface Online {
  conn: "off" | "connecting" | "on" | "error";
  connMsg: string | null;
  seeking: boolean;
  seekMsg: string | null;
  game: LiveGame | null;
  banner: string | null;
  start: () => Promise<void>;
  seek: (req: SeekReq) => Promise<void>;
  cancelSeek: () => Promise<void>;
  move: (uci: string) => Promise<boolean>;
  act: (a: Action) => Promise<void>;
  dismiss: () => void;
}

// Which colour we are in each game comes from the gameStart event; the game stream does not say.
const colors = new Map<string, Side>();
const imported = new Set<string>();
let listening: Promise<void> | null = null;

const toastErr = (e: unknown) => useToast.getState().show(errText(e), "err");
const playMoveSound = (san: string) => (san.includes("#") ? sound.end() : san.includes("+") ? sound.check() : san.includes("x") ? sound.capture() : sound.move());

export const useOnline = create<Online>((set, get) => ({
  conn: "off", connMsg: null, seeking: false, seekMsg: null, game: null, banner: null,

  start: async () => {
    if (get().conn === "on" || get().conn === "connecting") return;
    set({ conn: "connecting", connMsg: null });
    try {
      await attach();
      await invoke("lichess_online_start");
    } catch (e) { set({ conn: "error", connMsg: errText(e) }); }
  },

  seek: async (req) => {
    set({ seekMsg: null });
    await get().start();
    // Lichess asks clients to have the event stream open before seeking, so no gameStart is missed.
    for (let i = 0; i < 50 && get().conn !== "on" && get().conn !== "error"; i++) await new Promise((r) => setTimeout(r, 100));
    if (get().conn === "error") { set({ seekMsg: get().connMsg ?? "Could not connect to Lichess" }); return; }
    set({ seeking: true });
    try { await invoke("lichess_seek", { req }); } catch (e) { set({ seeking: false, seekMsg: errText(e) }); }
  },

  cancelSeek: async () => {
    set({ seeking: false });
    try { await invoke("lichess_seek_cancel"); } catch (e) { toastErr(e); }
  },

  move: async (uci) => {
    const g = get().game;
    if (!g || !isLive(g.status) || g.pending || turnOf(g) !== g.me) return false;
    const p = withPending(g, uci);
    if (!p) return false;
    set({ game: p });
    playMoveSound(p.pending!.san);
    try {
      await invoke("lichess_game_move", { gameId: g.id, uci });
      return true;
    } catch (e) {
      set((s) => (s.game && s.game.id === g.id ? { game: { ...s.game, pending: null } } : {}));
      toastErr(e);
      return false;
    }
  },

  act: async (a) => {
    const g = get().game;
    if (!g) return;
    try { await invoke("lichess_game_action", { gameId: g.id, action: a }); } catch (e) { toastErr(e); }
  },

  dismiss: () => { const g = get().game; if (g && !isLive(g.status)) set({ game: null, banner: null }); },
}));

function attach(): Promise<void> {
  listening ??= (async () => {
    await listen<any>("li-event", (e) => onEvent(e.payload));
    await listen<{ id: string; data: any }>("li-game", (e) => onGame(e.payload.id, e.payload.data));
    await listen<{ stream: string; id: string | null; state: string; message: string | null }>("li-status", (e) => onStatus(e.payload));
  })().catch((e) => { listening = null; throw e; });
  return listening;
}

function onEvent(ev: any) {
  if (ev?.type !== "gameStart") return;
  const g = ev.game;
  // The account stream also reports games started on lichess.org or the phone app. Only follow real-time
  // standard games the Board API can play, and only one at a time.
  if (!g?.gameId || g.variant?.key !== "standard" || g.speed === "correspondence" || g.compat?.board === false) return;
  const cur = useOnline.getState().game;
  if (cur && isLive(cur.status) && cur.id !== g.gameId) return;
  colors.set(g.gameId, g.color === "black" ? "b" : "w");
  useOnline.setState({ seeking: false, seekMsg: null });
  invoke("lichess_game_open", { gameId: g.gameId }).catch(toastErr);
}

function onGame(id: string, data: any) {
  const cur = useOnline.getState().game;
  if (data?.type === "gameFull") {
    const me = colors.get(id);
    if (!me || (cur && isLive(cur.status) && cur.id !== id)) return;
    const g = fromFull(data, me, performance.now());
    if (!g) return;
    useOnline.setState({ game: g, seeking: false, banner: null });
    if (!isLive(g.status)) finish(g);
  } else if (data?.type === "gameState") {
    if (!cur || cur.id !== id) return;
    const g = applyState(cur, data, performance.now());
    useOnline.setState({ game: g });
    // Our own moves already played their sound when we sent them.
    if (g.sans.length > cur.sans.length && !cur.pending) playMoveSound(g.sans[g.sans.length - 1]);
    if (isLive(cur.status) && !isLive(g.status)) { sound.end(); finish(g); }
  } else if (data?.type === "opponentGone") {
    if (cur && cur.id === id) useOnline.setState({ game: { ...cur, gone: !!data.gone } });
  }
}

function onStatus(s: { stream: string; id: string | null; state: string; message: string | null }) {
  const set = useOnline.setState;
  if (s.stream === "events") {
    if (s.state === "open") set({ conn: "on", connMsg: null });
    else if (s.state === "reconnecting") set({ conn: "connecting", connMsg: s.message });
    else if (s.state === "error") set({ conn: "error", connMsg: s.message });
  } else if (s.stream === "seek") {
    if (s.state === "open") set({ seeking: true, seekMsg: null });
    else if (s.state === "closed") set({ seeking: false });
    else if (s.state === "error") set({ seeking: false, seekMsg: s.message });
  } else if (s.stream === "game") {
    if (s.state === "reconnecting") set({ banner: "Connection lost. Reconnecting..." });
    else if (s.state === "open") set({ banner: null });
    else if (s.state === "error") set({ banner: s.message ?? "Lost the connection to this game" });
  }
}

/** Imports the finished game through the normal Lichess sync, so it matches synced games exactly
 *  (clock comments, headers) and can never be saved twice. */
function finish(g: LiveGame) {
  if (imported.has(g.id)) return;
  imported.add(g.id);
  if (g.status === "aborted" || g.status === "noStart") return;
  setTimeout(async () => {
    try {
      const li = (await api.accounts()).find((a) => a.platform === "lichess");
      if (!li) return;
      const r = await api.lichessSync(li.username, 20);
      if (r.added > 0) useToast.getState().show("Game saved to Game History");
    } catch { /* the regular sync picks it up later */ }
  }, 3000);
}
