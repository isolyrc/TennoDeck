// Riven cycling helper: what the desktop app reads from the cycle screen (see server/rivenCycle.mjs).
type Rect = { x: number; y: number; width: number; height: number };

export interface CycleStat { tag: string; name: string; shown: string; curse: boolean; dev: number; grade: string; odd?: boolean; weight: number }
export interface CycleCard {
  rect: Rect; title: string | null; mr?: number | null; rerolls?: number | null;
  stats: CycleStat[]; overall: { dev: number; grade: string } | null; score: number; best?: boolean;
  /** True when this is a riven from your inventory snapshot (exact rolls). */
  exact?: boolean;
}
export interface CycleResult {
  at: number; reason: string; ms: number; test?: boolean;
  weapon?: { name: string; slug: string; gameRef?: string; disposition?: number; rivenType?: string } | null;
  rank?: number;
  /** F = the disposition the card numbers imply; exact when learned from your inventory. */
  calibration?: { F: number; exact: boolean; spread: number | null };
  cards: CycleCard[];
  pick?: { reason: string } | null;
}
export interface CycleEvent { type: "result" | "hide"; result?: CycleResult }

export interface RivenCyclePrefs { auto: boolean; hotkey: string; seconds: number }
export const RIVEN_CYCLE_DEFAULTS: RivenCyclePrefs = { auto: true, hotkey: "CommandOrControl+Shift+K", seconds: 60 };

/** Short stat label for tight spaces: "Critical Chance (x2 for Heavy Attacks)" -> "Critical Chance". */
export const shortStat = (name: string) => name.replace(/\s*\(.*\)\s*$/, "");

/** How sure the grades are: exact (inventory), narrowed down, or a first guess. */
export function confidence(r: CycleResult) {
  const c = r.calibration;
  if (!c) return null;
  if (c.exact) return { label: "exact", tip: "Calibrated from your inventory: grades are exact." };
  if (c.spread != null && c.spread < 1.04) return { label: "close", tip: "Calibrated from the rolls seen so far: grades are within about ±2." };
  return { label: "estimate", tip: "First rolls for this weapon: grades are an estimate and get sharper with every cycle (exact after an inventory read)." };
}
