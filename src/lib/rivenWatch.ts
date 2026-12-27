// Background riven watcher: checks saved searches every few minutes while the app is open
// and raises a desktop notification for new listings at or below your max price.
import { useEffect } from "react";
import { auctionPrice, searchRivens, type RivenQuery } from "./market";
import { getStored, setStored, storeReady } from "./store";
import { titleCase } from "./util";

export interface RivenWatch extends RivenQuery {
  id: string;
  maxPrice: number;
  onlineOnly: boolean;
  seen: string[];   // auction ids already known
  fresh: string[];  // matches you haven't looked at yet
  lastCheck?: number;
  lastError?: string;
}

export const WATCH_KEY = "rivenWatches";
export const CHECK_EVERY_MIN = 5;

export async function checkWatch(w: RivenWatch, notify: boolean) {
  try {
    const list = await searchRivens(w);
    const matches = list.filter((a) => auctionPrice(a) <= w.maxPrice && (!w.onlineOnly || a.owner.status !== "offline"));
    const firstRun = w.lastCheck == null;
    const newOnes = matches.filter((a) => !w.seen.includes(a.id));
    if (notify && !firstRun && newOnes.length && "Notification" in window && Notification.permission === "granted") {
      const cheapest = Math.min(...newOnes.map(auctionPrice));
      new Notification(`New ${titleCase(w.weapon)} riven${newOnes.length > 1 ? "s" : ""}`, {
        body: `${newOnes.length} new listing${newOnes.length > 1 ? "s" : ""} from ${cheapest}p (max ${w.maxPrice}p)`,
        tag: `riven-${w.id}`,
      });
    }
    update(w.id, (cur) => ({
      ...cur,
      seen: [...new Set([...cur.seen, ...matches.map((a) => a.id)])].slice(-500),
      fresh: firstRun ? [] : [...new Set([...cur.fresh, ...newOnes.map((a) => a.id)])].filter((id) => matches.some((a) => a.id === id)),
      lastCheck: Date.now(),
      lastError: undefined,
    }));
    return matches;
  } catch (e) {
    update(w.id, (cur) => ({ ...cur, lastCheck: Date.now(), lastError: (e as Error).message }));
    throw e;
  }
}

function update(id: string, fn: (w: RivenWatch) => RivenWatch) {
  setStored<RivenWatch[]>(WATCH_KEY, (all = []) => all.map((w) => (w.id === id ? fn(w) : w)));
}

/** Mount once (in App) to keep watches running on every tab. */
export function useRivenWatcher() {
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      await storeReady();
      for (const w of getStored<RivenWatch[]>(WATCH_KEY) ?? []) {
        if (stop) return;
        if (w.lastCheck && Date.now() - w.lastCheck < CHECK_EVERY_MIN * 60e3 - 5e3) continue;
        await checkWatch(w, true).catch(() => {});
      }
    };
    tick();
    const t = setInterval(tick, 60e3);
    return () => { stop = true; clearInterval(t); };
  }, []);
}
