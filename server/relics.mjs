// Relic reward scans: prices each recognised reward and keeps a short history.
// The scanning itself (screen capture + OCR) is registered by the desktop app via setScanner().
import { bus } from "./game.mjs";
import { getInventory } from "./inventory.mjs";
import { marketFetch } from "./market.mjs";

let scanner = null; // async (opts) => { n, slots: [{ rect, text, match }] , display }
export const setScanner = (fn) => {
  scanner = fn;
  // Load the item list now so the first reward scan only waits for prices.
  setTimeout(() => wfmItems().catch(() => {}), 3000);
};
export const scannerAvailable = () => !!scanner;

const history = [];
export const relicHistory = () => history;

// ---------- prices ----------
let items = null;
let itemsAt = 0;
export async function wfmItems() {
  if (!items || Date.now() - itemsAt > 6 * 3600e3) {
    const r = await marketFetch("https://api.warframe.market/v2/items");
    const j = await r.json();
    items = new Map(j.data.map((i) => [i.slug, i]));
    itemsAt = Date.now();
  }
  return items;
}
const priceCache = new Map();
async function lowestSell(slug) {
  const c = priceCache.get(slug);
  if (c && Date.now() - c.at < 15 * 60e3) return c.p;
  const r = await marketFetch(`https://api.warframe.market/v2/orders/item/${slug}/top`);
  const j = await r.json();
  const p = j.data?.sell?.[0]?.platinum ?? null;
  priceCache.set(slug, { p, at: Date.now() });
  return p;
}

async function ownedCounter() {
  const snap = await getInventory().catch(() => null);
  const d = snap?.data;
  if (!d) return () => null;
  const counts = new Map();
  for (const list of [d.misc, d.recipes]) for (const [u, c] of list) counts.set(u, (counts.get(u) ?? 0) + c);
  return (ref) => (ref ? counts.get(ref) ?? 0 : null);
}

export async function priceSlots(slots) {
  const map = await wfmItems().catch(() => new Map());
  const owned = await ownedCounter();
  return Promise.all(slots.map(async (s) => {
    const m = s.match;
    if (!m) return { rect: s.rect, name: null, text: s.text };
    const it = m.slug ? map.get(m.slug) : null;
    let plat = null;
    if (m.slug) { try { plat = await lowestSell(m.slug); } catch { /* offline */ } }
    return {
      rect: s.rect, name: m.name, slug: m.slug, score: m.score, plat,
      ducats: it?.ducats ?? null, vaulted: !!it?.vaulted, owned: owned(it?.gameRef ?? m.u),
    };
  }));
}

/** Runs a scan now (or after a delay) and publishes the result. Retries while the cards are still animating in. */
let busy = false;
export async function runScan({ reason = "manual", delays = [0] } = {}) {
  if (!scanner) throw new Error("Relic scanning works in the Tenno Deck desktop app.");
  if (busy) return null;
  busy = true;
  try {
    let res = null;
    let waited = 0;
    for (const d of delays) {
      if (d > waited) { await new Promise((r) => setTimeout(r, d - waited)); waited = d; }
      res = await scanner();
      if (res.n > 0 && !res.partial) break;
    }
    if (!res || res.n === 0) {
      const empty = { at: Date.now(), reason, n: 0, slots: [], ms: res?.ms ?? 0 };
      bus.emit("relic", { type: "result", result: empty });
      return empty;
    }
    const slots = await priceSlots(res.slots);
    const result = { at: Date.now(), reason, n: res.n, partial: !!res.partial, slots, ms: res.ms, display: res.display };
    history.unshift(result);
    if (history.length > 30) history.length = 30;
    bus.emit("relic", { type: "result", result });
    return result;
  } finally {
    busy = false;
  }
}

/** A made-up result, to check the overlay's position and look. */
export function testResult() {
  const xs = [0.245, 0.372, 0.499, 0.626];
  const demo = [
    ["Akstiletto Prime Barrel", 12, 45, 0], ["Forma Blueprint", null, null, 3],
    ["Trinity Prime Systems Blueprint", 35, 100, 1], ["Nikana Prime Blueprint", 6, 15, 2],
  ];
  return {
    at: Date.now(), reason: "test", n: 4, test: true, ms: 0,
    slots: demo.map(([name, plat, ducats, owned], i) => ({ rect: { x: xs[i], y: 0.35, width: 0.122, height: 0.083 }, name, plat, ducats, owned, vaulted: i === 2 })),
  };
}

// Automatic scans when the reward screen opens; hide when it closes.
let autoEnabled = true;
export const setAutoScan = (on) => { autoEnabled = !!on; };
bus.on("relic:trigger", ({ source }) => {
  if (!autoEnabled || !scanner) return;
  runScan({ reason: source === "dbwin" ? "reward screen" : "reward screen (log)", delays: [1300, 2600, 4200] }).catch(() => {});
});
bus.on("relic:close", () => bus.emit("relic", { type: "hide" }));
