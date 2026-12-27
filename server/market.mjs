// Shared outbound HTTP helpers: identifying User-Agent and warframe.market rate limiting.
export const UA = "TennoDeck/1.0 (Warframe companion; desktop app)";

export class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

// warframe.market allows ~3 requests/second; queue every call (public and authenticated) through here.
let chain = Promise.resolve();
let last = 0;
export function marketFetch(url, init = {}) {
  const run = async () => {
    const wait = last + 350 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    return fetch(url, {
      ...init,
      headers: { "User-Agent": UA, Accept: "application/json", Platform: "pc", Language: "en", Crossplay: "true", ...init.headers },
    });
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

// Riven searches have a stricter limit of their own (about 20 in a row got refused): a handful
// may go straight away, after that one every 4 seconds. They wait here, not in the queue above,
// so other prices keep loading meanwhile.
const BURST = 5, EVERY = 4000;
let turn = 0; // when the next search would be due at the steady pace
export async function rivenSearchFetch(url, now = Date.now()) {
  turn = Math.max(turn, now - BURST * EVERY) + EVERY;
  const wait = turn - now;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  return marketFetch(url);
}
