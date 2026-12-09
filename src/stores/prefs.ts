import { create } from "zustand";

export type PanelId = "eval" | "lines" | "moves" | "explorer" | "coach";
export interface Prefs {
  theme: "dark" | "light";
  boardLight: string;
  boardDark: string;
  accent: string;
  pieceStyle: "solid" | "line";
  boardSize: number; // percent of available space
  coords: boolean;
  legalDots: boolean;
  animations: boolean;
  sound: boolean;
  engineLevel: string;
  enginePath: string;
  autoSync: boolean;
  /** free keyless AI for move explanations (Analysis > Why?) */
  freeAi: boolean;
  panels: { id: PanelId; on: boolean }[];
  boardSide: "left" | "right";
}

export const BOARD_THEMES = [
  { id: "slate", name: "Slate", light: "#C9D3E0", dark: "#6B7F99" },
  { id: "walnut", name: "Walnut", light: "#E8D5B5", dark: "#A27B5C" },
  { id: "moss", name: "Moss", light: "#E4EAD2", dark: "#6F8F5B" },
  { id: "ink", name: "Ink", light: "#9AA5B4", dark: "#3B4656" },
];

export const LEVELS = [
  { id: "beginner", name: "Beginner (~800)", opts: [["UCI_LimitStrength", "false"], ["Skill Level", "0"]], ms: 250 },
  { id: "casual", name: "Casual (~1100)", opts: [["UCI_LimitStrength", "false"], ["Skill Level", "4"]], ms: 350 },
  { id: "1400", name: "Club 1400", opts: [["UCI_LimitStrength", "true"], ["UCI_Elo", "1400"]], ms: 500 },
  { id: "1700", name: "Club 1700", opts: [["UCI_LimitStrength", "true"], ["UCI_Elo", "1700"]], ms: 600 },
  { id: "2000", name: "Expert 2000", opts: [["UCI_LimitStrength", "true"], ["UCI_Elo", "2000"]], ms: 800 },
  { id: "2400", name: "Master 2400", opts: [["UCI_LimitStrength", "true"], ["UCI_Elo", "2400"]], ms: 1000 },
  { id: "max", name: "Full strength", opts: [["UCI_LimitStrength", "false"], ["Skill Level", "20"]], ms: 1500 },
] as const;

export const DEFAULTS: Prefs = {
  theme: "dark",
  boardLight: "#C9D3E0",
  boardDark: "#6B7F99",
  accent: "",
  pieceStyle: "solid",
  boardSize: 100,
  coords: true,
  legalDots: true,
  animations: true,
  sound: true,
  engineLevel: "1700",
  enginePath: "",
  autoSync: true,
  freeAi: true,
  panels: [
    { id: "eval", on: true },
    { id: "lines", on: true },
    { id: "moves", on: true },
    { id: "coach", on: true },
    { id: "explorer", on: true },
  ],
  boardSide: "left",
};

const KEY = "rookwise.prefs.v1";
function load(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
    const merged = { ...DEFAULTS, ...raw } as Prefs;
    const ids = merged.panels.map((p) => p.id);
    for (const p of DEFAULTS.panels) if (!ids.includes(p.id)) merged.panels.push(p);
    return merged;
  } catch {
    return DEFAULTS;
  }
}

export function applyPrefs(p: Prefs) {
  const r = document.documentElement;
  r.dataset.theme = p.theme;
  if (/^#[0-9a-f]{6}$/i.test(p.accent)) {
    const n = parseInt(p.accent.slice(1), 16);
    r.style.setProperty("--accent", `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`);
  } else r.style.removeProperty("--accent");
}

interface Store extends Prefs {
  set: (patch: Partial<Prefs>) => void;
  reset: () => void;
}
export const usePrefs = create<Store>((set, get) => ({
  ...load(),
  set: (patch) => {
    set(patch);
    const { set: _s, reset: _r, ...rest } = get();
    localStorage.setItem(KEY, JSON.stringify(rest));
    applyPrefs(rest as Prefs);
  },
  reset: () => {
    localStorage.removeItem(KEY);
    set({ ...DEFAULTS });
    applyPrefs(DEFAULTS);
  },
}));

export function levelById(id: string) {
  return LEVELS.find((l) => l.id === id) ?? LEVELS[3];
}
