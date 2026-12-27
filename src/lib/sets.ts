// Prime sets from the parts you own: complete ones, and ones where buying one or two parts finishes the set.
import { useEffect, useState } from "react";
import { salesOf, typical } from "./advisor";
import type { Entry, PrimeSet } from "./inventory";
import { getTopOrders, type MarketItem, type MarketOrder } from "./market";

export interface SetPart { item: MarketItem; need: number; have: number }
export interface SetRow { u: string; name: string; set?: MarketItem; complete: number; parts: SetPart[]; /** false for the Kavasa collar, which gives no mastery */ mastery: boolean }

// A set on warframe.market, but not a weapon or frame, so it's missing from the game's prime list.
const COLLAR = "/Lotus/Types/Recipes/Kubrow/Collars/PrimeKubrowCollarA";
const KAVASA: PrimeSet = {
  u: "/Lotus/Upgrades/Skins/Kubrows/Collars/PrimeKubrowCollarA", n: "Kavasa Prime Collar",
  parts: ["Blueprint", "BandComponent", "BuckleComponent"].map((x) => ({ u: COLLAR + x, c: 1 })),
};

/** Every prime set you own at least one part of. */
export function setRows(entries: Entry[], items: MarketItem[], sets: PrimeSet[]): SetRow[] {
  const byRef = new Map(items.filter((i) => i.gameRef).map((i) => [i.gameRef!, i]));
  const owned = new Map<string, number>();
  for (const e of entries) if (e.wfm && e.cat === "Prime parts") owned.set(e.wfm.slug, (owned.get(e.wfm.slug) ?? 0) + e.count);
  const out: SetRow[] = [];
  for (const s of [...sets, KAVASA]) {
    const parts = s.parts
      .map((p) => ({ item: byRef.get(p.u) ?? byRef.get(p.u.replace(/Component$/, "Blueprint")) ?? byRef.get(`${p.u}Blueprint`), need: p.c }))
      // Twin pistols are built from two finished pistols, which can't be traded and aren't in the market's set.
      .filter((p): p is { item: MarketItem; need: number } => !!p.item && !p.item.tags?.includes("set"))
      .map((p) => ({ ...p, have: owned.get(p.item.slug) ?? 0 }));
    if (!parts.some((p) => p.have > 0)) continue;
    out.push({ u: s.u, name: s.n, set: byRef.get(s.u), complete: Math.min(...parts.map((p) => Math.floor(p.have / p.need))), parts, mastery: s !== KAVASA });
  }
  return out;
}

/** A part to buy: n copies, for `cost` platinum together. */
export interface Missing { item: MarketItem; n: number; cost: number | null; live: boolean; /** Sellers were checked and there aren't enough online. */ noSeller: boolean }
export interface NearSet {
  row: SetRow; set: MarketItem; missing: Missing[];
  /** Copies still to buy (1 or 2). */
  short: number;
  /** How many sets you could finish this way, buying the same parts for each. */
  times: number;
  setPrice: number | null; setSold: number;
  /** What the parts you already have would sell for one by one. */
  parts: number | null;
  /** Price of everything missing: the cheapest sellers online, or what it typically sells for. */
  cost: number | null; live: boolean;
  /** Set price minus the missing parts. */
  left: number | null;
  /** What finishing the set earns on top of selling your parts one by one. */
  extra: number | null;
  /** Sales not loaded yet. */
  unknown: boolean;
}

/** The cheapest n copies on offer, or null when there aren't that many online. */
function cheapest(sell: MarketOrder[], n: number) {
  let plat = 0;
  for (const o of [...sell].sort((a, b) => a.platinum - b.platinum)) {
    const take = Math.min(n, o.quantity || 1);
    plat += take * o.platinum;
    if (!(n -= take)) return plat;
  }
  return null;
}

/** Sets that need one part more (or up to `max`), counting only what complete sets leave over. */
export function nearSets(rows: SetRow[], max = 1, sales = salesOf, live = liveOf): NearSet[] {
  const out: NearSet[] = [];
  for (const row of rows) {
    if (!row.set) continue;
    const spare = row.parts.map((p) => ({ ...p, have: p.have - row.complete * p.need }));
    const lack = spare.filter((p) => p.have < p.need);
    const short = lack.reduce((n, p) => n + p.need - p.have, 0);
    const own = spare.map((p) => ({ item: p.item, n: Math.min(p.have, p.need) })).filter((p) => p.n > 0);
    if (short < 1 || short > max || !own.length) continue; // nothing left over towards another set
    const full = spare.filter((p) => p.have >= p.need);
    // The next set only costs the same if none of the missing parts is partly there.
    const times = lack.every((p) => p.have === 0) ? Math.min(...full.map((p) => Math.floor(p.have / p.need))) : 1;
    const missing = lack.map((p): Missing => {
      const n = p.need - p.have, now = live(p.item.slug), offer = now ? cheapest(now.sell, n) : null, usual = typical(sales(p.item.slug, 0));
      return { item: p.item, n, cost: offer ?? (usual == null ? null : usual * n), live: offer != null, noSeller: !!now && offer == null };
    });
    const sSet = sales(row.set.slug, 0), sOwn = own.map((p) => sales(p.item.slug, 0));
    const setPrice = typical(sSet);
    const parts = sOwn.some((s) => s === undefined) ? null : own.reduce((a, p, i) => a + p.n * (typical(sOwn[i]) ?? 0), 0);
    const cost = missing.some((m) => m.cost == null) ? null : missing.reduce((a, m) => a + m.cost!, 0);
    const left = setPrice != null && cost != null ? setPrice - cost : null;
    out.push({
      row, set: row.set, missing, short, times, setPrice, setSold: sSet?.v48 ?? 0, parts, cost, live: missing.every((m) => m.live),
      left, extra: left != null && parts != null ? left - parts : null,
      unknown: sSet === undefined || lack.some((p) => sales(p.item.slug, 0) === undefined) || parts == null,
    });
  }
  return out;
}

/** Everything whose sales are needed to price these sets. */
export const nearSlugs = (list: NearSet[]) => [...new Set(list.flatMap((n) => [n.set.slug, ...n.row.parts.map((p) => p.item.slug)]))];

// ---------- who sells the missing part right now ----------
export interface Live { at: number; sell: MarketOrder[] }
const LIVE_TTL = 10 * 60e3;
const live = new Map<string, Live>();
export function liveOf(slug: string): Live | undefined {
  const hit = live.get(slug);
  return hit && Date.now() - hit.at < LIVE_TTL ? hit : undefined;
}

interface Check { progress: { done: number; total: number } | null; error?: string }
let check: Check = { progress: null };
let cancelled = false;
const watchers = new Set<() => void>();
const setCheck = (v: Check) => { check = v; watchers.forEach((w) => w()); };

/** Asks for the sellers of each part, one at a time. `fresh` asks again even if it was checked just now. */
async function startCheck(slugs: string[], fresh = false) {
  if (check.progress) return;
  const todo = [...new Set(slugs)].filter((s) => fresh || !liveOf(s));
  cancelled = false;
  setCheck({ progress: { done: 0, total: todo.length } });
  let failed = 0, error: string | undefined;
  for (let i = 0; i < todo.length && !cancelled; i++) {
    try {
      const { sell } = await getTopOrders(todo[i]);
      live.set(todo[i], { at: Date.now(), sell });
      failed = 0;
    } catch (e) {
      const msg = (e as Error).message;
      // Don't keep asking a site that says no.
      if (/\b(403|429)\b|refusing/.test(msg) || ++failed >= 3) { error = `Stopped early: ${msg}`; break; }
    }
    setCheck({ progress: { done: i + 1, total: todo.length } });
  }
  setCheck({ progress: null, error });
}

export function useLiveCheck() {
  const [version, bump] = useState(0);
  useEffect(() => {
    const w = () => bump((n) => n + 1);
    watchers.add(w);
    return () => void watchers.delete(w);
  }, []);
  return { ...check, version, start: startCheck, stop: () => { cancelled = true; } };
}
