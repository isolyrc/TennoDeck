// Turns the imported inventory snapshot into named, priced, categorised entries.
import { useEffect, useState } from "react";
import { local, onLocalEvent } from "./local";
import { getTopOrders, type MarketItem } from "./market";
import { getStored, setStored } from "./store";
import { getJSON } from "./util";

export interface Snapshot {
  none?: boolean;
  source?: string;
  importedAt?: string;
  sourceModified?: string | null;
  /** Parts kept from an earlier read (the game had already freed them): part -> when they were read. */
  older?: Record<string, string>;
  aleca: { found: boolean; modified: string | null };
  /** Only present in the desktop app (reads the inventory from the running game). */
  memory?: MemoryStatus | null;
  data?: {
    player: { mr: number | null; plat: number | null; platAt?: string | null; credits: number | null; endo?: number | null };
    misc: [string, number][];
    recipes: [string, number][];
    consumables: [string, number][];
    rawMods: [string, number][];
    mods: [string, number][];
    rivens: import("./rivens").RawRiven[];
    equipment: [string, number, string][];
    xp: [string, number][];
  };
}

export interface MemoryStatus {
  available: boolean;
  /** Your choice; off until you turn it on. */
  enabled: boolean;
  status: "idle" | "reading" | "ok" | "error";
  busy: boolean;
  auto: boolean;
  lastReadAt: number | null;
  nextAt: number | null;
  lastError: string | null;
  lastStats: { ms: number; mb: number; candidates: number } | null;
}

export type Category ="Prime parts" | "Relics" | "Mods" | "Arcanes" | "Rivens" | "Blueprints" | "Resources" | "Other";
export const CATEGORIES: Category[] = ["Prime parts", "Relics", "Mods", "Arcanes", "Rivens", "Blueprints", "Resources", "Other"];

export interface Entry {
  key: string;
  u: string;
  name: string;
  cat: Category;
  count: number;
  rank?: number;
  refinement?: string;
  wfm?: MarketItem;
  ducats?: number;
  parent?: string; // uniqueName of the item this part builds (prime parts)
}

export interface PrimeSet { u: string; n: string; parts: { u: string; c: number }[] }

let namesP: Promise<Record<string, string>> | null = null;
let setsP: Promise<PrimeSet[]> | null = null;
export const getNames = () => (namesP ??= getJSON<Record<string, string>>("/data/names.json"));
export const getPrimeSets = () => (setsP ??= getJSON<PrimeSet[]>("/data/primeSets.json"));

export interface Masterable { u: string; k: "frame" | "weapon"; cap: number }
let masterP: Promise<Masterable[]> | null = null;
export const getMasterables = () => (masterP ??= getJSON<Masterable[]>("/data/masterables.json").catch((e) => { masterP = null; throw e; }));
const xpNeeded = (m: Masterable) => (m.k === "frame" ? 1000 : 500) * m.cap * m.cap;
/** Everything you've mastered or already own built, so its parts aren't needed any more. */
export function masteredSet(snap: Snapshot | null, all: Masterable[] = []) {
  const xp = new Map(snap?.data?.xp ?? []);
  const set = new Set<string>();
  for (const m of all) if ((xp.get(m.u) ?? 0) >= xpNeeded(m)) set.add(m.u);
  for (const [u] of snap?.data?.equipment ?? []) set.add(u);
  return set;
}

/** Live inventory snapshot (updates when AlecaFrame's cache is re-imported). */
export function useInventory() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    local<Snapshot>("GET", "/local/inventory").then(setSnap, (e) => setError(e.message));
    return onLocalEvent((type, data) => {
      if (type === "inventory") setSnap((s) => ({ ...(data as Snapshot), memory: s?.memory ?? null }));
      if (type === "memory") setSnap((s) => (s ? { ...s, memory: data as MemoryStatus } : s));
    });
  }, []);
  return { snap, setSnap, error };
}

const REFINEMENT: Record<string, string> = { Bronze: "intact", Silver: "exceptional", Gold: "flawless", Platinum: "radiant" };

export const prettyPath = (u: string) =>
  (u.split("/").pop() || u).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2");

export function buildEntries(snap: Snapshot, items: MarketItem[], names: Record<string, string>, sets: PrimeSet[]): Entry[] {
  const d = snap.data;
  if (!d) return [];
  const byRef = new Map(items.filter((i) => (i as MarketItem & { gameRef?: string }).gameRef).map((i) => [(i as MarketItem & { gameRef: string }).gameRef, i]));
  const partParent = new Map<string, string>();
  for (const s of sets) for (const p of s.parts) {
    for (const ref of [p.u, p.u.replace(/Component$/, "Blueprint"), `${p.u}Blueprint`]) partParent.set(ref, s.u);
  }
  const nameOf = (u: string, w?: MarketItem) => w?.i18n.en.name ?? names[u] ?? prettyPath(u);
  const out = new Map<string, Entry>();
  const add = (e: Entry) => {
    const cur = out.get(e.key);
    if (cur) cur.count += e.count; else out.set(e.key, e);
  };

  for (const [u, count] of d.misc) {
    // Requiem Eterna can't be refined, so its name has no refinement at the end.
    if (/\/Projections\/.*OmniA$/.test(u)) {
      const w = byRef.get(u);
      add({ key: u, u, name: w?.i18n.en.name ?? "Requiem Eterna Relic", cat: "Relics", count, refinement: "intact", wfm: w });
      continue;
    }
    const relic = u.match(/^(.*Projections\/.*?)(Bronze|Silver|Gold|Platinum)$/);
    if (relic) {
      const w = byRef.get(relic[1]);
      add({ key: `${relic[1]}|${relic[2]}`, u: relic[1], name: nameOf(relic[1], w), cat: "Relics", count, refinement: REFINEMENT[relic[2]], wfm: w });
      continue;
    }
    const w = byRef.get(u);
    const prime = !!w?.tags?.includes("prime");
    add({ key: u, u, name: nameOf(u, w), cat: prime ? "Prime parts" : u.includes("/Items/") || u.includes("Resource") ? "Resources" : "Other", count, wfm: w, ducats: w?.ducats, parent: partParent.get(u) });
  }
  for (const [u, count] of d.recipes) {
    const w = byRef.get(u);
    const prime = !!w?.tags?.includes("prime");
    add({ key: u, u, name: nameOf(u, w) + (w || /Blueprint$/i.test(names[u] ?? "") ? "" : " Blueprint"), cat: prime ? "Prime parts" : "Blueprints", count, wfm: w, ducats: w?.ducats, parent: partParent.get(u) });
  }
  for (const [u, count] of d.rawMods) {
    const w = byRef.get(u);
    add({ key: `${u}|0`, u, name: nameOf(u, w), cat: u.includes("/CosmeticEnhancers/") ? "Arcanes" : "Mods", count, rank: 0, wfm: w });
  }
  for (const [u, rank] of d.mods) {
    const w = byRef.get(u);
    add({ key: `${u}|${rank}`, u, name: nameOf(u, w), cat: u.includes("/CosmeticEnhancers/") ? "Arcanes" : "Mods", count: 1, rank, wfm: w });
  }
  for (const [u, compat, rank, rerolls] of d.rivens) {
    const weapon = compat ? names[compat] ?? prettyPath(compat) : "Veiled";
    add({ key: `${u}|${compat}|${rank}|${rerolls}|${out.size}`, u, name: `${weapon} Riven`, cat: "Rivens", count: 1, rank });
  }
  for (const [u, count] of d.consumables) {
    const w = byRef.get(u);
    add({ key: u, u, name: nameOf(u, w), cat: "Other", count, wfm: w, ducats: w?.ducats });
  }
  return [...out.values()];
}

// ---------- prices (lowest online sell order), cached for 6 hours ----------
type PriceCache = Record<string, { p: number | null; at: number }>;
const PRICE_TTL = 6 * 3600e3;
const priceKey = (e: Entry) => `${e.wfm!.slug}|${e.rank ?? ""}`;

export function cachedPrice(e: Entry): number | null | undefined {
  if (!e.wfm) return undefined;
  const hit = getStored<PriceCache>("priceCache")?.[priceKey(e)];
  return hit && Date.now() - hit.at < PRICE_TTL ? hit.p : undefined;
}

/** Fetches missing prices one by one (the local server keeps this under warframe.market's rate limit). */
export async function loadPrices(entries: Entry[], onProgress: (done: number, total: number) => void, cancelled: () => boolean) {
  const todo = [...new Map(entries.filter((e) => e.wfm && e.cat !== "Rivens" && cachedPrice(e) === undefined).map((e) => [priceKey(e), e])).values()];
  let done = 0;
  for (const e of todo) {
    if (cancelled()) break;
    try {
      const t = await getTopOrders(e.wfm!.slug, e.wfm!.maxRank != null ? e.rank ?? 0 : null);
      const p = t.sell[0]?.platinum ?? null;
      setStored<PriceCache>("priceCache", (c = {}) => ({ ...c, [priceKey(e)]: { p, at: Date.now() } }));
    } catch { /* skip this one */ }
    onProgress(++done, todo.length);
  }
}
