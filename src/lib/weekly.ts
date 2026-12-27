// The weekly checklist: what can be bought once (or a few times) a week, and when it resets.
// Limits and prices: wiki.warframe.com, December 2026.
const DAY = 86400e3;
/** Weeks start Monday 00:00 UTC (1 January 1970 was a Thursday). */
export const weekOf = (t: number) => Math.floor((t - 4 * DAY) / (7 * DAY));
export const weekEnd = (t: number) => (weekOf(t) + 1) * 7 * DAY + 4 * DAY;
export const dayOf = (t: number) => Math.floor(t / DAY);
export const dayEnd = (t: number) => (dayOf(t) + 1) * DAY;

interface Cost { n: number; name: string; u: string }
export interface Weekly {
  id: string; what: string; where: string;
  /** Times a week. */
  limit: number;
  kuva?: number; // each time
  cost?: Cost[]; // each time
  /** On the list unless you take it off. */
  std?: boolean;
}
const M = "/Lotus/Types/Items/MiscItems/";
const essence = (n: number): Cost[] => [{ n, name: "Steel Essence", u: `${M}SteelEssence` }];
const slivers = (n: number): Cost[] => [{ n, name: "Riven Slivers", u: `${M}RivenFragment` }];

export const WEEKLY: Weekly[] = [
  { id: "teshin", what: "10,000 Kuva", where: "Teshin, any relay", limit: 25, kuva: 10000, cost: essence(15), std: true },
  { id: "yonta", what: "35,000 Kuva", where: "Archimedean Yonta, Zariman", limit: 1, kuva: 35000, cost: [{ n: 5, name: "Voidplume Pinions", u: "/Lotus/Types/Gameplay/Zariman/Resources/VoidAngelItem" }], std: true },
  { id: "palladino", what: "35,000 Kuva", where: "Palladino, Iron Wake", limit: 1, kuva: 35000, cost: slivers(10), std: true },
  { id: "palladino-riven", what: "Riven mods", where: "Palladino, Iron Wake", limit: 2, cost: slivers(10), std: true },
  { id: "archon", what: "Archon Hunt", where: "Star chart", limit: 1 },
  { id: "deep", what: "Deep Archimedea", where: "Sanctum Anatomica", limit: 1 },
  { id: "temporal", what: "Temporal Archimedea", where: "Höllvania Central Mall", limit: 1 },
  { id: "transmuter", what: "Riven Transmuters", where: "Palladino, Iron Wake", limit: 3, cost: slivers(10) },
  { id: "acrithis", what: "10,000 Kuva", where: "Acrithis, Dormizone", limit: 1, kuva: 10000, cost: [{ n: 10, name: "Pathos Clamps", u: "/Lotus/Types/Gameplay/Duviri/Resource/DuviriDragonDropItem" }] },
  { id: "acrithis-husk", what: "14,000 Kuva", where: "Acrithis, Dormizone", limit: 3, kuva: 14000, cost: [{ n: 25, name: "Scuttler Husks", u: "/Lotus/Types/Gameplay/DuviriMITW/Resources/DuviriMurmurItemB" }] },
  { id: "flare", what: "14,000 Kuva", where: "Flare, Höllvania", limit: 3, kuva: 14000, cost: [{ n: 100, name: "Beating Heartstrings", u: "/Lotus/Types/Gameplay/1999Wf/Resources/1999ResourceDefense" }] },
  { id: "nightcap", what: "14,000 Kuva", where: "Nightcap, Fortuna", limit: 3, kuva: 14000, cost: [{ n: 75, name: "Fergolyte", u: `${M}MushroomFood` }] },
  { id: "hunhow", what: "17,000 Kuva", where: "Hunhow, Pontis Tower", limit: 3, kuva: 17000, cost: [
    { n: 35, name: "Crimson Talent", u: "/Lotus/Types/JadeShadowsPart2Mission/Gameplay/Resources/GarudaFavor" },
    { n: 35, name: "Emerald Talent", u: "/Lotus/Types/JadeShadowsPart2Mission/Gameplay/Resources/AshFavor" }] },
  { id: "melica", what: "10,500 Kuva", where: "Cephalon Melica, Zariman", limit: 4, kuva: 10500, cost: [{ n: 150, name: "Entropic Kuva", u: "/Lotus/Types/Gameplay/Zariman/Resources/EntropicKuvaItem" }] },
  { id: "zorba", what: "6,000 Kuva", where: "Aspirant Zorba, relays", limit: 7, kuva: 6000, cost: [{ n: 500, name: "Atramentum", u: "/Lotus/Types/Gameplay/Shadowgrapher/Resources/ShadowgrapherResource" }] },
];
/** Only on the list in the weeks Teshin's rotating offer is Kuva. */
export const teshinSpecial = (reward?: { name?: string; cost?: number }): Weekly[] => {
  const n = /^([\d,]+) Kuva$/i.exec(reward?.name ?? "")?.[1];
  return n ? [{ id: "teshin-special", what: `${n} Kuva`, where: "Teshin, this week's offer", limit: 1, kuva: Number(n.replace(/,/g, "")), cost: essence(reward!.cost ?? 0), std: true }] : [];
};

/** How many more times you can afford it, from your last inventory read. */
export const affordable = (w: Weekly, have: Map<string, number>) =>
  w.cost ? Math.min(...w.cost.map((c) => Math.floor((have.get(c.u) ?? 0) / c.n))) : Infinity;

/** Daily standing: 16,000 plus 500 for each mastery rank. */
export const standingCap = (mr: number) => 16000 + 500 * mr;
export const STANDING = [
  "Factions (shared)", "The Holdfasts", "Cavia", "The Hex", "Entrati", "Necraloid", "Ostron", "The Quills", "Solaris United",
  "Vox Solaris", "Ventkids", "Cephalon Simaris", "Conclave", "Nightcap", "Fornax Alliance",
];
export const STANDING_DEFAULT = STANDING.slice(0, 4);
