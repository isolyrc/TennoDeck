// Watches the local game without reading its memory: is Warframe running, are you logged in,
// did a whisper arrive, did the relic reward screen open? Sources: the process list, the game's
// EE.log file, and (when free) the Windows debug output channel, which delivers lines instantly.
//
// Log line patterns for rewards and whispers follow WFHelper's eeLogMonitor
// (https://github.com/WFHelper/wfhelper), MIT License, Copyright (c) 2026 WFHelper.
import { EventEmitter } from "node:events";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";

export const bus = new EventEmitter();
bus.setMaxListeners(50);

export const EE_LOG = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Warframe", "EE.log");
const GAME_EXE = "Warframe.x64.exe";

const state = {
  running: false, loggedIn: false, name: null, logFound: false, lastPlayed: null, lastWhisper: null,
  overwolf: false, instant: "off", // "off" | "on" | "busy" | "blocked" | "error"
};
const recentChat = []; // raw chat-related log lines, to help tune whisper detection

export const gameState = () => ({ ...state, recentChat: [...recentChat] });

const emitGame = () => bus.emit("game", gameState());

// ---------- patterns ----------
const CHAT_TAB = "ChatRedux::AddTab: Adding tab with channel name: ";
const REWARD_TRIGGERS = [/\bPause countdown done\b/i, /\bGot rewards\b/i];
const REWARD_CLOSE = /ProjectionRewardChoice\.lua:\s*Relic reward screen shut down/i;
// Lines the debug-channel worker forwards; everything else is dropped in the worker.
const DBWIN_FILTER = "Logged in |ChatRedux::AddTab|Pause countdown done|Got rewards|ProjectionRewardChoice|want to cycle|Cycle Riven into|Dialog::SendResult|OmegaRerollSelection|OnInventoryResults, body size";

/** Sender of a new private chat tab ("F" prefix = whisper); platform glyphs stripped. */
export function parseWhisper(line) {
  const i = line.indexOf(CHAT_TAB);
  if (i < 0) return null;
  let name = line.slice(i + CHAT_TAB.length);
  const end = name.indexOf(" to index");
  if (end < 0) return null;
  name = name.slice(0, end);
  if (!name.startsWith("F")) return null;
  return name.slice(1).replace(/[\u0080-￿]+$/, "").trim() || null;
}

// ---------- line handling (shared by file and debug channel) ----------
let initialRead = true;
const whisperSeen = new Map(); // sender -> time, to ignore the file echo of a debug-channel line
let lastRewardAt = 0;
let lastInventoryAt = 0;

// ---------- trades ----------
// The game logs the confirmation dialog over several lines, then "The trade was successful!":
//   Dialog::CreateOkCancel(description=Are you sure you want to accept this trade? You are offering:
//   Momentous Bond (RARE RANK 5)
//
//   and will receive from SomePlayer the following:
//   Platinum x 20, title= leftItem=...
let tradeLines = null;
let pendingTrade = null;
// Log lines start with seconds since launch; the log's "Current time" line says when that was.
let logStart = null;
let tradeSec = null; // the dialog's log time
const lineSec = (line) => { const m = line.match(/^(\d+\.\d{3})\s/); return m ? Number(m[1]) : null; };

/** "Momentous Bond (RARE RANK 5)", "Akarius Fevacan (RIVEN RANK 8)", "Axi A1 Relic [Radiant]", "Platinum x 20" -> { name, count, rank, subtype, riven } */
export function parseTradeItem(s) {
  let t = s.trim();
  let count = 1, rank = null, subtype = null, riven = false;
  // Arcanes show their rank as pips drawn with the game's own font (U+E0E5 each), e.g. "Molt Efficiency \uE0E5\uE0E5\uE0E5\uE0E5\uE0E5".
  const pips = (t.match(/\uE0E5/g) || []).length;
  if (pips) rank = pips;
  t = t.replace(/[\uE000-\uF8FF]/g, "").replace(/\s{2,}/g, " ").trim();
  const x = t.match(/^(.*?)\s+x\s*(\d+)$/i);
  if (x) { t = x[1].trim(); count = Number(x[2]); }
  const r = t.match(/\s*\(([^)]*)\)\s*$/);
  if (r) { t = t.slice(0, r.index).trim(); const n = r[1].match(/RANK\s*(\d+)/i); if (n) rank = Number(n[1]); riven = /\bRIVEN\b/i.test(r[1]); }
  const b = t.match(/\s*\[([^\]]*)\]\s*$/);
  if (b) { t = t.slice(0, b.index).trim(); subtype = b[1].trim().toLowerCase(); }
  return { name: t, count, rank, subtype, riven };
}

export function parseTrade(text) {
  const m = text.match(/You are offering:\s*([\s\S]*?)\s*and will receive from (.+?) the following:\s*([\s\S]*?)(?:, title=|$)/);
  if (!m) return null;
  const items = (s) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map(parseTradeItem);
  const all = { offered: items(m[1]), received: items(m[3]) };
  const plat = (list) => list.filter((i) => /^platinum$/i.test(i.name)).reduce((n, i) => n + i.count, 0);
  return {
    partner: m[2].replace(/[\u0080-\uffff]+$/, "").trim(),
    offered: all.offered.filter((i) => !/^platinum$/i.test(i.name)),
    received: all.received.filter((i) => !/^platinum$/i.test(i.name)),
    platGiven: plat(all.offered),
    platReceived: plat(all.received),
  };
}

/** Returns true when the line belonged to a trade dialog. */
function handleTradeLine(line) {
  const sec = lineSec(line);
  const timestamped = sec != null;
  if (tradeLines && !timestamped) {
    tradeLines.push(line);
    if (/,\s*title=/.test(line) || tradeLines.length > 80) finishTradeDialog();
    return true;
  }
  if (tradeLines) finishTradeDialog();
  if (line.includes("Are you sure you want to accept this trade?")) {
    tradeLines = [line];
    tradeSec = sec;
    if (/,\s*title=/.test(line)) finishTradeDialog();
    return true;
  }
  const age = !pendingTrade ? null : sec != null && pendingTrade.sec != null ? (sec - pendingTrade.sec) * 1000 : Date.now() - pendingTrade.at;
  if (line.includes("The trade was successful!") && age != null && age >= 0 && age < 180e3) {
    const t = { ...pendingTrade, time: logStart != null && sec != null ? Math.round(logStart + sec * 1000) : Date.now() };
    pendingTrade = null;
    // Trades from before the app started only go in the history: their orders were dealt with (or not) back then.
    bus.emit(initialRead ? "trade:past" : "trade", t);
    return true;
  }
  return false;
}

function finishTradeDialog() {
  const t = parseTrade(tradeLines.join("\n"));
  tradeLines = null;
  pendingTrade = t ? { ...t, at: Date.now(), sec: tradeSec } : null;
}

// ---------- riven cycling ----------
// "Are you sure you want to cycle War Tempitis for 2,750?" -> confirmed (Dialog::SendResult(4)) -> new roll shown.
// "Cycle Riven into current selection?" appears when you pick one of the two.
const CYCLE_ASK = /Are you sure you want to cycle (.+?) for [\d,.\s]+\?/;
let cycleAsk = null;
let lastCycleAt = 0;
function handleRivenLine(line, source) {
  if (source === "file" && state.instant === "on") return false; // the debug channel already had it
  const ask = line.match(CYCLE_ASK);
  if (ask) { cycleAsk = { title: ask[1].trim(), at: Date.now() }; return true; }
  if (cycleAsk && line.includes("Dialog::SendResult(")) {
    const yes = line.includes("SendResult(4)");
    const t = cycleAsk;
    cycleAsk = null;
    if (yes && Date.now() - lastCycleAt > 1500) { lastCycleAt = Date.now(); bus.emit("riven:trigger", { title: t.title, source }); }
    return true;
  }
  if (line.includes("Cycle Riven into current selection?") || /OmegaRerollSelection.*(shut ?down|close)/i.test(line)) {
    bus.emit("riven:close", { source });
    return true;
  }
  return false;
}

function handleLine(line, source) {
  if (source === "file" && line.includes("Current time: ")) {
    const utc = Date.parse(`${line.match(/\[UTC: ([^\]]+)\]/)?.[1]} UTC`), sec = lineSec(line);
    if (Number.isFinite(utc) && sec != null) logStart = utc - sec * 1000;
    return;
  }
  const login = line.match(/Logged in (\S+)/);
  if (login) {
    if (!state.loggedIn || source === "file") {
      state.loggedIn = true;
      state.name = login[1].replace(/[\u0080-￿]+$/, "").trim();
      emitGame();
    }
    return;
  }
  if (/ChatRedux|whisper/i.test(line) && source === "file") {
    recentChat.push(line.slice(0, 240));
    if (recentChat.length > 20) recentChat.shift();
  }
  const from = parseWhisper(line);
  if (from) {
    const now = Date.now();
    state.lastWhisper = { from, at: now };
    const seen = whisperSeen.get(from);
    if (!initialRead && !(seen && now - seen < 30e3)) {
      whisperSeen.set(from, now);
      bus.emit("whisper", { from, at: now });
    }
    return;
  }
  if (source === "file" && handleTradeLine(line)) return;
  if (initialRead) return;
  if (handleRivenLine(line, source)) return;
  // The game just downloaded your inventory (login, mission end, relay).
  if (line.includes("OnInventoryResults, body size")) {
    if (source === "file" && state.instant === "on") return;
    const now = Date.now();
    if (now - lastInventoryAt > 5000) { lastInventoryAt = now; bus.emit("inventory:downloaded", { source }); }
    return;
  }
  if (REWARD_TRIGGERS.some((re) => re.test(line))) {
    // The file copy of a line arrives late; when the debug channel is live it already fired.
    if (source === "file" && state.instant === "on") return;
    const now = Date.now();
    if (now - lastRewardAt < 2500) return;
    lastRewardAt = now;
    bus.emit("relic:trigger", { source, at: now });
    return;
  }
  if (REWARD_CLOSE.test(line) && !(source === "file" && state.instant === "on")) bus.emit("relic:close", { source });
}

// ---------- process check ----------
function tasklistHas(exe) {
  return new Promise((resolve) => {
    execFile("tasklist", ["/FI", `IMAGENAME eq ${exe}`, "/NH", "/FO", "CSV"], { windowsHide: true }, (err, out) => resolve(!err && out.includes(exe)));
  });
}

let instantPref = true;
export function setInstantDetection(on) { instantPref = !!on; syncDbwin(); }

async function checkProcess() {
  if (process.platform !== "win32") return;
  const [running, overwolf] = await Promise.all([tasklistHas(GAME_EXE), tasklistHas("Overwolf.exe")]);
  let changed = false;
  if (running !== state.running) {
    state.running = running;
    if (!running) state.loggedIn = false;
    changed = true;
  }
  if (overwolf !== state.overwolf) { state.overwolf = overwolf; changed = true; }
  syncDbwin();
  if (changed) emitGame();
}

// ---------- debug channel (DBWIN) ----------
let worker = null;
let stopBuffer = null;
let dbwinRetryAt = 0;

function setInstant(s) {
  if (state.instant !== s) { state.instant = s; emitGame(); }
}

function syncDbwin() {
  if (process.platform !== "win32") return;
  // Only while the game runs, only if wanted, and never alongside Overwolf (AlecaFrame may use the channel).
  const want = instantPref && state.running && !state.overwolf;
  if (!want) {
    stopDbwin();
    setInstant(state.overwolf && instantPref && state.running ? "blocked" : "off");
    return;
  }
  if (worker || Date.now() < dbwinRetryAt) return;
  stopBuffer = new SharedArrayBuffer(4);
  try {
    // In the packaged app, run the worker from the unpacked copy: native modules can't load from app.asar.
    const file = fileURLToPath(new URL("./dbwinWorker.mjs", import.meta.url)).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    worker = new Worker(file, { workerData: { stopBuffer, pattern: DBWIN_FILTER } });
  } catch {
    worker = null;
    setInstant("error");
    dbwinRetryAt = Date.now() + 60e3;
    return;
  }
  worker.on("message", (m) => {
    if (m.type === "ready") setInstant("on");
    else if (m.type === "line") handleLine(m.msg, "dbwin");
    else if (m.type === "busy") { setInstant("busy"); dbwinRetryAt = Date.now() + 60e3; }
    else if (m.type === "error") { setInstant("error"); dbwinRetryAt = Date.now() + 60e3; }
  });
  const w = worker;
  w.on("error", () => { setInstant("error"); dbwinRetryAt = Date.now() + 60e3; });
  w.on("exit", () => { if (worker === w) worker = null; if (state.instant === "on") setInstant("off"); });
}

function stopDbwin() {
  if (!worker) return;
  Atomics.store(new Int32Array(stopBuffer), 0, 1);
  worker = null; // it exits within ~0.5 s and releases the channel
}

process.on("exit", stopDbwin);

// ---------- log file tail ----------
let offset = 0;
let partial = "";

let reading = false;
async function readLog() {
  if (reading) return;
  reading = true;
  try {
    // A long session's log is bigger than one read: catch up fully first, or old lines would count as new.
    while (await readChunk() && initialRead) { /* next part */ }
  } finally {
    initialRead = false;
    reading = false;
  }
}

/** Reads the next part of the log. True when there may be more. */
async function readChunk() {
  try {
    const st = await fs.stat(EE_LOG);
    state.logFound = true;
    state.lastPlayed = st.mtime.toISOString();
    if (st.size < offset) {
      // The game rewrites the log on every launch: new session.
      offset = 0;
      partial = "";
      state.loggedIn = false;
      logStart = null; tradeLines = null; pendingTrade = null;
      emitGame();
    }
    if (st.size === offset) return false;
    const len = Math.min(st.size - offset, 8e6);
    const buf = Buffer.alloc(len);
    // Read-only, and Node opens files so that others may still read, write, rename or delete them.
    const fh = await fs.open(EE_LOG, "r");
    let got = 0;
    try { got = (await fh.read(buf, 0, len, offset)).bytesRead; } finally { await fh.close(); }
    if (!got) return false;
    offset += got;
    const lines = (partial + buf.toString("utf8", 0, got)).split(/\r?\n/);
    partial = lines.pop() ?? "";
    for (const l of lines) handleLine(l, "file");
    return offset < st.size;
  } catch {
    state.logFound = false;
    return false;
  }
}

let started = false;
export function startGameWatch() {
  if (started) return;
  started = true;
  readLog();
  checkProcess();
  setInterval(readLog, 1000).unref?.();
  setInterval(checkProcess, 8e3).unref?.();
}
