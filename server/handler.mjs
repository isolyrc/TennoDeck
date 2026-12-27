// Shared request handler used by both the Vite dev server and the standalone server.
// It proxies the public APIs (avoids CORS, adds caching + rate limiting) and stores
// your personal settings in data/store.json.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bus, gameState, startGameWatch } from "./game.mjs";
import { HttpError, marketFetch, rivenSearchFetch, UA } from "./market.mjs";
import * as wfm from "./wfm.mjs";
import * as inventory from "./inventory.mjs";
import { initPlat, platHistory } from "./plat.mjs";
import * as relics from "./relics.mjs";
import * as rivenCycle from "./rivenCycle.mjs";
import { getWorldState } from "./worldstate.mjs";

// The game-memory inventory reader: on in the desktop app, off when running in a browser.
const memory = process.env.TENNO_MEMORY === "1" ? await import("./memoryReader.mjs").catch(() => null) : null;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The desktop app sets TENNO_DATA_DIR to its user-data folder (the install folder isn't writable).
const DATA_DIR = process.env.TENNO_DATA_DIR || path.join(ROOT, "data");
const STORE_FILE = path.join(DATA_DIR, "store.json");

memory?.initMemory(DATA_DIR);
initPlat(DATA_DIR); // before the log is read, so trades already in it are added
if (process.env.TENNO_NO_GAME !== "1") startGameWatch(); // off in update test builds
wfm.initWfm(DATA_DIR);
inventory.initInventory(DATA_DIR);
rivenCycle.initRivenCycle(DATA_DIR);

// ---------- tiny TTL cache ----------
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

function marketTtl(p) {
  if (p.startsWith("v2/items")) return 6 * 3600e3;
  if (p.startsWith("v2/riven/")) return 24 * 3600e3;
  if (p.startsWith("v1/auctions/search")) return 90e3;
  return 45e3; // orders
}

async function upstreamJson(res, label) {
  if (!res.ok) throw new HttpError(502, `${label} responded ${res.status}`);
  return res.json();
}

/** Typical price paid (volume-weighted median) and copies sold, per rank (or refinement), over 48 hours and 7 days. */
export function salesByRank(j) {
  const closed = j?.payload?.statistics_closed ?? {};
  const out = {};
  const sum = (rows, p, v) => {
    const acc = {};
    for (const x of rows ?? []) {
      if (!(x.volume > 0) || !(x.median > 0)) continue;
      const a = (acc[x.mod_rank ?? x.subtype ?? 0] ??= { plat: 0, n: 0 });
      a.plat += x.median * x.volume;
      a.n += x.volume;
    }
    for (const [rank, a] of Object.entries(acc)) Object.assign((out[rank] ??= { p48: null, v48: 0, p7: null, v7: 0 }), { [p]: Math.round((a.plat / a.n) * 10) / 10, [v]: a.n });
  };
  sum(closed["48hours"], "p48", "v48");
  const week = Date.now() - 7 * 86400e3;
  sum((closed["90days"] ?? []).filter((x) => Date.parse(x.datetime) >= week), "p7", "v7");
  return out;
}

// ---------- helpers ----------
function send(res, status, body) {
  const isStr = typeof body === "string";
  res.statusCode = status;
  res.setHeader("Content-Type", isStr ? "text/plain; charset=utf-8" : "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(isStr ? body : JSON.stringify(body));
}

function readBody(req, limit = 5e6) {
  return new Promise((resolve, reject) => {
    let s = "";
    req.on("data", (d) => { s += d; if (s.length > limit) reject(new HttpError(413, "Body too large")); });
    req.on("end", () => resolve(s));
    req.on("error", reject);
  });
}

// ---------- routes ----------
/** @returns {Promise<boolean>} true when the request was handled */
export async function handle(req, res) {
  const url = new URL(req.url, "http://localhost");
  const p = url.pathname;
  if (!p.startsWith("/api/") && !p.startsWith("/local/")) return false;

  try {
    // Only Tenno Deck's own page may change things. Other websites open in your browser can't
    // add the custom header without a CORS preflight (which this server never approves).
    if (p.startsWith("/local/") && req.method !== "GET") {
      const origin = req.headers.origin;
      const host = req.headers.host;
      if (req.headers["x-tenno"] !== "1" || (origin && origin !== `http://${host}`)) {
        throw new HttpError(403, "Forbidden");
      }
    }

    // warframe.market passthrough (read-only, allow-listed paths)
    if (p.startsWith("/api/market/")) {
      const rest = p.slice("/api/market/".length) + url.search;
      if (!/^(v2\/(items|riven\/weapons|riven\/attributes|orders\/item\/[a-z0-9_]+\/top)|v1\/auctions\/search)/.test(rest)) {
        throw new HttpError(400, "Path not allowed");
      }
      const data = await cached(`m:${rest}`, marketTtl(rest), async () =>
        upstreamJson(await (rest.startsWith("v1/auctions/search") ? rivenSearchFetch : marketFetch)(`https://api.warframe.market/${rest}`), "warframe.market"));
      return send(res, 200, data), true;
    }

    // What an item really sold for on warframe.market, per rank or refinement: {"0": {p48, v48, p7, v7}} (price, copies sold)
    const stats = p.match(/^\/api\/market-stats\/([a-z0-9_]+)$/);
    if (stats) {
      const data = await cached(`s:${stats[1]}`, 6 * 3600e3, async () => {
        const r = await marketFetch(`https://api.warframe.market/v1/items/${stats[1]}/statistics`);
        // A refusal is passed on as it is, so a long scan knows to stop.
        if (r.status === 403 || r.status === 429) throw new HttpError(429, "warframe.market is refusing requests for now. Try again in a while.");
        return salesByRank(await upstreamJson(r, "warframe.market"));
      });
      return send(res, 200, data), true;
    }

    // World state (warframestat.us, or DE's file parsed locally when that is down)
    if (p === "/api/worldstate") {
      let data;
      try { data = await getWorldState(); } catch (e) { throw new HttpError(502, String(e?.message ?? e)); }
      return send(res, 200, data), true;
    }

    // Holdfasts / Cavia / Hex bounties (warframestat.us leaves these empty; browse.wf reads them from the game's world state)
    if (p === "/api/bounties") {
      const data = await cached("bounties", 5 * 60e3, async () =>
        upstreamJson(await fetch("https://oracle.browse.wf/bounty-cycle", { headers: { "User-Agent": UA } }), "browse.wf"));
      return send(res, 200, data), true;
    }

    // Arbitration schedule (warframestat's arbitration feed is often stale; browse.wf publishes the real rotation)
    if (p === "/api/arbitration") {
      const rows = await cached("arbys", 6 * 3600e3, async () => {
        const r = await fetch("https://browse.wf/arbys.txt", { headers: { "User-Agent": UA } });
        if (!r.ok) throw new HttpError(502, `browse.wf responded ${r.status}`);
        return (await r.text()).trim().split(/\r?\n/).map((l) => {
          const [t, node] = l.split(",");
          return { start: Number(t) * 1000, node };
        });
      });
      const now = Date.now();
      const i = rows.findIndex((x) => x.start > now);
      const from = Math.max(0, (i === -1 ? rows.length : i) - 1);
      return send(res, 200, rows.slice(from, from + 8)), true;
    }

    // Personal store (settings and watchlists)
    if (p === "/local/store") {
      if (req.method === "PUT") {
        const body = JSON.parse(await readBody(req));
        await fs.mkdir(path.dirname(STORE_FILE), { recursive: true });
        await fs.writeFile(STORE_FILE + ".tmp", JSON.stringify(body, null, 2));
        await fs.rename(STORE_FILE + ".tmp", STORE_FILE);
        return send(res, 200, { ok: true }), true;
      }
      try {
        return send(res, 200, JSON.parse(await fs.readFile(STORE_FILE, "utf8"))), true;
      } catch (e) {
        if (e.code === "ENOENT") return send(res, 200, {}), true; // first start
        if (!(e instanceof SyntaxError)) throw e; // busy: the page tries again
        await fs.copyFile(STORE_FILE, STORE_FILE + ".bad").catch(() => {}); // damaged: keep a copy, start fresh
        return send(res, 200, {}), true;
      }
    }

    // What the game log and process list tell us (nothing is sent anywhere)
    if (p === "/local/game") return send(res, 200, gameState()), true;

    // Live events for the UI: whispers, game state, warframe.market session/status
    if (p === "/local/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      const push = (type) => (data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
      const handlers = { whisper: push("whisper"), game: push("game"), wfm: push("wfm"), inventory: push("inventory"), relic: push("relic"), riven: push("riven"), memory: push("memory"), plat: push("plat"), update: push("update") };
      for (const [k, h] of Object.entries(handlers)) bus.on(k, h);
      handlers.wfm(wfm.session());
      const ping = setInterval(() => res.write(": ping\n\n"), 25e3);
      req.on("close", () => {
        clearInterval(ping);
        for (const [k, h] of Object.entries(handlers)) bus.off(k, h);
      });
      return true;
    }

    // Platinum from in-game trades
    if (p === "/local/plat" && req.method === "GET") return send(res, 200, await platHistory()), true;

    // Window and startup settings (desktop app only; null in a browser)
    if (p === "/local/app" && req.method === "GET") return send(res, 200, globalThis.__tennoApp?.get() ?? null), true;
    if (p === "/local/app" && req.method === "POST") return send(res, 200, globalThis.__tennoApp?.set(JSON.parse((await readBody(req)) || "{}")) ?? null), true;

    // In-app updates (desktop app only; electron/updater.mjs)
    if (p === "/local/update" && req.method === "GET") return send(res, 200, globalThis.__tennoUpdate?.state() ?? null), true;
    if ((p === "/local/update/check" || p === "/local/update/install") && req.method === "POST") {
      const up = globalThis.__tennoUpdate;
      if (!up) throw new HttpError(404, "Updating only works in the desktop app.");
      return send(res, 200, await (p.endsWith("/check") ? up.check() : up.install())), true;
    }

    // A Windows notification from the desktop app (it does nothing in a browser)
    if (p === "/local/notify" && req.method === "POST") {
      const b = JSON.parse((await readBody(req)) || "{}");
      bus.emit("notify", { title: String(b.title ?? "").slice(0, 100), body: String(b.body ?? "").slice(0, 300) });
      return send(res, 200, { ok: true }), true;
    }

    // Lets the UI test alerts without waiting for a real whisper
    if (p === "/local/test-whisper" && req.method === "POST") {
      bus.emit("whisper", { from: "Test Tenno", at: Date.now(), test: true });
      return send(res, 200, { ok: true }), true;
    }

    // ---------- relic reward scanner ----------
    if (p === "/local/relics" && req.method === "GET") {
      return send(res, 200, {
        available: relics.scannerAvailable(),
        hotkey: globalThis.__tennoRelicHotkey?.() ?? null,
        history: relics.relicHistory(),
        game: gameState(),
      }), true;
    }
    if (p === "/local/relics/scan" && req.method === "POST") {
      const body = JSON.parse((await readBody(req)) || "{}");
      const delay = Math.min(10e3, Math.max(0, Number(body.delay) || 0));
      return send(res, 200, await relics.runScan({ reason: "manual", delays: [delay] })), true;
    }
    if (p === "/local/relics/test" && req.method === "POST") {
      bus.emit("relic", { type: "result", result: relics.testResult() });
      return send(res, 200, { ok: true }), true;
    }
    if (p === "/local/relics/prefs" && req.method === "POST") {
      bus.emit("relic:prefs");
      return send(res, 200, { ok: true }), true;
    }

    // ---------- riven cycling helper ----------
    if (p === "/local/rivens/cycle" && req.method === "GET") {
      return send(res, 200, {
        available: rivenCycle.rivenScannerAvailable(),
        hotkey: globalThis.__tennoRivenHotkey?.() ?? null,
        history: rivenCycle.rivenHistory(),
        calibration: rivenCycle.rivenCalibration(),
        game: gameState(),
      }), true;
    }
    if (p === "/local/rivens/cycle/scan" && req.method === "POST") {
      const body = JSON.parse((await readBody(req)) || "{}");
      const delay = Math.min(10e3, Math.max(0, Number(body.delay) || 0));
      return send(res, 200, await rivenCycle.runRivenScan({ reason: "manual", delays: [delay] })), true;
    }
    if (p === "/local/rivens/cycle/test" && req.method === "POST") {
      bus.emit("riven", { type: "result", result: rivenCycle.testResult() });
      return send(res, 200, { ok: true }), true;
    }
    if (p === "/local/rivens/cycle/reset" && req.method === "POST") {
      const body = JSON.parse((await readBody(req)) || "{}");
      rivenCycle.resetCalibration(body.ref || null);
      return send(res, 200, { ok: true }), true;
    }

    // ---------- inventory (imported from files on this PC) ----------
    if (p === "/local/inventory" && req.method === "GET") return send(res, 200, { ...(await inventory.getInventory()), memory: memory?.memoryStatus() ?? null }), true;
    if (p === "/local/inventory/read-game" && req.method === "POST") {
      if (!memory) throw new HttpError(404, "Reading from the game only works in the desktop app.");
      return send(res, 200, { ...(await memory.readNow("manual")), memory: memory.memoryStatus() }), true;
    }
    if (p === "/local/inventory/read-game-settings" && req.method === "POST") {
      if (!memory) throw new HttpError(404, "Reading from the game only works in the desktop app.");
      memory.setReading(JSON.parse((await readBody(req)) || "{}"));
      return send(res, 200, memory.memoryStatus()), true;
    }
    if (p === "/local/inventory" && req.method === "DELETE") return send(res, 200, await inventory.clearInventory()), true;
    if (p === "/local/inventory/import-aleca" && req.method === "POST") return send(res, 200, await inventory.importAlecaFrame()), true;
    if (p === "/local/inventory/import-file" && req.method === "POST") {
      const body = JSON.parse(await readBody(req, 80e6));
      return send(res, 200, await inventory.importUpload(body.name, body.data)), true;
    }

    // ---------- warframe.market account ----------
    if (p.startsWith("/local/wfm/")) {
      const r = p.slice("/local/wfm/".length);
      const body = req.method === "GET" || req.method === "DELETE" ? null : JSON.parse((await readBody(req)) || "{}");
      if (r === "session" && req.method === "GET") return send(res, 200, wfm.session()), true;
      if (r === "login" && req.method === "POST") return send(res, 200, await wfm.login(String(body.email || "").trim(), String(body.password || ""))), true;
      if (r === "logout" && req.method === "POST") { await wfm.logout(); return send(res, 200, wfm.session()), true; }
      if (r === "status" && req.method === "POST") return send(res, 200, await wfm.setMode(body.mode, body.idle, body.autoTrade)), true;
      if (r === "orders" && req.method === "GET") return send(res, 200, await wfm.api("GET", "orders/my")), true;
      if (r === "order" && req.method === "POST") return send(res, 200, await wfm.api("POST", "order", body)), true;
      if (r === "auctions" && req.method === "GET") return send(res, 200, await wfm.myAuctions()), true;
      if (r === "auction" && req.method === "POST") return send(res, 200, (await wfm.createAuction(body)) ?? {}), true;
      const am = r.match(/^auction\/([0-9a-f]{24})(\/close)?$/);
      if (am && am[2] && req.method === "POST") return send(res, 200, (await wfm.closeAuction(am[1])) ?? {}), true;
      if (am && !am[2] && req.method === "PATCH") return send(res, 200, (await wfm.updateAuction(am[1], body)) ?? {}), true;
      const m = r.match(/^order\/([0-9a-f]{24})(\/close)?$/);
      if (m && m[2] && req.method === "POST") return send(res, 200, await wfm.api("POST", `order/${m[1]}/close`, body)), true;
      if (m && !m[2] && req.method === "PATCH") return send(res, 200, await wfm.api("PATCH", `order/${m[1]}`, body)), true;
      if (m && !m[2] && req.method === "DELETE") return send(res, 200, await wfm.api("DELETE", `order/${m[1]}`)), true;
      throw new HttpError(404, "Not found");
    }

    throw new HttpError(404, "Not found");
  } catch (e) {
    send(res, e instanceof HttpError ? e.status : 500, { error: e.message || String(e) });
    return true;
  }
}
