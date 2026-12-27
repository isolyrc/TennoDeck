// What to do with spare parts, arcanes and Endo: the sums behind the Inventory advice.
import { useEffect, useState } from "react";
import type { Entry } from "./inventory";
import type { MarketItem } from "./market";
import { getStored, setStored } from "./store";
import { getJSON } from "./util";

// ---------- what items really sell for ----------
/** p = typical price paid, v = copies sold, over 48 hours and over 7 days. */
export interface Sales { p48: number | null; v48: number; p7: number | null; v7: number }
type SalesCache = Record<string, { at: number; r: Record<string, Sales> }>;
const SALES_TTL = 24 * 3600e3;

/** undefined = not looked up yet, null = looked up but nothing sold lately. */
export function salesOf(slug: string, rank: number | string): Sales | null | undefined {
  const hit = getStored<SalesCache>("salesCache")?.[slug];
  return hit && Date.now() - hit.at < SALES_TTL ? hit.r[rank] ?? null : undefined;
}
/** The last two days, or the week when only a few sold (one odd trade would skew it). */
export const typical = (s: Sales | null | undefined) => (!s ? null : s.v48 >= 3 ? s.p48 : s.p7 ?? s.p48);

// One scan at a time for the whole app, so it carries on (and can be stopped) when you switch tabs.
interface Scan { progress: { done: number; total: number } | null; error?: string }
let scan: Scan = { progress: null };
let cancelled = false;
const watchers = new Set<() => void>();
const setScan = (v: Scan) => { scan = v; watchers.forEach((w) => w()); };
const missing = (slugs: string[]) => [...new Set(slugs)].filter((s) => salesOf(s, 0) === undefined);

/** Looks sales up one item at a time (the local server keeps to warframe.market's limit). */
async function startScan(slugs: string[]) {
  if (scan.progress) return;
  const todo = missing(slugs);
  cancelled = false;
  setScan({ progress: { done: 0, total: todo.length } });
  let failed = 0, error: string | undefined;
  for (let i = 0; i < todo.length && !cancelled; i++) {
    try {
      const r = await getJSON<Record<string, Sales>>(`/api/market-stats/${todo[i]}`);
      setStored<SalesCache>("salesCache", (c = {}) => ({ ...c, [todo[i]]: { at: Date.now(), r } }));
      failed = 0;
    } catch (e) {
      const msg = (e as Error).message;
      // Don't keep asking a site that says no.
      if (/refusing/.test(msg) || ++failed >= 3) { error = `Stopped early: ${msg}`; break; }
    }
    setScan({ progress: { done: i + 1, total: todo.length } });
  }
  setScan({ progress: null, error });
}

export function useSalesScan() {
  const [, force] = useState(0);
  useEffect(() => {
    const w = () => force((n) => n + 1);
    watchers.add(w);
    return () => void watchers.delete(w);
  }, []);
  return { ...scan, missing, start: startScan, stop: () => { cancelled = true; } };
}

// ---------- static data ----------
export interface Pack { n: string; cost: number; drops: Record<string, number> }
export interface AdvisorData { packs: Pack[]; vosfor: Record<string, number>; rarity: Record<string, string> }
let dataP: Promise<AdvisorData> | null = null;
export const getAdvisorData = () => (dataP ??= getJSON<AdvisorData>("/data/advisor.json").catch((e) => { dataP = null; throw e; }));

// ---------- ducats or platinum ----------
export type DucatAdvice = "sell" | "baro";
/** Ducats per platinum: a high number means the part is worth more to Baro than to a buyer. */
export const ducatsPerPlat = (ducats: number | undefined, price: number | null | undefined) => (ducats && price ? ducats / price : null);
export const ducatAdvice = (dp: number, limit: number): DucatAdvice => (dp > limit ? "baro" : "sell");

// ---------- arcanes and Vosfor ----------
/** Unranked copies that went into an arcane of this rank (rank 5 = 21). */
export const copiesIn = (rank: number) => ((rank + 1) * (rank + 2)) / 2;
/** Sales in 48 hours at which an arcane counts fully in the "sells fast" value. */
export const FAST_SALES = 20;
const FAST_SALES_R5 = 5;
/** 1 for something that sells fast, less for slow sellers. */
const sells = (s: Sales | null | undefined, fast: number) => Math.min(1, (s?.v48 ?? 0) / fast);

export interface PackValue { pack: Pack; raw: number; fast: number; unknown: number; top: { name: string; plat: number }[] }
/** Average platinum in one pack. `fast` counts slow sellers for less (half the sales, half the value). */
export function packValue(pack: Pack, byRef: Map<string, MarketItem>, sales = salesOf): PackValue {
  let raw = 0, fast = 0, unknown = 0;
  const top: { name: string; plat: number }[] = [];
  for (const [u, n] of Object.entries(pack.drops)) {
    const item = byRef.get(u);
    const s = item ? sales(item.slug, 0) : null;
    if (s === undefined) { unknown++; continue; }
    const p = typical(s);
    if (!item || p == null) continue;
    raw += n * p;
    fast += n * p * sells(s, FAST_SALES);
    top.push({ name: item.i18n.en.name, plat: n * p });
  }
  return { pack, raw, fast, unknown, top: top.sort((a, b) => b.plat - a.plat).slice(0, 3) };
}

export type ArcaneAdvice = "Sell R5" | "Sell R0" | "Dissolve";
export interface ArcaneRow {
  u: string; name: string; wfm?: MarketItem;
  unranked: number;
  ranked: { rank: number; count: number }[];
  /** Copies towards one more rank 5: everything below rank 5, in unranked copies. */
  copies: number;
  vosfor: number;
  r0: Sales | null | undefined; r5: Sales | null | undefined;
  p0: number | null; p5: number | null;
  /** What the Vosfor from one unranked copy is worth in packs. */
  dissolve: number | null;
  /** Extra platinum from selling one rank 5 instead of 21 unranked. */
  bonus: number | null;
  advice: ArcaneAdvice | null;
}

/** One line per arcane you own, whatever its ranks. platPerVosfor: null until the packs are priced. */
export function arcaneRows(entries: Entry[], data: AdvisorData, platPerVosfor: number | null, sales = salesOf): ArcaneRow[] {
  const by = new Map<string, ArcaneRow>();
  for (const e of entries) {
    if (e.cat !== "Arcanes") continue;
    let r = by.get(e.u);
    if (!r) by.set(e.u, r = { u: e.u, name: e.name, wfm: e.wfm, unranked: 0, ranked: [], copies: 0, vosfor: data.vosfor[e.u] ?? 0, r0: undefined, r5: undefined, p0: null, p5: null, dissolve: null, bonus: null, advice: null });
    const rank = e.rank ?? 0, max = e.wfm?.maxRank ?? 5;
    if (rank === 0) r.unranked += e.count; else r.ranked.push({ rank, count: e.count });
    if (rank < max) r.copies += e.count * copiesIn(rank);
  }
  for (const r of by.values()) {
    r.ranked.sort((a, b) => b.rank - a.rank);
    if (r.wfm) {
      const max = r.wfm.maxRank ?? 5;
      r.r0 = sales(r.wfm.slug, 0); r.r5 = sales(r.wfm.slug, max);
      r.p0 = typical(r.r0); r.p5 = typical(r.r5);
      if (r.p0 != null && r.p5 != null) r.bonus = r.p5 - copiesIn(max) * r.p0;
      if (platPerVosfor != null) r.dissolve = r.vosfor * platPerVosfor;
      if (r.unranked > 0 && r.r0 !== undefined && r.dissolve != null) {
        const options: [ArcaneAdvice, number][] = [["Sell R0", (r.p0 ?? 0) * sells(r.r0, FAST_SALES)], ["Dissolve", r.dissolve]];
        if (r.copies >= copiesIn(max) && r.p5 != null) options.push(["Sell R5", (r.p5 / copiesIn(max)) * sells(r.r5, FAST_SALES_R5)]);
        const best = options.sort((a, b) => b[1] - a[1])[0];
        r.advice = best[1] > 0 ? best[0] : null;
      }
    }
  }
  return [...by.values()];
}

// ---------- Endo into rank 10 mods ----------
const ENDO_STEP: Record<string, number> = { COMMON: 10, UNCOMMON: 20, RARE: 30, LEGENDARY: 40 };
/** Endo from unranked to rank 10 (rare 30,690, legendary 40,920). */
export const endoToMax = (rarity: string) => (ENDO_STEP[rarity] ?? 30) * 1023;
/** Credits for the same (legendary 1,976,436). */
export const creditsToMax = (rarity: string) => ((ENDO_STEP[rarity] ?? 30) / 10) * 483 * 1023;

export interface Flip {
  item: MarketItem; rarity: string; endo: number; credits: number;
  p0: number | null; p10: number | null; sold: number;
  profit: number | null; per1k: number | null;
  owned: number; ownedMaxed: number;
}
export const flipMods = (items: MarketItem[]) => items.filter((i) => i.maxRank === 10 && i.tags?.includes("mod"));
const TAG_RARITY = ["legendary", "rare", "uncommon", "common"];

export function flips(items: MarketItem[], data: AdvisorData, entries: Entry[], sales = salesOf): Flip[] {
  const owned = new Map<string, { r0: number; max: number }>();
  for (const e of entries) if (e.cat === "Mods") {
    const o = owned.get(e.u) ?? { r0: 0, max: 0 };
    if (e.rank === 0) o.r0 += e.count;
    if (e.rank === 10) o.max += e.count;
    owned.set(e.u, o);
  }
  return flipMods(items).map((item) => {
    const rarity = data.rarity[item.gameRef ?? ""] ?? (TAG_RARITY.find((t) => item.tags?.includes(t)) ?? "rare").toUpperCase();
    const endo = endoToMax(rarity);
    const s10 = sales(item.slug, 10);
    const p0 = typical(sales(item.slug, 0)), p10 = typical(s10);
    const profit = p0 != null && p10 != null ? p10 - p0 : null;
    const o = owned.get(item.gameRef ?? "");
    return { item, rarity, endo, credits: creditsToMax(rarity), p0, p10, sold: s10?.v48 ?? 0, profit, per1k: profit == null ? null : profit / (endo / 1000), owned: o?.r0 ?? 0, ownedMaxed: o?.max ?? 0 };
  });
}

/** Spends an Endo balance on the best flips first, taking at most a quarter of what sells in two days of each mod. */
export function endoPlan(list: Flip[], endo: number) {
  let left = endo, plat = 0;
  const picks: { f: Flip; n: number }[] = [];
  for (const f of [...list].filter((x) => (x.profit ?? 0) > 0).sort((a, b) => b.per1k! - a.per1k!)) {
    const n = Math.min(Math.floor(left / f.endo), Math.max(1, Math.floor(f.sold / 4)));
    if (n < 1) continue;
    picks.push({ f, n });
    left -= n * f.endo;
    plat += n * f.profit!;
  }
  return { picks, plat, left };
}
