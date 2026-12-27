// Your own riven auctions on warframe.market.
import { local, useWfm } from "./local";
import type { Auction } from "./market";
import type { OwnedRiven, RivenStat } from "./rivens";
import { useAsync } from "./util";

/** Same shape as a public auction, except that owner is only an ID here. */
export interface MyAuction extends Omit<Auction, "owner"> { visible: boolean; note_raw?: string; minimal_reputation?: number }
export interface AuctionTerms { starting_price: number; buyout_price: number | null; note: string; minimal_reputation?: number }

/** undefined while loading, or when you aren't signed in. */
export function useMyAuctions() {
  const [wfm] = useWfm();
  const signedIn = !!wfm?.loggedIn;
  const lastTrade = wfm?.tradeLog?.[0]?.at; // a trade may have removed a listing
  const q = useAsync(() => (signedIn ? local<MyAuction[]>("GET", "/local/wfm/auctions") : Promise.resolve(undefined)), [signedIn, lastTrade]);
  return { ...q, signedIn, known: !!wfm };
}

const statKey = (slug: string, positive: boolean) => `${positive ? "+" : "-"}${slug}`;
const sameStats = (a: MyAuction, r: OwnedRiven) => {
  const mine = r.stats.map((s) => statKey(s.attr?.slug ?? s.tag, !s.curse)).sort().join();
  return a.item.attributes.map((x) => statKey(x.url_name, x.positive)).sort().join() === mine;
};
/** The auction that sells this riven: same weapon, rolls and stats. */
export const auctionFor = (r: OwnedRiven, list: MyAuction[] | undefined) =>
  list?.find((a) => a.item.weapon_url_name === r.weapon?.slug && a.item.re_rolls === r.rerolls && sameStats(a, r));

/** A stat the way warframe.market stores it: 142.3, -48.5, or 1.45 / 0.55 for faction damage. */
export function marketValue(s: RivenStat): number | null {
  if (s.shown == null) return null;
  if (s.attr?.unit === "multiply") return Number((1 + s.shown).toFixed(2));
  return Number((s.attr?.unit === "percent" ? s.shown * 100 : s.shown).toFixed(1));
}

const POLARITY: Record<string, string> = { AP_ATTACK: "madurai", AP_DEFENSE: "vazarin", AP_TACTIC: "naramon" };

/** Why this riven can't be listed, or null if it can. */
export function cantSell(r: OwnedRiven) {
  if (r.veiled || !r.weapon) return "Only unveiled rivens for a known weapon can be listed";
  if (r.stats.some((s) => !s.attr)) return "warframe.market doesn't know one of this riven's stats yet";
  if (!r.polarity || !POLARITY[r.polarity]) return "This riven's polarity can't be listed on warframe.market";
  if (r.mr == null) return "This riven's mastery rank is missing; read your inventory again";
  return null;
}

export function sellRiven(r: OwnedRiven, name: string, values: number[], terms: AuctionTerms) {
  return local("POST", "/local/wfm/auction", {
    ...terms,
    item: {
      weapon_url_name: r.weapon!.slug, name: name.trim().toLowerCase(), mastery_level: r.mr, mod_rank: r.rank, re_rolls: r.rerolls,
      polarity: POLARITY[r.polarity!],
      attributes: r.stats.map((s, i) => ({ url_name: s.attr!.slug, positive: !s.curse, value: values[i] })),
    },
  });
}
export const saveAuction = (id: string, terms: AuctionTerms & { visible: boolean }) => local("PATCH", `/local/wfm/auction/${id}`, terms);
export const removeAuction = (id: string) => local("POST", `/local/wfm/auction/${id}/close`, {});
