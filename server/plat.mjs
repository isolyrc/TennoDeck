// Platinum history: every trade the game logged, kept in data/plat.json on this PC.
// Works with or without a warframe.market sign-in. When the app starts, trades already in the
// game's log are added too, so ones made while the app was closed count (until the log is replaced).
import fs from "node:fs/promises";
import path from "node:path";
import { bus } from "./game.mjs";

const KEEP = 5000;
let file = "";
let trades = []; // newest last: { at, partner, in, out, gave: [{name,count,rank}], got: [...] }
let ready = Promise.resolve();
let saving = Promise.resolve();

export const platHistory = async () => { await ready; return { trades }; };

const items = (list) => list.map(({ name, count, rank, riven }) => ({ name, count, ...(rank != null && { rank }), ...(riven && { riven }) }));
/** The same trade read twice (at the start and again after a restart) has the same log time. */
const same = (a, b) => Math.abs(a.at - b.at) < 3000 && a.partner === b.partner && a.in === b.in && a.out === b.out;

export async function addTrade(t) {
  await ready;
  const row = { at: t.time ?? Date.now(), partner: t.partner, in: t.platReceived, out: t.platGiven, gave: items(t.offered), got: items(t.received) };
  if (trades.some((x) => same(x, row))) return false;
  trades = [...trades, row].sort((a, b) => a.at - b.at).slice(-KEEP);
  bus.emit("plat", { trades });
  const text = JSON.stringify(trades);
  saving = saving.then(async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file + ".tmp", text);
    await fs.rename(file + ".tmp", file);
  }).catch((e) => console.error("Saving the platinum history failed", e));
  await saving;
  return true;
}

export function initPlat(dataDir) {
  file = path.join(dataDir, "plat.json");
  ready = fs.readFile(file, "utf8").then((s) => { trades = JSON.parse(s); }, () => { /* none yet */ })
    .catch(async () => { await fs.copyFile(file, file + ".bad").catch(() => {}); }); // unreadable: keep a copy, start fresh
  bus.on("trade", addTrade);
  bus.on("trade:past", addTrade);
}
