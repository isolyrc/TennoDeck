// World state: warframestat.us first; if it fails, parse DE's own world state file locally.
// DE's file lives on api.warframe.com, the same host as game login, so it is fetched at most once a
// minute and left alone for 15 minutes after any 403/429.
import { UA } from "./market.mjs";

const DE_URL = "https://api.warframe.com/cdn/worldState.php";
const WFSTAT_URL = "https://api.warframestat.us/pc/?language=en";
const DE_MIN_GAP = 60e3;
const DE_BACKOFF = 15 * 60e3;
const WFSTAT_RETRY = 10 * 60e3;

let parser = null;
let last = null; // { at, data, source }
let deNext = 0;
let wfstatDownUntil = 0;

async function parse(text) {
  if (!parser) {
    await import("reflect-metadata");
    const mod = await import("warframe-worldstate-parser");
    parser = mod.default ?? mod.WorldState;
  }
  const ws = typeof parser.build === "function" ? await parser.build(text) : new parser(text);
  return JSON.parse(JSON.stringify(ws));
}

async function fromWfstat() {
  const r = await fetch(WFSTAT_URL, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`warframestat.us responded ${r.status}`);
  return r.json();
}

async function fromDe() {
  if (Date.now() < deNext) throw new Error("waiting before asking DE again");
  deNext = Date.now() + DE_MIN_GAP;
  const r = await fetch(DE_URL, { headers: { "User-Agent": UA } });
  if (r.status === 403 || r.status === 429) {
    deNext = Date.now() + DE_BACKOFF;
    throw new Error(`DE responded ${r.status}; pausing for 15 minutes`);
  }
  if (!r.ok) throw new Error(`DE responded ${r.status}`);
  return parse(await r.text());
}

/** Returns warframestat-shaped world state, or throws if no source works and nothing is cached. */
export async function getWorldState() {
  const now = Date.now();
  if (last && now - last.at < (last.source === "de" ? DE_MIN_GAP : 20e3)) return last.data;
  let err;
  if (now >= wfstatDownUntil) {
    try {
      const data = await fromWfstat();
      last = { at: now, data, source: "warframestat" };
      return data;
    } catch (e) {
      err = e;
      wfstatDownUntil = now + WFSTAT_RETRY;
    }
  }
  try {
    const data = await fromDe();
    last = { at: now, data, source: "de" };
    return data;
  } catch (e) {
    err ??= e;
    if (last) return last.data; // keep showing the last good copy
    throw err;
  }
}
