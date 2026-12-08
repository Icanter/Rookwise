import { create } from "zustand";

export type Page = "dashboard" | "play" | "online" | "puzzles" | "training" | "analysis" | "openings" | "history" | "statistics" | "settings";
interface Nav {
  page: Page;
  params: any;
  go: (page: Page, params?: any) => void;
}
export const useNav = create<Nav>((set) => ({
  page: "dashboard",
  params: null,
  go: (page, params = null) => set({ page, params }),
}));
