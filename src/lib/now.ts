// "What should I do now?": matches your relics to the fissures open right now, and finds sets to finish or sell.
import { salesOf, typical, type Sales } from "./advisor";
import type { Fissure } from "./cascade";
import type { Entry } from "./inventory";
import type { MarketItem } from "./market";
import { CHANCE, relicEV, type Refinement, type RelicDrop, type RelicRow } from "./relicValue";
import type { NearSet, SetRow } from "./sets";
import { getStored } from "./store";

type SalesFn = typeof salesOf;
const WEEK = 7 * 86400e3;
/** Prices up to a week old: good enough to choose what to run, and most of them are there when you open the page. */
export const roughSales: SalesFn = (slug, rank) => {
  const hit = getStored<Record<string, { at: number; r: Record<string, Sales> }>>("salesCache")?.[slug];
  return hit && Date.now() - hit.at < WEEK ? hit.r[rank] ?? null : undefined;
};

// ---------- fissures ----------
export type Pace = "quick" | "normal" | "endless";
const QUICK = /capture|exterminat|rescue|sabotage/i, ENDLESS = /defense|survival|interception|excavation|cascade|flood|alchemy|disruption/i;
/** Mobile Defense has an end; the other defences don't. */
export const pace = (mission: string): Pace => (/mobile.?defense/i.test(mission) ? "normal" : QUICK.test(mission) ? "quick" : ENDLESS.test(mission) ? "endless" : "normal");

export interface FissureKinds { normal: boolean; steel: boolean; storm: boolean }
const MIN_LEFT = 4 * 60e3; // time to get in and finish
export const openFissures = (list: Fissure[] | undefined, now: number, kinds: FissureKinds) => (list ?? []).filter((f) =>
  Date.parse(f.activation) <= now && Date.parse(f.expiry) - now > MIN_LEFT && (f.isStorm ? kinds.storm : f.isHard ? kinds.steel : kinds.normal));

/** Omnia fissures take every ordinary relic, but not Requiem. */
const ORDINARY = ["Lith", "Meso", "Neo", "Axi"];
export const takes = (f: Fissure, era: string) => f.tier === era || (f.tier === "Omnia" && ORDINARY.includes(era));

const PACE = { quick: 0, normal: 1, endless: 2 };
const late = (f: Fissure) => +/^TauNode|\((Fornax|Perita)\)/.test(f.node); // needs the latest quest
/** Where to open a relic of this era: the quickest mission first, then the one with the most time left. */
export const fissuresFor = (era: string, open: Fissure[]) => open.filter((f) => takes(f, era))
  .sort((a, b) => late(a) - late(b) || PACE[pace(a.missionType)] - PACE[pace(b.missionType)] || Date.parse(b.expiry) - Date.parse(a.expiry));

// ---------- relics to open ----------
export interface Finish { near: NearSet; drop: RelicDrop; /** Percent, from one relic. */ chance: number; /** Percent, opening every copy you have. */ all: number; /** What completing the set adds to the parts you have. */ worth: number }
export interface Run {
  row: RelicRow; ref: Refinement;
  /** Average platinum from one, as you have it. */
  value: number;
  fissures: Fissure[];
  finishes: Finish[];
  /** What 100 traces would add to one, when you have them and it's worth it. */
  refine: number | null;
}
/** 100 traces for less than this isn't worth it. */
const MIN_GAIN = 3;
const REFS = Object.keys(CHANCE) as Refinement[];

const lastPart = (n: NearSet, alone: number) => Math.max(alone, n.setPrice != null && n.parts != null ? n.setPrice - n.parts : 0);

/** Ordered by value alone: a set's last part can usually be bought, so finishing one doesn't make a poor relic a good one. */
export function relicRuns(rows: RelicRow[], open: Fissure[], near: NearSet[], traces: number): Run[] {
  const wanted = new Map<string, NearSet>();
  for (const n of near) if (n.short === 1) wanted.set(n.missing[0].item.slug, n);
  const byEra = new Map<string, Fissure[]>();
  const out: Run[] = [];
  for (const row of rows) {
    if (!byEra.has(row.era)) byEra.set(row.era, fissuresFor(row.era, open));
    const fissures = byEra.get(row.era)!;
    if (!fissures.length) continue;
    // The best of the ones you have.
    const ref = REFS.filter((r) => row.have[r]).map((r) => [r, relicEV(row.drops, r)] as const).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!ref) continue;
    const value = relicEV(row.drops, ref);
    const finishes = row.drops.flatMap((d): Finish[] => {
      const n = d.s ? wanted.get(d.s) : undefined;
      if (!n) return [];
      const none = REFS.reduce((p, r) => p * (1 - CHANCE[r][d.t] / 100) ** (row.have[r] ?? 0), 1);
      return [{ near: n, drop: d, chance: CHANCE[ref][d.t], all: (1 - none) * 100, worth: lastPart(n, d.p) }];
    });
    const gain = row.radiant - value;
    out.push({ row, ref, value, fissures, finishes, refine: ref !== "radiant" && row.refinable && !row.unknown && traces >= 100 && gain >= MIN_GAIN ? gain : null });
  }
  return out.sort((a, b) => b.value - a.value || b.row.count - a.row.count || a.row.name.localeCompare(b.row.name));
}

/** One line per set that's a part short: the relic you own that's most likely to give it. */
export function setRuns(runs: Run[]) {
  const best = new Map<string, { run: Run; f: Finish }>();
  for (const run of runs) for (const f of run.finishes) {
    const cur = best.get(f.near.row.u);
    if (!cur || f.all > cur.f.all) best.set(f.near.row.u, { run, f });
  }
  return [...best.values()].sort((a, b) => b.f.worth * b.f.all - a.f.worth * a.f.all || b.f.all - a.f.all);
}

// ---------- what to sell ----------
export interface Sell { item: MarketItem; n: number; price: number; sold: number }
/** Complete sets you can spare: all of them once it's mastered, one fewer while it isn't. */
export function setsToSell(rows: SetRow[], mastered: Set<string>, sales: SalesFn = roughSales): Sell[] {
  return rows.flatMap((row): Sell[] => {
    const n = row.complete - (row.mastery && !mastered.has(row.u) ? 1 : 0);
    const s = row.set ? sales(row.set.slug, 0) : null, price = typical(s);
    return n > 0 && row.set && price != null ? [{ item: row.set, n, price, sold: s!.v48 }] : [];
  }).sort((a, b) => b.price - a.price);
}

/** Loose prime parts you can spare: not the ones in a complete or almost complete set, and one stays for anything you haven't mastered. */
export function partsToSell(entries: Entry[], rows: SetRow[], near: NearSet[], mastered: Set<string>, sales: SalesFn = roughSales): Sell[] {
  const inSet = new Set([...rows.filter((r) => r.complete > 0), ...near.map((n) => n.row)].flatMap((r) => r.parts.map((p) => p.item.slug)));
  return entries.flatMap((e): Sell[] => {
    if (e.cat !== "Prime parts" || !e.wfm || e.wfm.tags?.includes("set") || inSet.has(e.wfm.slug)) return [];
    const need = e.parent && !mastered.has(e.parent) ? rows.find((r) => r.u === e.parent)?.parts.find((p) => p.item.slug === e.wfm!.slug)?.need ?? 1 : 0;
    const n = e.count - need, s = sales(e.wfm.slug, 0), price = typical(s);
    return n > 0 && price != null ? [{ item: e.wfm, n, price, sold: s!.v48 }] : [];
  }).sort((a, b) => b.price - a.price);
}
