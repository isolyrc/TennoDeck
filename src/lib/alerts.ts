// Whisper alerts: a chime you can hear over music, plus a desktop notification.
import { useEffect } from "react";
import { local, onLocalEvent, type Whisper } from "./local";
import { getStored, storeReady } from "./store";

export interface AlertPrefs { whisper: boolean; sound: boolean; volume: number; tone: "chime" | "alarm" | "soft" }
export const ALERT_DEFAULTS: AlertPrefs = { whisper: true, sound: true, volume: 0.8, tone: "chime" };
export const isDesktopApp = navigator.userAgent.includes("Electron");

let ctx: AudioContext | null = null;
export function playTone(tone: AlertPrefs["tone"], volume: number) {
  ctx ??= new AudioContext();
  const notes: Record<AlertPrefs["tone"], [number, number][]> = {
    chime: [[880, 0], [1175, 0.14], [1568, 0.28]],
    alarm: [[988, 0], [740, 0.16], [988, 0.32], [740, 0.48], [988, 0.64]],
    soft: [[523, 0], [659, 0.2]],
  };
  const now = ctx.currentTime;
  for (const [freq, at] of notes[tone]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = tone === "alarm" ? "square" : "sine";
    osc.frequency.value = freq;
    const peak = Math.max(0.0001, volume * (tone === "alarm" ? 0.25 : 0.6));
    gain.gain.setValueAtTime(0.0001, now + at);
    gain.gain.exponentialRampToValueAtTime(peak, now + at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.45);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + at);
    osc.stop(now + at + 0.5);
  }
}

/** A sound and a notification, following your alert settings. */
export async function announce(title: string, body: string, tag: string) {
  const prefs = { ...ALERT_DEFAULTS, ...getStored<Partial<AlertPrefs>>("alerts") };
  if (prefs.sound) playTone(prefs.tone, prefs.volume);
  if (isDesktopApp) await local("POST", "/local/notify", { title, body });
  else if ("Notification" in window && Notification.permission === "granted") new Notification(title, { body, tag });
}

/** Mount once in App. */
export function useWhisperAlerts() {
  useEffect(() => onLocalEvent(async (type, data) => {
    if (type !== "whisper") return;
    await storeReady();
    const prefs = { ...ALERT_DEFAULTS, ...getStored<Partial<AlertPrefs>>("alerts") };
    if (!prefs.whisper) return;
    const w = data as Whisper;
    if (prefs.sound) playTone(prefs.tone, prefs.volume);
    // The desktop app shows a native Windows notification from the main process instead.
    if (!isDesktopApp && "Notification" in window && Notification.permission === "granted") {
      new Notification(`Whisper from ${w.from}`, { body: "Someone messaged you in Warframe.", tag: "whisper" });
    }
  }), []);
}
