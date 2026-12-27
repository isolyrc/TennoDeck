export interface RelicSlot {
  rect: { x: number; y: number; width: number; height: number };
  name: string | null;
  text?: string;
  slug?: string | null;
  plat?: number | null;
  ducats?: number | null;
  owned?: number | null;
  vaulted?: boolean;
  score?: number;
}
export interface RelicResult { at: number; reason: string; n: number; partial?: boolean; test?: boolean; ms: number; slots: RelicSlot[] }
export interface RelicEvent { type: "result" | "hide"; result?: RelicResult }

/** Index of the slot with the highest value of `pick`, or -1 if there's no clear winner. */
export function bestIndex(slots: RelicSlot[], pick: (s: RelicSlot) => number | null | undefined) {
  let best = -1, bestV = -Infinity, ties = 0;
  slots.forEach((s, i) => {
    const v = pick(s);
    if (v == null) return;
    if (v > bestV) { bestV = v; best = i; ties = 0; } else if (v === bestV) ties++;
  });
  return ties ? -1 : best;
}

export interface RelicPrefs { auto: boolean; instant: boolean; hotkey: string; uiScale: number; seconds: number; saveScreenshot: boolean; displayId: number | null }
export const RELIC_DEFAULTS: RelicPrefs = { auto: true, instant: true, hotkey: "CommandOrControl+Shift+R", uiScale: 100, seconds: 15, saveScreenshot: false, displayId: null };
