// Inventory import from files already on your PC: AlecaFrame's cache (lastData.dat) or a plain
// inventory JSON (e.g. from warframe-api-helper). This file only reads files you already have; the
// optional reading from the running game is in memoryReader.mjs. Tenno Deck never asks DE for your inventory.
//
// The AlecaFrame cache decryption (key/IV and AES-128-CBC) is adapted from WFHelper
// (https://github.com/WFHelper/wfhelper, services/alecaFrameInventory.ts):
//   MIT License, Copyright (c) 2026 WFHelper. See THIRD_PARTY_NOTICES.md.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { bus } from "./game.mjs";
import { HttpError } from "./market.mjs";

const ALECA_KEY = Buffer.from([76, 69, 79, 45, 65, 76, 69, 67, 9, 69, 79, 45, 65, 76, 69, 67]);
const ALECA_IV = Buffer.from([49, 50, 70, 71, 66, 51, 54, 45, 76, 69, 51, 45, 113, 61, 57, 0]);
const MAX_BYTES = 50 * 1024 * 1024;

export const ALECA_FILE = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "AlecaFrame", "lastData.dat");

let snapshotFile = "";
export function initInventory(dataDir) {
  snapshotFile = path.join(dataDir, "inventory.json");
  // Keep the snapshot current while you use AlecaFrame: re-import when its cache file changes.
  const check = async () => {
    try {
      const snap = JSON.parse(await fs.readFile(snapshotFile, "utf8"));
      if (snap.source !== "AlecaFrame cache") return;
      const st = await fs.stat(ALECA_FILE);
      if (Date.parse(snap.sourceModified) >= st.mtimeMs - 1000) return;
      // Give AlecaFrame a moment to finish writing before reading.
      if (Date.now() - st.mtimeMs < 5000) return;
      bus.emit("inventory", await importAlecaFrame());
    } catch { /* no snapshot or no AlecaFrame file */ }
  };
  setInterval(check, 60e3).unref?.();
}

const looksLikeInventory = (o) => o && typeof o === "object" && !Array.isArray(o) && (Array.isArray(o.MiscItems) || Array.isArray(o.Suits) || Array.isArray(o.XPInfo));

/** Finds the inventory object inside wrappers like {InventoryJson: "..."} or {inventory: {...}}. */
function unwrap(value, depth = 0) {
  if (depth > 6 || value == null) return null;
  if (typeof value === "string") {
    const t = value.trim();
    if (!t.startsWith("{")) return null;
    try { return unwrap(JSON.parse(t), depth + 1); } catch { return null; }
  }
  if (looksLikeInventory(value)) return value;
  if (typeof value === "object") {
    for (const v of Object.values(value)) {
      const r = unwrap(v, depth + 1);
      if (r) return r;
    }
  }
  return null;
}

function decode(buffer) {
  if (buffer.length > MAX_BYTES) throw new HttpError(413, "File is too large to be an inventory");
  const head = buffer.subarray(0, 64).toString("utf8").trimStart();
  let text;
  if (head.startsWith("{") || head.startsWith("[")) {
    text = buffer.toString("utf8");
  } else {
    try {
      const d = crypto.createDecipheriv("aes-128-cbc", ALECA_KEY, ALECA_IV);
      text = Buffer.concat([d.update(buffer), d.final()]).toString("utf8");
    } catch {
      throw new HttpError(400, "This file isn't an AlecaFrame cache or an inventory JSON.");
    }
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new HttpError(400, "The file could not be read as JSON."); }
  const inv = unwrap(parsed);
  if (!inv) throw new HttpError(400, "No Warframe inventory found in this file.");
  return inv;
}

const EQUIPMENT = ["Suits", "LongGuns", "Pistols", "Melee", "SpaceSuits", "SpaceGuns", "SpaceMelee", "Sentinels",
  "SentinelWeapons", "KubrowPets", "MoaPets", "MechSuits", "OperatorAmps", "Hoverboards"];
const counted = (arr) => (Array.isArray(arr) ? arr : [])
  .filter((e) => e && typeof e.ItemType === "string" && (e.ItemCount ?? 1) > 0)
  .map((e) => [e.ItemType, e.ItemCount ?? 1]);

/** Keeps only what Tenno Deck uses: no account details, loadouts or settings. */
function compact(inv) {
  const mods = [];
  const rivens = [];
  for (const u of inv.Upgrades || []) {
    if (!u || typeof u.ItemType !== "string") continue;
    let fp = {};
    try { fp = typeof u.UpgradeFingerprint === "string" ? JSON.parse(u.UpgradeFingerprint) : u.UpgradeFingerprint || {}; } catch { /* ignore */ }
    if (u.ItemType.includes("/Randomized/")) {
      const stats = (list) => (Array.isArray(list) ? list : []).filter((s) => s?.Tag).map((s) => [s.Tag, Number(s.Value) || 0]);
      // [type, weapon, rank, rerolls, polarity, buffs, curses, MR needed, id]
      rivens.push([u.ItemType, fp.compat || null, fp.lvl ?? 0, fp.rerolls ?? 0, fp.pol ?? null, stats(fp.buffs), stats(fp.curses), fp.lvlReq ?? null, u.ItemId?.$oid ?? null]);
    }
    else mods.push([u.ItemType, fp.lvl ?? 0]);
  }
  const equipment = [];
  for (const cat of EQUIPMENT) for (const e of inv[cat] || []) if (e?.ItemType) equipment.push([e.ItemType, e.XP ?? 0, cat]);
  return {
    player: { mr: inv.PlayerLevel ?? null, plat: inv.PremiumCredits ?? null, credits: inv.RegularCredits ?? null, endo: inv.FusionPoints ?? null },
    misc: counted(inv.MiscItems),
    recipes: counted(inv.Recipes),
    consumables: [...counted(inv.Consumables), ...counted(inv.LevelKeys), ...counted(inv.FusionTreasures)],
    rawMods: counted(inv.RawUpgrades),
    mods,
    rivens,
    equipment,
    xp: (inv.XPInfo || []).filter((e) => e?.ItemType).map((e) => [e.ItemType, e.XP ?? 0]),
  };
}

async function alecaInfo() {
  try {
    const st = await fs.stat(ALECA_FILE);
    return { found: true, modified: st.mtime.toISOString() };
  } catch {
    return { found: false, modified: null };
  }
}

export async function getInventory() {
  const aleca = await alecaInfo();
  try {
    const snap = JSON.parse(await fs.readFile(snapshotFile, "utf8"));
    return { ...snap, aleca };
  } catch {
    return { none: true, aleca };
  }
}

async function store(source, sourceModified, inv) {
  const snap = { source, importedAt: new Date().toISOString(), sourceModified, data: compact(inv) };
  await fs.mkdir(path.dirname(snapshotFile), { recursive: true });
  await fs.writeFile(snapshotFile + ".tmp", JSON.stringify(snap));
  await fs.rename(snapshotFile + ".tmp", snapshotFile);
  return { ...snap, aleca: await alecaInfo() };
}

export async function importAlecaFrame() {
  let buf, st;
  try {
    st = await fs.stat(ALECA_FILE);
    buf = await fs.readFile(ALECA_FILE);
  } catch {
    throw new HttpError(404, "AlecaFrame's cache wasn't found on this PC.");
  }
  return store("AlecaFrame cache", st.mtime.toISOString(), decode(buf));
}

export async function importUpload(name, base64) {
  if (typeof base64 !== "string" || !base64) throw new HttpError(400, "No file received");
  return store(`File: ${String(name || "upload").slice(0, 80)}`, null, decode(Buffer.from(base64, "base64")));
}

// Which raw sections feed which parts of the snapshot.
const SECTION_PARTS = [
  [["Upgrades"], ["mods", "rivens"]],
  [["RawUpgrades"], ["rawMods"]],
  [["MiscItems"], ["misc"]],
  [["Recipes"], ["recipes"]],
  [["Consumables", "LevelKeys", "FusionTreasures"], ["consumables"]],
  [["XPInfo"], ["xp"]],
];

/**
 * Stores an inventory object that was obtained some other way (the game reader).
 * With keepMissing, sections the read didn't find keep their values from the previous snapshot, so a
 * partial read (the game had already freed part of its copy) never wipes your mods or weapons.
 * snap.older lists those parts with the time they were last read.
 */
export async function importParsed(source, inv, { keepMissing = false } = {}) {
  let prev = null;
  if (keepMissing) { try { prev = JSON.parse(await fs.readFile(snapshotFile, "utf8")); } catch { /* none yet */ } }
  if (prev?.source === "Game (Tenno Deck B)") prev.source = "Game"; // saved by the old B version
  if (!prev?.data || prev.source !== source) {
    const snap = await store(source, new Date().toISOString(), inv);
    bus.emit("inventory", snap);
    return snap;
  }
  const now = new Date().toISOString();
  const data = compact(inv);
  data.player.platAt = data.player.plat != null ? now : null;
  const older = {};
  const keep = (part) => { data[part] = prev.data[part]; older[part] = prev.older?.[part] ?? prev.importedAt; };
  for (const [sections, parts] of SECTION_PARTS) {
    if (sections.some((s) => Array.isArray(inv[s]))) continue;
    for (const p of parts) if (prev.data[p]?.length) keep(p);
  }
  // Equipment, per category.
  const missingCats = new Set(EQUIPMENT.filter((c) => !Array.isArray(inv[c])));
  const keptEquip = (prev.data.equipment || []).filter((e) => missingCats.has(e[2]));
  if (keptEquip.length) {
    data.equipment = [...data.equipment, ...keptEquip];
    older.equipment = prev.older?.equipment ?? prev.importedAt;
  }
  // Platinum, credits and Endo: a partial read can pick up an unrelated 0.
  const partial = Object.keys(older).length > 0;
  for (const k of ["mr", "plat", "credits", "endo"]) {
    if (data.player[k] == null || (partial && !data.player[k] && prev.data.player?.[k])) {
      data.player[k] = prev.data.player?.[k] ?? null;
      if (k === "plat") data.player.platAt = prev.data.player?.platAt ?? prev.importedAt; // when this balance was really read
    }
  }
  const snap = { source, importedAt: now, sourceModified: now, data, ...(partial ? { older } : {}) };
  await fs.writeFile(snapshotFile + ".tmp", JSON.stringify(snap));
  await fs.rename(snapshotFile + ".tmp", snapshotFile);
  const out = { ...snap, aleca: await alecaInfo() };
  bus.emit("inventory", out);
  return out;
}

export async function clearInventory() {
  await fs.rm(snapshotFile, { force: true });
  return { none: true, aleca: await alecaInfo() };
}
