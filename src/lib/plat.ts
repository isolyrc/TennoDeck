// Platinum earned from trades (kept by the local server) and the balance they lead to.
import { useEffect, useState } from "react";
import type { Snapshot } from "./inventory";
import { local, onLocalEvent } from "./local";
import { useStored } from "./store";

interface PlatItem { name: string; count: number; rank?: number; riven?: boolean }
export interface PlatTrade { at: number; partner: string; in: number; out: number; gave: PlatItem[]; got: PlatItem[] }
export const net = (t: PlatTrade) => t.in - t.out;

export function usePlat() {
  const [trades, setTrades] = useState<PlatTrade[]>();
  useEffect(() => {
    local<{ trades: PlatTrade[] }>("GET", "/local/plat").then((d) => setTrades(d.trades)).catch(() => setTrades((t) => t ?? []));
    return onLocalEvent((type, d) => { if (type === "plat") setTrades((d as { trades: PlatTrade[] }).trades); });
  }, []);
  return trades;
}

/** Platinum when the game was last read, plus the trades since. */
export function balance(snap: Snapshot | null, trades: PlatTrade[]) {
  const p = snap?.data?.player, at = Date.parse(p?.platAt ?? snap?.importedAt ?? "");
  if (p?.plat == null || !Number.isFinite(at)) return null;
  const since = trades.filter((t) => t.at > at);
  return { plat: p.plat + since.reduce((n, t) => n + net(t), 0), at, since: since.length };
}

const midnight = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };
/** Start of the day, or of the week (Monday), in your own time zone. Goes through dates, so clock changes don't shift it. */
export function periodStart(t: number, weekly: boolean, back = 0) {
  const d = midnight(t);
  if (weekly) d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - back * 7); else d.setDate(d.getDate() - back);
  return d.getTime();
}
export interface Bar { from: number; net: number; earned: number; spent: number; trades: number }
/** The last `count` days or weeks, oldest first, empty ones included. */
export function bars(trades: PlatTrade[], now: number, weekly: boolean, count: number): Bar[] {
  return Array.from({ length: count }, (_, i) => {
    const back = count - 1 - i, from = periodStart(now, weekly, back), to = back ? periodStart(now, weekly, back - 1) : Infinity;
    const l = trades.filter((t) => t.at >= from && t.at < to);
    return { from, net: l.reduce((n, t) => n + net(t), 0), earned: l.reduce((n, t) => n + t.in, 0), spent: l.reduce((n, t) => n + t.out, 0), trades: l.length };
  });
}

/** Days to the goal at your recent pace; null until there's a week of history to judge by. */
export function daysLeft(trades: PlatTrade[], plat: number, goal: number, now: number) {
  if (!trades.length) return null;
  const days = Math.min(30, Math.round((periodStart(now, false) - periodStart(trades[0].at, false)) / 86400e3) + 1);
  if (days < 7) return null;
  const from = periodStart(now, false, days - 1), perDay = trades.filter((t) => t.at >= from).reduce((n, t) => n + net(t), 0) / days;
  return perDay > 0 ? { days: Math.ceil((goal - plat) / perDay), perDay } : null;
}

// ---------- minimum trade price ----------
export interface Floor { on: boolean; plat: number }
export const FLOOR_DEFAULT: Floor = { on: false, plat: 30 };
/** One switch for the whole app. `low` is true for a known price under the minimum; items without a price stay. */
export function useFloor() {
  const [f, set] = useStored<Floor>("minPlat", FLOOR_DEFAULT);
  return { ...f, set, low: (price: number | null | undefined) => f.on && price != null && price < f.plat };
}
