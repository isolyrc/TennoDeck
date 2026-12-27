// Your own rivens (from the inventory snapshot): stats, roll grades and similar listings on warframe.market.
import { useEffect, useMemo, useState } from "react";
import { auctionPrice, getRivenAttributes, getRivenWeapons, searchRivens, type Auction, type RivenAttribute, type RivenWeapon } from "./market";
import { getStored, setStored } from "./store";
import { getJSON, useAsync } from "./util";

/** As stored by the server: [type, weapon, rank, rerolls, polarity, buffs, curses, MR, id]. */
export type RawRiven = [string, string | null, number, number, string?, [string, number][]?, [string, number][]?, (number | null)?, (string | null)?];

export interface RivenStat {
  tag: string; value: number; curse: boolean; dev: number; grade: string;
  attr?: RivenAttribute; prefix?: string; suffix?: string;
  /** Value as on the card (fraction, seconds or multiplier); null when its base isn't known. */
  shown: number | null;
}
export interface OwnedRiven {
  key: string;
  weaponRef: string | null;
  weapon?: RivenWeapon;
  weaponName: string;
  /** In-game name, e.g. "Crita-satilis". */
  name: string | null;
  rank: number;
  rerolls: number;
  polarity: string | null;
  mr: number | null;
  stats: RivenStat[];
  veiled: boolean;
}

// Each stat rolls between 90% and 110% of its average; the game stores where it landed as 0..2^30.
const ROLL_MAX = 0x3fffffff;
/** -10 (worst) .. +10 (best) percent from the average roll. Curses: smaller is better, so it's flipped. */
export const rollDeviation = (value: number, curse: boolean) => {
  const d = (Math.min(Math.max(value / ROLL_MAX, 0), 1) * 20) - 10;
  return curse ? -d : d;
};

// The usual community scale (riven grading bots, AlecaFrame).
const GRADES: [number, string][] = [[9.5, "S"], [7.5, "A+"], [5.5, "A"], [3.5, "A-"], [1.5, "B+"], [-1.5, "B"], [-3.5, "B-"], [-5.5, "C+"], [-7.5, "C"], [-9.5, "C-"]];
export const gradeOf = (dev: number) => GRADES.find(([t]) => dev >= t)?.[1] ?? "F";
export const gradeClass = (g: string) => (g.startsWith("S") || g.startsWith("A") ? "g-top" : g.startsWith("B") ? "g-mid" : "g-low");

const prettyTag = (t: string) => t.replace(/^Weapon/, "").replace(/Mod$/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
export const statName = (s: RivenStat) => s.attr?.i18n.en.name ?? prettyTag(s.tag);

/** Per riven type: stat tag -> [base value, name prefix, name suffix] (public/data/rivenStats.json). */
export type RivenStatTable = Record<string, Record<string, [number, string, string]>>;

// How strong each stat is depends on how many there are (the riven wiki's multipliers).
function multiplier(buffs: number, curses: number, curse: boolean) {
  if (curse) return buffs >= 3 ? -0.75 : -0.495;
  if (buffs >= 3) return curses ? 0.9375 : 0.75;
  return curses ? 1.2375 : 0.99;
}

/** The value shown on the riven card, e.g. 142.3 (%), 8.1 (s), 0.45 (x1.45). Null if the base isn't known. */
function statValue(base: number | undefined, value: number, rank: number, disposition: number | undefined, buffs: number, curses: number, curse: boolean) {
  if (!base || disposition == null) return null;
  const roll = 0.9 + 0.2 * Math.min(Math.max(value / ROLL_MAX, 0), 1);
  return base * 10 * (rank + 1) * disposition * roll * multiplier(buffs, curses, curse);
}

/** How the card shows a value: "+142.3%", "-48.5%", "x1.45", "+8.1s", "+2.7". */
export function fmtStat(s: RivenStat) {
  if (s.shown == null) return null;
  const unit = s.attr?.unit;
  const v = s.shown;
  if (unit === "multiply") return `x${(1 + v).toFixed(2)}`;
  const n = unit === "percent" ? v * 100 : v;
  const txt = `${n > 0 ? "+" : n < 0 ? "-" : ""}${Math.abs(n).toFixed(1)}`;
  return unit === "percent" ? `${txt}%` : unit === "seconds" ? `${txt}s` : txt;
}

/** The riven's own name: prefixes of its positive stats, best roll first, and the last one's suffix ("Crita-satilis"). */
function rivenName(stats: RivenStat[]) {
  const pos = stats.filter((s) => !s.curse).sort((a, b) => b.value - a.value);
  if (!pos.length || pos.some((s) => !s.prefix || !s.suffix)) return null;
  const pre = pos.slice(0, -1).map((s) => s.prefix!.toLowerCase());
  const name = pos.length === 1 ? pos[0].prefix! : `${pre.join("-")}${pos[pos.length - 1].suffix!.toLowerCase()}`;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function buildRivens(raw: RawRiven[], weapons: RivenWeapon[], attrs: (RivenAttribute & { gameRef?: string })[], names: Record<string, string>, table: RivenStatTable = {}): OwnedRiven[] {
  const wByRef = new Map<string | undefined, RivenWeapon>();
  for (const w of weapons as (RivenWeapon & { gameRef?: string })[]) {
    wByRef.set(w.gameRef, w);
    // warframe.market lists a few Zaw strikes (Plague Keewar, Plague Kripath) under their Conclave ID.
    const plain = w.gameRef?.replace("/PvPVariant", "/");
    if (plain !== w.gameRef && !wByRef.has(plain)) wByRef.set(plain, w);
  }
  const aByRef = new Map(attrs.map((a) => [a.gameRef, a]));
  // Melee rivens use their own IDs for stats warframe.market lists once for all weapons.
  const ALIAS: Record<string, string> = { WeaponMeleeDamageMod: "WeaponDamageAmountMod" };
  const attrFor = (tag: string) => aByRef.get(ALIAS[tag] ?? tag.replace(/^WeaponMeleeFactionDamage/, "WeaponFactionDamage"));
  return raw.map((r, i) => {
    const [type, compat, rank, rerolls, pol = null, buffs = [], curses = [], mr = null, id = null] = r;
    const weapon = compat ? wByRef.get(compat) : undefined;
    const t = table[type] ?? {};
    const stat = ([tag, value]: [string, number], curse: boolean): RivenStat => {
      const dev = rollDeviation(value, curse);
      const attr = attrFor(tag);
      const [base, prefix, suffix] = t[tag] ?? [undefined, attr?.prefix, attr?.suffix];
      return {
        tag, value, curse, dev, grade: gradeOf(dev), attr,
        prefix: prefix || attr?.prefix, suffix: suffix || attr?.suffix,
        shown: statValue(base, value, rank, weapon?.disposition, buffs.length, curses.length, curse),
      };
    };
    const stats = [...buffs.map((b) => stat(b, false)), ...curses.map((c) => stat(c, true))];
    return {
      key: id ?? `${i}`,
      weaponRef: compat,
      weapon,
      weaponName: weapon?.i18n.en.name ?? (compat ? names[compat] ?? compat.split("/").pop()! : "Veiled"),
      name: compat ? rivenName(stats) : null,
      rank, rerolls, polarity: pol ?? null, mr: mr ?? null,
      stats,
      veiled: !compat,
    };
  });
}

/** Overall grade: the average of all stat rolls. */
export function overall(r: OwnedRiven) {
  if (!r.stats.length) return null;
  const dev = r.stats.reduce((n, s) => n + s.dev, 0) / r.stats.length;
  return { dev, grade: gradeOf(dev) };
}

let tableP: Promise<RivenStatTable> | null = null;
const getRivenTable = () => (tableP ??= getJSON<RivenStatTable>("/data/rivenStats.json").catch(() => ({})));

export function useRivenData() {
  const weapons = useAsync(getRivenWeapons, []);
  const attrs = useAsync(getRivenAttributes, []);
  const table = useAsync(getRivenTable, []);
  return { weapons: weapons.data, attrs: attrs.data, table: table.data, error: weapons.error || attrs.error };
}

export function useOwnedRivens(raw: RawRiven[] | undefined, names: Record<string, string> | undefined) {
  const { weapons, attrs, table, error } = useRivenData();
  const list = useMemo(
    () => (raw && weapons && attrs && table ? buildRivens(raw, weapons, attrs, names ?? {}, table) : undefined),
    [raw, weapons, attrs, names, table],
  );
  return { list, error };
}

// ---------- similar listings on warframe.market ----------
/** How close the listings are: 0 = same stats, 1 = same positives with any negative, 2 = two of the three positives. */
export type MatchLevel = 0 | 1 | 2;
export interface SimilarPrice {
  at: number; count: number; low: number | null; median: number | null; level: MatchLevel;
  /** What similar rivens realistically go for (see estimate); null when nothing comparable is listed. */
  est: number | null;
  /** The two positives searched for, at level 2. */
  pair?: string[];
  /** Listings with exactly the same stats, when the prices above come from a wider search. */
  exact?: { count: number; low: number };
  error?: string;
  /** Rerolls when it was checked: another roll means other stats, so the price no longer counts. */
  rolls?: number;
}
const PRICE_KEY = "myRivenPrices";
const PRICE_TTL = 24 * 3600e3;

export function cachedSimilar(r: OwnedRiven): SimilarPrice | undefined {
  const hit = getStored<Record<string, SimilarPrice>>(PRICE_KEY)?.[r.key];
  return hit && hit.est !== undefined && Date.now() - hit.at < PRICE_TTL && (hit.rolls ?? r.rerolls) === r.rerolls ? hit : undefined; // no estimate: saved by an older version
}

/** Fewer listings than this says little about the price, so the search is widened. */
export const ENOUGH = 3;
/** warframe.market sends at most this many listings per search. */
const PAGE = 100;
// The stats buyers look for first; the others follow in the riven's own order.
export const WANTED = ["critical_chance", "critical_damage", "multishot", "fire_rate_/_attack_speed"];
const forSale = (list: Auction[]) => list.filter((a) => a.is_direct_sell || a.buyout_price != null);

export interface Found { list: Auction[]; level: MatchLevel; pair?: RivenStat[]; exact: Auction[] }
/** Listings like this riven: the same stats, or wider in steps until there are enough to go by. */
export async function findSimilar(r: OwnedRiven, search = searchRivens): Promise<Found> {
  const weapon = r.weapon!.slug;
  const pos = r.stats.filter((s) => !s.curse && s.attr), positive = pos.map((s) => s.attr!.slug);
  const neg = r.stats.find((s) => s.curse && s.attr)?.attr!.slug;
  const same = (a: Auction) => {
    const p = a.item.attributes.filter((x) => x.positive), n = a.item.attributes.filter((x) => !x.positive);
    return p.length === positive.length && p.every((x) => positive.includes(x.url_name)) && (neg ? n.length === 1 && n[0].url_name === neg : !n.length);
  };
  // Any negative first: unless that fills the page, it already holds every exact match too.
  const any = await search({ weapon, positive, negative: "" });
  const exact = (any.length < PAGE ? any : await search({ weapon, positive, negative: neg ?? "none" })).filter(same);
  if (forSale(exact).length >= ENOUGH) return { list: exact, level: 0, exact };
  let best: Found = forSale(any).length > forSale(exact).length ? { list: any, level: 1, exact } : { list: exact, level: 0, exact };
  if (forSale(any).length >= ENOUGH || pos.length !== 3) return best;
  const rank = (s: RivenStat) => { const i = WANTED.indexOf(s.attr!.slug); return i < 0 ? WANTED.length : i; };
  const [a, b, c] = [...pos].sort((x, y) => rank(x) - rank(y));
  for (const pair of [[a, b], [a, c], [b, c]]) {
    const list = await search({ weapon, positive: pair.map((s) => s.attr!.slug), negative: "" });
    if (forSale(list).length > forSale(best.list).length) best = { list, level: 2, pair, exact };
    if (forSale(list).length >= ENOUGH) break;
  }
  return best;
}

/** Negatives that ruin a riven for most buyers. Attack speed only on melee: on guns the same stat is fire rate, which many don't mind losing. */
const BRICKS = ["base_damage_/_melee_damage", "multishot", "critical_damage"];
const brick = (slug: string | undefined, melee: boolean) => !!slug && (BRICKS.includes(slug) || (melee && slug === "fire_rate_/_attack_speed"));
const isMelee = (r: OwnedRiven) => r.weapon?.group === "melee" || r.weapon?.rivenType === "melee" || r.weapon?.rivenType === "zaw";
/** The negative that makes this riven hard to sell, if it has one. */
export const badNegative = (r: OwnedRiven) => r.stats.find((s) => s.curse && brick(s.attr?.slug, isMelee(r)));

/** With fewer listings than this, the cheapest one is the best guide. */
const COMPS = 5;
/**
 * What similar rivens realistically go for. Asking prices run high (wishful ones stay up for months), so this
 * takes the cheaper end: the 25th percentile. Often only a few sellers are online, and not the cheap ones, so
 * they can pull the estimate down but never up. Listings with a ruinous negative are left out.
 */
export function estimate(list: Auction[], melee: boolean): number | null {
  const comps = forSale(list).filter((a) => !a.item.attributes.some((x) => !x.positive && brick(x.url_name, melee)));
  const quarter = (l: Auction[]) => { const p = l.map(auctionPrice).sort((a, b) => a - b); return p[l.length < COMPS ? 0 : Math.floor((p.length - 1) / 4)] ?? null; };
  const all = quarter(comps);
  if (all == null || comps.length < COMPS) return all;
  return Math.min(all, quarter(comps.filter((a) => a.owner.status !== "offline")) ?? all);
}

/** A failed check is only remembered when `keepError` is set (to show it on that riven). */
export async function checkSimilar(r: OwnedRiven, keepError = true): Promise<SimilarPrice> {
  if (!r.weapon) throw new Error("Unknown weapon");
  let res: SimilarPrice;
  try {
    const f = await findSimilar(r);
    const prices = (l: Auction[]) => forSale(l).map(auctionPrice).sort((a, b) => a - b);
    const list = prices(f.list), exact = f.level ? prices(f.exact) : [];
    res = {
      at: Date.now(), level: f.level, est: estimate(f.list, isMelee(r)), count: list.length, low: list[0] ?? null, median: list.length ? list[Math.floor((list.length - 1) / 2)] : null,
      ...(f.pair && { pair: f.pair.map(statName) }), ...(exact.length && { exact: { count: exact.length, low: exact[0] } }),
    };
  } catch (e) {
    if (!keepError) throw e;
    res = { at: Date.now(), level: 0, est: null, count: 0, low: null, median: null, error: (e as Error).message };
  }
  setStored<Record<string, SimilarPrice>>(PRICE_KEY, (m = {}) => ({ ...m, [r.key]: { ...res, rolls: r.rerolls } }));
  return res;
}
/** What the listings have in common with the riven, in words. */
export const matchText = (p: SimilarPrice) => (p.level === 2 ? `${p.pair!.join(" + ")}, any other stats` : p.level ? "same positives, any negative" : "same stats");

// ---------- cheapest unrolled riven per weapon ----------
const FLOOR_KEY = "rivenFloors";
type Floors = Record<string, { at: number; low: number | null }>;
/** undefined = not looked up yet, null = nobody lists an unrolled one. */
export function floorOf(slug: string | undefined): number | null | undefined {
  const hit = slug ? getStored<Floors>(FLOOR_KEY)?.[slug] : undefined;
  return hit && Date.now() - hit.at < PRICE_TTL ? hit.low : undefined;
}
async function checkFloor(slug: string) {
  const prices = (await searchRivens({ weapon: slug, positive: [], negative: "", maxRolls: 0 }))
    .filter((a) => a.item.re_rolls === 0 && (a.is_direct_sell || a.buyout_price != null)).map(auctionPrice);
  setStored<Floors>(FLOOR_KEY, (m = {}) => ({ ...m, [slug]: { at: Date.now(), low: prices.length ? Math.min(...prices) : null } }));
}

/**
 * What a riven is roughly worth: the estimate from similar listings, or the weapon's cheapest unrolled riven
 * when there's nothing similar or its negative ruins it (a buyer would only reroll it).
 */
export function rivenValue(r: OwnedRiven): { plat: number; from: "similar" | "floor" | "brick" } | null {
  const p = cachedSimilar(r), est = p && !p.error ? p.est : null, floor = floorOf(r.weapon?.slug);
  if (badNegative(r)) {
    if (floor != null) return { plat: est != null ? Math.min(est, floor) : floor, from: "brick" };
    return floor === null && est != null ? { plat: est, from: "similar" } : null; // undefined: not looked up yet
  }
  if (est != null) return { plat: est, from: "similar" };
  return floor != null && p && !p.error ? { plat: floor, from: "floor" } : null; // not checked yet: no value
}

// ---------- pricing the whole stash ----------
// One scan for the whole app, so it carries on when you switch tabs.
interface PriceScan { progress: { done: number; total: number; paused?: boolean } | null; error?: string }
let scan: PriceScan = { progress: null };
let cancelled = false;
const watchers = new Set<() => void>();
const setScan = (v: PriceScan) => { scan = v; watchers.forEach((w) => w()); };

/** The lookups still needed: one per riven, and one per weapon for its unrolled floor. */
export function pricesToLoad(list: OwnedRiven[]): (() => Promise<unknown>)[] {
  const known = list.filter((r) => r.weapon && !r.veiled);
  const floors = [...new Set(known.map((r) => r.weapon!.slug))].filter((s) => floorOf(s) === undefined);
  const rivens = known.filter((r) => { const p = cachedSimilar(r); return !p || p.error; });
  return [...rivens.map((r) => () => checkSimilar(r, false)), ...floors.map((s) => () => checkFloor(s))];
}
const PAUSE = 60e3;
/** Resolves to true when everything was loaded (not stopped, no trouble with the site). */
async function startPriceScan(list: OwnedRiven[]) {
  if (scan.progress) return false;
  const todo = pricesToLoad(list);
  cancelled = false;
  setScan({ progress: { done: 0, total: todo.length } });
  let inARow = 0, failed = 0, refused = false, error: string | undefined;
  for (let i = 0; i < todo.length && !cancelled; i++) {
    try { await todo[i](); inARow = 0; refused = false; } catch (e) {
      const msg = (e as Error).message;
      // Too fast: wait a minute and try the same one again, but only once.
      if (/\b429\b/.test(msg) && !refused) {
        refused = true;
        setScan({ progress: { done: i, total: todo.length, paused: true } });
        for (const until = Date.now() + PAUSE; Date.now() < until && !cancelled;) await new Promise((r) => setTimeout(r, 500));
        setScan({ progress: { done: i, total: todo.length } });
        i--;
        continue;
      }
      failed++;
      // Don't keep asking a site that says no.
      if (/\b(403|429)\b|refusing/.test(msg) || ++inARow >= 3) { error = `Stopped early: ${msg}. What was loaded is kept.`; break; }
    }
    setScan({ progress: { done: i + 1, total: todo.length } });
  }
  if (!error && failed) error = `${failed} lookups failed. Click again to retry them.`;
  setScan({ progress: null, error });
  return !error && !cancelled;
}
export function usePriceScan() {
  const [, bump] = useState(0);
  useEffect(() => {
    const w = () => bump((n) => n + 1);
    watchers.add(w);
    return () => void watchers.delete(w);
  }, []);
  return { ...scan, start: startPriceScan, stop: () => { cancelled = true; } };
}
