// Your own warframe.market orders, shared by the Market tabs.
import type { MarketItem, MarketOrder } from "./market";
import { setStored } from "./store";

export interface MyOrder {
  id: string; type: "sell" | "buy"; platinum: number; quantity: number; perTrade?: number; visible: boolean;
  itemId: string; rank?: number; subtype?: string; charges?: number; amberStars?: number; cyanStars?: number; updatedAt: string;
}
export type MarketTab = "orders" | "prices" | "goal" | "invest";
export interface PriceTarget { slug: string; rank: number; subtype: string | null }

// The My orders search box: kept while the app runs, not between launches.
let search = "";
export const getOrderSearch = () => search;
export const setOrderSearch = (v: string) => { search = v; };

/** Opens Market > Prices & listing on an item (from anywhere in the app). */
export function openPrices(t: PriceTarget) {
  setStored("priceTarget", t);
  setStored<MarketTab>("marketTab", "prices");
  setStored("tab", "trade");
}
/** Opens Market > My orders with the search box filled in. */
export function openOrders(name: string) {
  search = name;
  setStored("orderFilter", { type: "all", vis: "all" });
  setStored<{ on: boolean; plat: number }>("minPlat", (f) => ({ plat: f?.plat ?? 30, on: false })); // it may be under the minimum
  setStored<MarketTab>("marketTab", "orders");
  setStored("tab", "trade");
}

/** The extra fields warframe.market wants for some kinds of items. */
export const orderExtras = (item: MarketItem, o: { rank: number; subtype: string; perTrade: number }) => ({
  ...(item.maxRank != null ? { rank: o.rank } : {}),
  ...(item.subtypes?.length ? { subtype: o.subtype } : {}),
  ...(item.bulkTradable ? { perTrade: o.perTrade } : {}),
  ...(item.maxCharges != null ? { charges: item.maxCharges } : {}),
  ...(item.maxAmberStars != null ? { amberStars: 0 } : {}),
  ...(item.maxCyanStars != null ? { cyanStars: 0 } : {}),
});

/** A message to paste in game chat to buy or sell. */
export function whisper(o: MarketOrder, item: string) {
  const verb = o.type === "sell" ? "buy" : "sell";
  const rank = o.rank != null ? ` (rank ${o.rank})` : "";
  return `/w ${o.user.ingameName} Hi! I want to ${verb}: "${item}${rank}" for ${o.platinum} platinum. (warframe.market)`;
}
