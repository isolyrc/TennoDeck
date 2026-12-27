// What relics are worth opening: average platinum per relic from drop chances and real sales of the parts.
import { salesOf, typical, type Sales } from "./advisor";
import type { Entry } from "./inventory";
import { getJSON } from "./util";

/** Drop tier: common, uncommon, rare; Requiem Eterna has its own (e = each mod, o = anything else). */
export type Tier = "c" | "u" | "r" | "e" | "o";
export interface RelicDrop { n: string; s: string | null; t: Tier }
export interface RelicInfo { n: string; d: RelicDrop[] }
/** Keyed by the relic's game path without its refinement. */
export type RelicTable = Record<string, RelicInfo>;
let tableP: Promise<RelicTable> | null = null;
export const getRelicTable = () => (tableP ??= getJSON<RelicTable>("/data/relics.json").catch((e) => { tableP = null; throw e; }));

/** Chance per drop, in percent: three commons, two uncommons, one rare. */
const ETERNA = { e: 9.5, o: 24 };
export const CHANCE = {
  intact: { c: 25.33, u: 11, r: 2, ...ETERNA }, exceptional: { c: 23.33, u: 13, r: 4, ...ETERNA },
  flawless: { c: 20, u: 17, r: 6, ...ETERNA }, radiant: { c: 16.67, u: 20, r: 10, ...ETERNA },
};
export type Refinement = keyof typeof CHANCE;

/** Average value of the best of `players` rewards when everyone opens the same relic (1 = solo). */
export function relicEV(values: { t: Tier; p: number }[], ref: Refinement, players = 1) {
  const total = values.reduce((s, v) => s + CHANCE[ref][v.t], 0);
  let below = 0, ev = 0;
  for (const v of [...values].sort((a, b) => a.p - b.p)) {
    const upTo = below + CHANCE[ref][v.t] / total;
    ev += v.p * (upTo ** players - below ** players);
    below = upTo;
  }
  return ev;
}

export interface RelicRow {
  u: string; name: string; era: string; vaulted: boolean;
  /** Owned copies per refinement. */
  have: Partial<Record<Refinement, number>>; count: number;
  drops: (RelicDrop & { sales: Sales | null | undefined; p: number })[];
  refinable: boolean;
  /** Tradable drops whose sales aren't loaded yet; the values are only final at 0. */
  unknown: number;
  intact: number; radiant: number; share: number;
}

type SalesFn = (slug: string, rank: number | string) => Sales | null | undefined;
export function valueRelic(u: string, info: RelicInfo, vaulted: boolean, sales: SalesFn = salesOf): RelicRow {
  const drops = info.d.map((d) => { const s = d.s ? sales(d.s, 0) : null; return { ...d, sales: s, p: typical(s) ?? 0 }; });
  return {
    u, name: info.n, era: info.n.split(" ")[0], vaulted, have: {}, count: 0, drops, refinable: !drops.some((d) => d.t === "e"),
    unknown: drops.filter((d) => d.sales === undefined).length,
    intact: relicEV(drops, "intact"), radiant: relicEV(drops, "radiant"), share: relicEV(drops, "radiant", 4),
  };
}

export function relicRows(entries: Entry[], table: RelicTable, sales: SalesFn = salesOf): RelicRow[] {
  const by = new Map<string, RelicRow>();
  for (const e of entries) {
    if (e.cat !== "Relics" || !table[e.u]) continue;
    let r = by.get(e.u);
    if (!r) by.set(e.u, r = valueRelic(e.u, table[e.u], !!e.wfm?.vaulted, sales));
    const ref = (e.refinement ?? "intact") as Refinement;
    r.have[ref] = (r.have[ref] ?? 0) + e.count;
    r.count += e.count;
  }
  return [...by.values()];
}
export const dropSlugs = (rows: { drops: { s: string | null }[] }[]) => [...new Set(rows.flatMap((r) => r.drops.map((d) => d.s)).filter((s): s is string => !!s))];

/** Varzia's relics from the world state: game path without refinement -> price in Aya. */
export function varziaRelics(ws: { vaultTrader?: { inventory?: { uniqueName?: string; credits?: number | null }[] } } | undefined) {
  const out = new Map<string, number>();
  for (const i of ws?.vaultTrader?.inventory ?? []) {
    const m = i.uniqueName?.replace("/StoreItems", "").match(/^(.*\/Projections\/.*?)(Bronze|Silver|Gold|Platinum)$/);
    if (m && i.credits) out.set(m[1], i.credits);
  }
  return out;
}
