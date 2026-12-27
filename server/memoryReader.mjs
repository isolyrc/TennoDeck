// Keeps the inventory current by reading it from the running game (read-only,
// AlecaFrame-style; see memoryWorker.mjs).
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { bus, gameState } from "./game.mjs";
import { importParsed } from "./inventory.mjs";
import { HttpError } from "./market.mjs";

const SOURCE = "Game";
const MIN_GAP = 3 * 60e3;      // never read more often than this automatically
const PERIODIC = 10 * 60e3;   // while playing
const S = { status: "idle", lastReadAt: null, lastError: null, lastStats: null, enabled: false, auto: true, nextAt: null };
let busy = false;
let timer = null;

// Your choice, in data/memory.json. Off until you turn it on; versions before 1.0 always read, so for
// anyone coming from one of those (they already have settings) it stays on.
let file = "";
const save = () => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ enabled: S.enabled, auto: S.auto })); } catch (e) { console.error("Saving the reading choice failed", e); } };
export function initMemory(dataDir) {
  file = path.join(dataDir, "memory.json");
  if (fs.existsSync(file)) {
    try { const p = JSON.parse(fs.readFileSync(file, "utf8")); S.enabled = p.enabled === true; S.auto = p.auto !== false; } catch { /* unreadable: stays off */ }
  } else {
    S.enabled = fs.existsSync(path.join(dataDir, "store.json"));
    save();
  }
}

export const memoryStatus = () => ({ available: true, ...S, busy });

function warframePid() {
  return new Promise((resolve) => {
    execFile("tasklist", ["/FI", "IMAGENAME eq Warframe.x64.exe", "/NH", "/FO", "CSV"], { windowsHide: true }, (err, out) => {
      const m = !err && out.match(/"Warframe\.x64\.exe","(\d+)"/);
      resolve(m ? Number(m[1]) : null);
    });
  });
}

function runWorker(pid) {
  // Packaged app: run from the unpacked copy so koffi's native module loads.
  const file = fileURLToPath(new URL("./memoryWorker.mjs", import.meta.url)).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  return new Promise((resolve, reject) => {
    const w = new Worker(file, { workerData: { pid } });
    const kill = setTimeout(() => { w.terminate(); reject(new Error("Reading took too long and was stopped.")); }, 120e3);
    w.once("message", (m) => { clearTimeout(kill); resolve(m); w.terminate(); });
    w.once("error", (e) => { clearTimeout(kill); reject(e); });
  });
}

export async function readNow(reason = "manual") {
  if (!S.enabled) throw new HttpError(403, "Reading from the game is turned off.");
  if (busy) throw new HttpError(409, "Already reading.");
  const g = gameState();
  if (!g.running) throw new HttpError(409, "Warframe isn't running.");
  if (!g.loggedIn) throw new HttpError(409, "Log in to Warframe first.");
  const pid = await warframePid();
  if (!pid) throw new HttpError(409, "Warframe isn't running.");
  busy = true;
  S.status = "reading";
  bus.emit("memory", memoryStatus());
  try {
    const m = await runWorker(pid);
    if (m.type === "error") {
      throw new HttpError(500, m.message === "access-denied"
        ? "Windows refused access. If Warframe runs as administrator, run Tenno Deck as administrator too."
        : m.message);
    }
    S.lastStats = m.stats;
    if (!m.text) {
      throw new HttpError(404, "No inventory found in the game yet. Finish a mission or visit a relay, then try again.");
    }
    const snap = await importParsed(SOURCE, JSON.parse(m.text), { keepMissing: true });
    S.lastReadAt = Date.now();
    S.lastError = null;
    S.status = snap.older ? "partial" : "ok";
    return { ...snap, reason };
  } catch (e) {
    S.lastError = e.message;
    S.status = "error";
    throw e;
  } finally {
    busy = false;
    bus.emit("memory", memoryStatus());
  }
}

function schedule(ms, reason) {
  clearTimeout(timer);
  S.nextAt = Date.now() + ms;
  timer = setTimeout(async () => {
    S.nextAt = null;
    const g = gameState();
    if (S.enabled && S.auto && g.running && g.loggedIn && !(S.lastReadAt && Date.now() - S.lastReadAt < MIN_GAP)) {
      await readNow(reason).catch(() => {});
    }
    if (gameState().running) schedule(PERIODIC, "periodic");
  }, ms);
  timer.unref?.();
}

export function setReading({ enabled, auto }) {
  const turnedOn = enabled === true && !S.enabled;
  if (typeof enabled === "boolean") S.enabled = enabled;
  if (typeof auto === "boolean") S.auto = auto;
  save();
  const g = gameState();
  if (turnedOn && g.running && g.loggedIn) schedule(500, "turned on");
  bus.emit("memory", memoryStatus());
}

// The game logs "OnInventoryResults, body size=..." each time it downloads the inventory (login, after missions,
// relays). Since the December 2026 hotfixes it frees that copy within seconds, so read right away.
const EVENT_GAP = 60e3;
bus.on("inventory:downloaded", () => {
  if (!S.enabled || !S.auto || busy || (S.lastReadAt && Date.now() - S.lastReadAt < EVENT_GAP)) return;
  readNow("inventory downloaded").catch(() => {});
});

let wasLoggedIn = false;
bus.on("game", (g) => {
  if (g.loggedIn && !wasLoggedIn) schedule(40e3, "after login"); // the game downloads the inventory at login
  if (!g.running) { clearTimeout(timer); S.nextAt = null; }
  wasLoggedIn = g.loggedIn;
});
// A mission just ended (relic reward screen closed): the game refreshes the inventory afterwards.
bus.on("relic:close", () => schedule(45e3, "after mission"));
