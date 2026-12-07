import { usePrefs } from "../stores/prefs";
let ctx: AudioContext | null = null;
function tone(freq: number, dur: number, vol = 0.08, type: OscillatorType = "triangle") {
  if (!usePrefs.getState().sound) return;
  try {
    ctx ??= new AudioContext();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    o.connect(g).connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + dur);
  } catch { /* audio unavailable */ }
}
export const sound = {
  move: () => tone(300, 0.07),
  capture: () => { tone(200, 0.1, 0.12); tone(120, 0.12, 0.08); },
  check: () => tone(520, 0.14, 0.1, "square"),
  end: () => { tone(392, 0.25); setTimeout(() => tone(262, 0.4), 160); },
};
