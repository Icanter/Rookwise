import { invoke } from "@tauri-apps/api/core";

export interface NewGame {
  source: string; external_id: string | null; pgn: string; white: string; black: string; result: string;
  played_at: number; time_class: string; time_control: string; opening: string; eco: string;
  white_elo: number | null; black_elo: number | null; user_color: "white" | "black" | null;
}
export interface GameRow {
  id: number; source: string; white: string; black: string; result: string; played_at: number;
  time_class: string; time_control: string; opening: string; eco: string;
  white_elo: number | null; black_elo: number | null; user_color: "white" | "black" | null;
  has_analysis: boolean; acc_white: number | null; acc_black: number | null;
  pgn: string | null; analysis_json: string | null;
}
export interface GameFilter {
  q?: string; source?: string; time_class?: string; outcome?: string; with_pgn?: boolean;
  with_analysis?: boolean; only_analyzed?: boolean; limit?: number; offset?: number;
}
export interface Account { platform: "lichess" | "chesscom"; username: string; last_sync: number | null; last_error: string | null }
export interface SyncReport { platform: string; fetched: number; added: number; duplicates: number; rate_limited: boolean; error: string | null }

export const api = {
  saveGame: (game: NewGame) => invoke<boolean>("save_game", { game }),
  importPgn: (text: string, user?: string) => invoke<{ games: number; added: number; duplicates: number }>("import_pgn", { text, user }),
  listGames: (filter: GameFilter = {}) => invoke<GameRow[]>("list_games", { filter }),
  deleteGame: (id: number) => invoke<void>("delete_game", { id }),
  saveAnalysis: (id: number, json: string, accWhite: number, accBlack: number) => invoke<void>("save_analysis", { id, json, accWhite, accBlack }),
  kvGet: async <T,>(key: string, fallback: T): Promise<T> => {
    const v = await invoke<string | null>("kv_get", { key });
    try { return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
  },
  kvSet: (key: string, value: unknown) => invoke<void>("kv_set", { key, value: JSON.stringify(value) }),
  accounts: () => invoke<Account[]>("accounts_list"),
  linkAccount: (platform: string, username: string) => invoke<void>("account_link", { platform, username }),
  unlinkAccount: (platform: string) => invoke<void>("account_unlink", { platform }),
  chesscomProfile: (username: string) => invoke<any>("chesscom_profile", { username }),
  chesscomSync: (username: string, months: number) => invoke<SyncReport>("chesscom_sync", { username, months }),
  lichessProfile: (username: string) => invoke<any>("lichess_profile", { username }),
  lichessSync: (username: string, max: number) => invoke<SyncReport>("lichess_sync", { username, max }),
  lichessLogin: () => invoke<string>("lichess_login"),
  lichessLogout: () => invoke<void>("lichess_logout"),
  lichessTokenPresent: () => invoke<boolean>("lichess_token_present"),
  coachKeySet: (key: string) => invoke<void>("coach_key_set", { key }),
  coachKeyClear: () => invoke<void>("coach_key_clear"),
  coachKeyStatus: () => invoke<boolean>("coach_key_status"),
  coachAsk: (system: string, prompt: string) => invoke<string>("coach_ask", { system, prompt }),
  coachFree: (system: string, prompt: string) => invoke<string>("coach_free", { system, prompt }),
  backupCreate: () => invoke<string>("backup_create"),
  backupList: () => invoke<string[]>("backup_list"),
  backupRestore: (name: string) => invoke<void>("backup_restore", { name }),
  dataDir: () => invoke<string>("data_dir"),
  chesscomOpen: () => invoke<void>("chesscom_open"),
  chromeDetect: () => invoke<string | null>("chrome_detect"),
  chromeOpen: () => invoke<void>("chrome_open"),
  chromeState: () => invoke<{ running: boolean; window: { x: number; y: number; w: number; h: number; cx: number; cy: number; cw: number; ch: number } | null }>("chrome_state"),
  chromeClip: (board: { x: number; y: number; w: number; h: number }) => invoke<unknown>("chrome_clip", { board }),
  chromeUnclip: () => invoke<void>("chrome_unclip"),
  chromePlace: (x: number, y: number, w: number, h: number) => invoke<void>("chrome_place", { x, y, w, h }),
  chromeTopmost: (on: boolean) => invoke<void>("chrome_topmost", { on }),
  chromeClose: () => invoke<void>("chrome_close"),
};

export const errText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));
