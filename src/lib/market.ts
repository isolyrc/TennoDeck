import { getJSON } from "./util";

export interface MarketItem {
  id: string;
  slug: string;
  gameRef?: string;
  tags?: string[];
  ducats?: number;
  vaulted?: boolean;
  maxRank?: number;
  subtypes?: string[];
  bulkTradable?: boolean;
  maxCharges?: number;
  maxAmberStars?: number;
  maxCyanStars?: number;
  i18n: { en: { name: string; icon?: string; thumb?: string } };
}
export interface MarketOrder {
  id: string;
  type: "sell" | "buy";
  platinum: number;
  quantity: number;
  rank?: number;
  subtype?: string;
  user: { ingameName: string; slug: string; reputation: number; status: "ingame" | "online" | "offline" };
}
export interface RivenWeapon {
  slug: string; group: string; rivenType: string; disposition: number; reqMasteryRank: number;
  i18n: { en: { name: string; thumb?: string } };
}
export interface RivenAttribute {
  slug: string; gameRef?: string; prefix?: string; suffix?: string; exclusiveTo?: string[]; positiveOnly?: boolean; negativeOnly?: boolean; unit?: string;
  i18n: { en: { name: string } };
}
export interface Auction {
  id: string;
  buyout_price: number | null;
  starting_price: number;
  top_bid: number | null;
  is_direct_sell: boolean;
  created: string;
  updated: string;
  owner: { ingame_name: string; status: "ingame" | "online" | "offline"; reputation: number };
  item: {
    name: string; weapon_url_name: string; re_rolls: number; polarity: string; mastery_level: number; mod_rank: number;
    attributes: { url_name: string; value: number; positive: boolean }[];
  };
}

const memo = new Map<string, Promise<unknown>>();
function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (!memo.has(key)) memo.set(key, fn().catch((e) => { memo.delete(key); throw e; }));
  return memo.get(key) as Promise<T>;
}

export const getItems = () =>
  once("items", async () => (await getJSON<{ data: MarketItem[] }>("/api/market/v2/items")).data
    .sort((a, b) => a.i18n.en.name.localeCompare(b.i18n.en.name)));

export const getRivenWeapons = () =>
  once("rw", async () => (await getJSON<{ data: RivenWeapon[] }>("/api/market/v2/riven/weapons")).data
    .sort((a, b) => a.i18n.en.name.localeCompare(b.i18n.en.name)));

export const getRivenAttributes = () =>
  once("ra", async () => (await getJSON<{ data: RivenAttribute[] }>("/api/market/v2/riven/attributes")).data
    .sort((a, b) => a.i18n.en.name.localeCompare(b.i18n.en.name)));

export async function getTopOrders(slug: string, rank?: number | null) {
  const q = rank != null ? `?rank=${rank}` : "";
  const r = await getJSON<{ data: { sell: MarketOrder[]; buy: MarketOrder[] } }>(`/api/market/v2/orders/item/${slug}/top${q}`);
  return r.data;
}

export interface RivenQuery {
  weapon: string;
  positive: string[];
  negative: string; // "" = any, "none" = must have no negative, otherwise attribute slug
  sort?: "price_asc" | "price_desc" | "positive_attr_asc" | "positive_attr_desc";
  directOnly?: boolean;
  /** Only rivens rerolled at most this often (0 = unrolled). */
  maxRolls?: number;
}

export async function searchRivens(q: RivenQuery) {
  const p = new URLSearchParams({ type: "riven", weapon_url_name: q.weapon, sort_by: q.sort || "price_asc" });
  if (q.positive.length) p.set("positive_stats", q.positive.join(","));
  if (q.negative && q.negative !== "none") p.set("negative_stats", q.negative);
  if (q.directOnly) p.set("buyout_policy", "direct");
  if (q.maxRolls != null) p.set("re_rolls_max", String(q.maxRolls));
  const r = await getJSON<{ payload: { auctions: Auction[] } }>(`/api/market/v1/auctions/search?${p}`);
  let list = r.payload.auctions.filter((a) => a.item.weapon_url_name === q.weapon);
  if (q.negative === "none") list = list.filter((a) => a.item.attributes.every((x) => x.positive));
  return list;
}

export const auctionPrice = (a: Auction) => a.buyout_price ?? a.top_bid ?? a.starting_price;

/** Disposition shown as 1-5 dots like in-game. */
export function dispositionDots(d: number) {
  if (d < 0.7) return 1;
  if (d < 0.9) return 2;
  if (d <= 1.1) return 3;
  if (d <= 1.3) return 4;
  return 5;
}
