export const fmtDate = (s: number) => (s ? new Date(s * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "-");
export const fmtAgo = (s: number | null) => {
  if (!s) return "never";
  const d = Math.floor(Date.now() / 1000 - s);
  if (d < 90) return "just now";
  if (d < 5400) return `${Math.round(d / 60)} min ago`;
  if (d < 129600) return `${Math.round(d / 3600)} h ago`;
  return `${Math.round(d / 86400)} d ago`;
};
export const fmtClock = (ms: number) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(t / 60), s = t % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
};
export function downloadText(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export const copy = (t: string) => navigator.clipboard?.writeText(t).catch(() => {});
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const dayNumber = () => Math.floor(Date.now() / 86400000);
