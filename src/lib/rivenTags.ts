// What to do with each riven: a suggestion from its value, or the tag you gave it yourself.
import { getStored, setStored } from "./store";
import { badNegative, cachedSimilar, floorOf, rivenValue, statName, WANTED, type OwnedRiven } from "./rivens";

export type RivenAction = "sell" | "roll" | "hold" | "transmute";
export const ACTIONS: { id: RivenAction; label: string; tip: string }[] = [
  { id: "sell", label: "Sell as is", tip: "Its stats are worth more than an unrolled one" },
  { id: "roll", label: "Kuva target", tip: "The weapon is wanted, these stats aren't" },
  { id: "hold", label: "Hold", tip: "Could be worth something, but too few similar ones are listed to tell" },
  { id: "transmute", label: "Transmute", tip: "Worth little as it is, on a weapon few people want" },
];
export const actionLabel = (a: RivenAction | undefined) => ACTIONS.find((x) => x.id === a)?.label;

/** The stats must be worth this much more than an unrolled riven before selling beats rolling. */
const WORTH_STATS = 1.5;
/** An unrolled riven at this price means people want one for the weapon. */
export const WANTED_FLOOR = 20;
/** Fewer similar listings than this is a guess, not a price. */
const SURE = 3;

export interface Suggestion { action: RivenAction; why: string }
/** `min`: the lowest price worth a trade slot. Null until the riven's prices are loaded. */
export function suggest(r: OwnedRiven, min: number): Suggestion | null {
  if (r.veiled || !r.weapon) return null;
  const p = cachedSimilar(r), v = rivenValue(r), floor = floorOf(r.weapon.slug);
  if (!p || p.error || floor === undefined) return null;
  const wanted = floor != null && floor >= WANTED_FLOOR, bad = badNegative(r);
  const from = floor != null ? `unrolled ones start at ${floor}p` : "nobody lists an unrolled one";
  if (bad) {
    if (wanted) return { action: "roll", why: `${statName(bad)} as the negative ruins it, but ${from}` };
    if (floor == null && p.est != null && p.est >= min) return { action: "hold", why: `${statName(bad)} as the negative, and ${from}` };
    return { action: "transmute", why: `${statName(bad)} as the negative, and ${from}` };
  }
  if (p.est == null) {
    if (r.stats.filter((s) => !s.curse && WANTED.includes(s.attr?.slug ?? "")).length >= 2) return { action: "hold", why: "Good stats, but nothing similar is listed to price it by" };
    return wanted ? { action: "roll", why: `Nothing similar is listed, and ${from}` } : { action: "transmute", why: `Nothing similar is listed, and ${from}` };
  }
  const est = v!.plat;
  if (est >= min && (floor == null || est >= floor * WORTH_STATS)) {
    return p.count >= SURE ? { action: "sell", why: `Similar ones ask about ${est}p; ${from}` }
      : { action: "hold", why: `About ${est}p, but only ${p.count} similar ${p.count === 1 ? "one is" : "ones are"} listed` };
  }
  if (wanted) return { action: "roll", why: `These stats add little (about ${est}p), but ${from}` };
  return est >= min ? { action: "sell", why: `About ${est}p; ${from}` } : { action: "transmute", why: `About ${est}p, and ${from}` };
}

// ---------- your own tags ----------
export const TAG_KEY = "rivenTags";
type Tags = Record<string, { tag: RivenAction; rolls: number }>;
/** A reroll changes the stats, so your tag only outlives it when it said to keep rolling. */
export function ownTag(r: OwnedRiven): RivenAction | undefined {
  const t = getStored<Tags>(TAG_KEY)?.[r.key];
  return t && (t.tag === "roll" || t.rolls === r.rerolls) ? t.tag : undefined;
}
/** undefined goes back to the suggestion. */
export const setTag = (r: OwnedRiven, tag: RivenAction | undefined) => setStored<Tags>(TAG_KEY, (m = {}) => {
  const { [r.key]: _, ...rest } = m;
  return tag ? { ...rest, [r.key]: { tag, rolls: r.rerolls } } : rest;
});
export const actionOf = (r: OwnedRiven, min: number): RivenAction | undefined => ownTag(r) ?? suggest(r, min)?.action;
