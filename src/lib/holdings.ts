// Market > Investments: things bought to sell later, what they sell for now, and an alert at your price.
import { useEffect } from "react";
import { typical, type Sales } from "./advisor";
import { announce } from "./alerts";
import type { Snapshot } from "./inventory";
import { local } from "./local";
import { getRivenAttributes, getRivenWeapons } from "./market";
import type { PlatTrade } from "./plat";
import { buildRivens, pricesToLoad, rivenValue, type RawRiven } from "./rivens";
import { getStored, setStored, storeReady } from "./store";
import { getJSON } from "./util";

export interface Holding {
  id: string; name: string; qty: number;
  /** Platinum each. */
  buy: number;
  /** When it was added. */
  at: number;
  /** Alert when it sells for this much each; null for no alert. */
  target: number | null;
  slug?: string;
  /** Mod or arcane rank, or a subtype such as a relic's refinement. */
  rank?: number | string;
  /** Set for a riven instead of slug: its ID in your inventory. */
  riven?: string;
  price?: number | null;
  /** Copies sold in the last week behind the price (items only). */
  sold7?: number;
  checked?: number;
  error?: string;
  alerted?: boolean;
}
export interface Sold { id: string; name: string; rank?: number | string; qty: number; buy: number; sold: number; at: number }

export const HOLD_KEY = "holdings", SOLD_KEY = "holdingsSold";
/** The alert starts out at this much profit. */
export const TARGET_GAIN = 0.6;
export const defaultTarget = (buy: number) => Math.ceil(buy * (1 + TARGET_GAIN));

export const profit = (h: Holding) => (h.price == null ? null : (h.price - h.buy) * h.qty);
/** Percent; null without a price or when it cost nothing. */
export const gain = (h: Holding) => (h.price == null || !h.buy ? null : ((h.price - h.buy) / h.buy) * 100);
export const reached = (h: Holding) => h.target != null && h.price != null && h.price >= h.target;

/** Compares like with like: things without a price stay out of all three. */
export function totals(list: Holding[]) {
  const known = list.filter((h) => h.price != null);
  const paid = known.reduce((n, h) => n + h.buy * h.qty, 0), worth = known.reduce((n, h) => n + h.price! * h.qty, 0);
  return { paid, worth, profit: worth - paid, pct: paid ? ((worth - paid) / paid) * 100 : null, unpriced: list.length - known.length };
}

const change = (fn: (l: Holding[]) => Holding[]) => setStored<Holding[]>(HOLD_KEY, (l = []) => fn(l));
export const patchHolding = (id: string, p: Partial<Holding>) => change((l) => l.map((h) => (h.id === id ? { ...h, ...p } : h)));
export const removeHolding = (id: string) => change((l) => l.filter((h) => h.id !== id));
export function addHolding(h: Omit<Holding, "id" | "at">) {
  const row = { ...h, id: crypto.randomUUID(), at: Date.now() };
  change((l) => [...l, row]);
  void checkHolding(row.id);
}
export function sellHolding(h: Holding, qty: number, sold: number) {
  const n = Math.min(h.qty, qty);
  setStored<Sold[]>(SOLD_KEY, (l = []) => [...l, { id: crypto.randomUUID(), name: h.name, ...(h.rank != null && { rank: h.rank }), qty: n, buy: h.buy, sold, at: Date.now() }]);
  if (n < h.qty) patchHolding(h.id, { qty: h.qty - n }); else removeHolding(h.id);
}

/** Things bought in the game lately, one kind per trade, so what each cost is certain. Newest first. */
export const recentBuys = (trades: PlatTrade[], now: number) => trades
  .filter((t) => t.out > 0 && !t.in && !t.gave.length && t.got.length === 1 && !t.got[0].riven && now - t.at < 30 * 86400e3)
  .map((t) => ({ at: t.at, name: t.got[0].name, rank: t.got[0].rank, qty: t.got[0].count, buy: Math.round((t.out / t.got[0].count) * 10) / 10 })).reverse();

// ---------- prices ----------
const fresh = (h: Holding) => (h.riven ? 24 : 6) * 3600e3;
export const isDue = (h: Holding, now: number) => !h.checked || now - h.checked > fresh(h);

async function itemPrice(h: Holding) {
  const r = await getJSON<Record<string, Sales>>(`/api/market-stats/${h.slug}`), s = r[h.rank ?? 0];
  return { price: typical(s) ?? null, sold7: s?.v7 ?? 0 };
}
async function rivenPrice(h: Holding) {
  const [snap, weapons, attrs] = await Promise.all([local<Snapshot>("GET", "/local/inventory"), getRivenWeapons(), getRivenAttributes()]);
  const raw = ((snap.data?.rivens ?? []) as RawRiven[]).filter((r) => r[8] === h.riven);
  const [r] = buildRivens(raw, weapons, attrs, {});
  if (!r) throw new Error("not in your inventory any more");
  for (const load of pricesToLoad([r])) await load();
  return { price: rivenValue(r)?.plat ?? null };
}

/** Looks one up, and tells you once when it reaches your price. */
export async function checkHolding(id: string) {
  const h = getStored<Holding[]>(HOLD_KEY)?.find((x) => x.id === id);
  if (!h) return true;
  try {
    const got = await (h.riven ? rivenPrice(h) : itemPrice(h));
    const cur = getStored<Holding[]>(HOLD_KEY)?.find((x) => x.id === id); // it may have been edited or sold meanwhile
    if (!cur) return true;
    const next = { ...cur, ...got }, hit = reached(next);
    patchHolding(id, { ...got, checked: Date.now(), error: undefined, alerted: hit });
    if (hit && !cur.alerted) {
      const g = gain(next);
      await announce(`${next.name} reached your price`, `Sells for about ${next.price}p, you paid ${next.buy}p${g != null ? ` (+${Math.round(g)}%)` : ""}.`, `hold-${id}`).catch(() => {});
    }
    return true;
  } catch (e) {
    patchHolding(id, { error: (e as Error).message });
    return false;
  }
}

/** Mount once in App: one lookup a minute at most, and only for prices that got old. */
export function useHoldingsWatcher() {
  useEffect(() => {
    let wait = 0, busy = false;
    const tick = async () => {
      await storeReady();
      const now = Date.now();
      if (busy || now < wait) return;
      const due = (getStored<Holding[]>(HOLD_KEY) ?? []).filter((h) => isDue(h, now)).sort((a, b) => Number(!!a.error) - Number(!!b.error) || (a.checked ?? 0) - (b.checked ?? 0))[0];
      if (!due) return;
      busy = true;
      if (!(await checkHolding(due.id))) wait = Date.now() + 30 * 60e3; // trouble: leave the site alone for a while
      busy = false;
    };
    const first = setTimeout(tick, 8000), t = setInterval(tick, 60e3);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);
}
