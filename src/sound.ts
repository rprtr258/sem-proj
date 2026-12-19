// Short synthesized cues. Start audio only on user input.
let context: AudioContext | undefined;
export let enabled = localStorage.getItem("mo_silent") !== "1";

export function toggleSound(): void {
  enabled = !enabled;
  localStorage.setItem("mo_silent", enabled ? "0" : "1");
  if (enabled) chime(660, 990);
}

export function chime(from: number, to: number, length = 0.1): void {
  if (!enabled || !window.AudioContext) return;
  const ctx = context ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  const now = ctx.currentTime;
  osc.type = "triangle";
  osc.frequency.setValueAtTime(from, now);
  osc.frequency.exponentialRampToValueAtTime(to, now + length);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.063, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.001, now + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + length);
}
