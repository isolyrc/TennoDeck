// Riven cycling helper: reads the riven card(s) on screen (OCR, registered by the desktop app),
// grades every stat roll and suggests which roll to keep. Nothing is read from game memory here;
// the inventory snapshot is used to calibrate the numbers exactly.
import fs from "node:fs/promises";
import path from "node:path";
import { bus } from "./game.mjs";
import { getInventory } from "./inventory.mjs";
import { marketFetch } from "./market.mjs";
import { matchStat, rivenTable, similarity } from "./rivenParse.mjs";

let scanner = null; // async () => { cards: [{ rect, title, stats, mr, rerolls }], display, ms }
export const setRivenScanner = (fn) => { scanner = fn; };
export const rivenScannerAvailable = () => !!scanner;

let calibFile = "";
let calib = { weapons: {}, ratios: [] }; // weapons[gameRef] = { exact?, lo?, hi? }; ratios = exact / listed disposition
const history = [];
export const rivenHistory = () => history;
export const rivenCalibration = () => calib;

export async function initRivenCycle(dataDir) {
  calibFile = path.join(dataDir, "riven-calibration.json");
  try { calib = { weapons: {}, ratios: [], ...JSON.parse(await fs.readFile(calibFile, "utf8")) }; } catch { /* first run */ }
}
const saveCalib = () => calibFile && fs.writeFile(calibFile, JSON.stringify(calib)).catch(() => {});

// ---------- weapons ----------
let weapons = null, weaponsAt = 0;
export async function rivenWeapons() {
  if (!weapons || Date.now() - weaponsAt > 6 * 3600e3) {
    const r = await marketFetch("https://api.warframe.market/v2/riven/weapons");
    weapons = (await r.json()).data ?? [];
    weaponsAt = Date.now();
  }
  return weapons;
}

const TYPE_OF = {
  rifle: "LotusRifleRandomModRare", shotgun: "LotusShotgunRandomModRare", pistol: "LotusPistolRandomModRare",
  melee: "PlayerMeleeWeaponRandomModRare", zaw: "LotusModularMeleeRandomModRare", kitgun: "LotusModularPistolRandomModRare",
  archgun: "LotusArchgunRandomModRare",
};
const typePath = (w) => `/Lotus/Upgrades/Mods/Randomized/${TYPE_OF[w.rivenType] ?? "LotusRifleRandomModRare"}`;

/** "War Tempitis" -> the War. The riven's own name is the last word. */
function findWeapon(list, title) {
  if (!title) return null;
  const words = title.trim().split(/\s+/);
  const tries = words.length > 1 ? [words.slice(0, -1).join(" "), title] : [title];
  let best = null;
  for (const t of tries) for (const w of list) {
    const score = similarity(t, w.i18n.en.name);
    if (!best || score > best.score) best = { w, score };
  }
  return best && best.score >= 0.75 ? best.w : null;
}

// ---------- grading ----------
const GRADES = [[9.5, "S"], [7.5, "A+"], [5.5, "A"], [3.5, "A-"], [1.5, "B+"], [-1.5, "B"], [-3.5, "B-"], [-5.5, "C+"], [-7.5, "C"], [-9.5, "C-"]];
const gradeOf = (dev) => GRADES.find(([t]) => dev >= t)?.[1] ?? "F";
const ROLL_MAX = 0x3fffffff;

function multiplier(buffs, curses, curse) {
  if (curse) return buffs >= 3 ? -0.75 : -0.495;
  if (buffs >= 3) return curses ? 0.9375 : 0.75;
  return curses ? 1.2375 : 0.99;
}

// How much each stat usually matters for a build (a rough community consensus; 0 = nobody wants it).
// A curse on a stat nobody uses is good: curses make the positives 25% stronger.
const GUN = {
  WeaponCritChanceMod: 3, WeaponCritDamageMod: 3, WeaponFireIterationsMod: 3, WeaponDamageAmountMod: 3,
  WeaponToxinDamageMod: 2, WeaponFireDamageMod: 2, WeaponFreezeDamageMod: 2, WeaponElectricityDamageMod: 2,
  WeaponStunChanceMod: 2, WeaponFireRateMod: 2, WeaponSlashDamageMod: 1,
  WeaponFactionDamageCorpus: 1, WeaponFactionDamageGrineer: 1, WeaponFactionDamageInfested: 1,
  WeaponPunctureDepthMod: 1, WeaponClipMaxMod: 1, WeaponReloadSpeedMod: 1, WeaponProcTimeMod: 0.5, WeaponProjectileSpeedMod: 0.5,
  WeaponAmmoMaxMod: 0.5, WeaponImpactDamageMod: 0, WeaponArmorPiercingDamageMod: 0, WeaponZoomFovMod: 0, WeaponRecoilReductionMod: 0,
  // Stats added later (combined elements, status damage, weak points, newer factions)
  WeaponCorrosiveDamageMod: 2, WeaponViralDamageMod: 2, WeaponRadiationDamageMod: 2, WeaponBlastDamageMod: 2, WeaponMagneticDamageMod: 2, WeaponGasDamageMod: 2,
  WeaponStatusDamage: 2, WeaponWeakpointCriticalChance: 1.5, WeaponWeakpointDamage: 1, WeaponAmmoEfficiency: 1, WeaponMagazineReloadHolstered: 0.5,
  WeaponFactionDamageOrokin: 1, WeaponFactionDamageTechrot: 1, WeaponFactionDamageScaldra: 1,
};
const MELEE = {
  WeaponMeleeDamageMod: 3, WeaponCritChanceMod: 3, WeaponCritDamageMod: 3, WeaponFireRateMod: 2, WeaponMeleeRangeIncMod: 2,
  WeaponToxinDamageMod: 2, WeaponFireDamageMod: 2, WeaponFreezeDamageMod: 2, WeaponElectricityDamageMod: 2, WeaponStunChanceMod: 2,
  WeaponMeleeComboInitialBonusMod: 1.5, WeaponSlashDamageMod: 1, ComboDurationMod: 1, WeaponMeleeComboEfficiencyMod: 1,
  WeaponMeleeComboBonusOnHitMod: 1, WeaponMeleeFactionDamageCorpus: 1, WeaponMeleeFactionDamageGrineer: 1, WeaponMeleeFactionDamageInfested: 1,
  WeaponMeleeFinisherDamageMod: 0.5, WeaponProcTimeMod: 0.5, SlideAttackCritChanceMod: 0.5, WeaponMeleeComboPointsOnHitMod: 0.5,
  WeaponImpactDamageMod: 0, WeaponArmorPiercingDamageMod: 0,
  WeaponCorrosiveDamageMod: 2, WeaponViralDamageMod: 2, WeaponRadiationDamageMod: 2, WeaponBlastDamageMod: 2, WeaponMagneticDamageMod: 2, WeaponGasDamageMod: 2,
  WeaponStatusDamage: 2, WeaponMeleeHeavyAttackDamageMod: 1.5, WeaponMeleeHeavyAttackChargeMod: 1, WeaponMeleeSlamDamageMod: 0.5, WeaponMeleeParryAngleMod: 0,
  WeaponWeakpointCriticalChance: 1.5, WeaponWeakpointDamage: 1,
};
const weightOf = (w, tag) => ((w?.rivenType === "melee" || w?.rivenType === "zaw") ? MELEE : GUN)[tag] ?? 1;

/** Matches a card's stat lines to this weapon's riven stats; x = shown size / everything but disposition and roll. */
function readStats(card, w, rank) {
  const stats = rivenTable()[typePath(w)] ?? {};
  const pairs = Object.entries(stats).map(([tag, v]) => [tag, v[3]]);
  const read = card.stats.map((s) => {
    const m = matchStat(s.name, pairs);
    if (!m || m.score < 0.6) return null;
    const [base, , , name, unit] = stats[m.tag];
    const v = unit === "x" ? s.num - 1 : s.sign * (unit === "%" ? s.num / 100 : s.num);
    return { tag: m.tag, name, unit, base, v, num: s.num, sign: s.sign, multiply: s.multiply, sure: s.hasDecimal !== false };
  }).filter(Boolean);
  const buffs = read.filter((r) => Math.sign(r.v) === Math.sign(r.base)).length;
  const curses = read.length - buffs;
  for (const r of read) {
    r.curse = Math.sign(r.v) !== Math.sign(r.base);
    r.x = Math.abs(r.v) / (Math.abs(r.base) * 10 * (rank + 1) * Math.abs(multiplier(buffs, curses, r.curse)));
  }
  return read;
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

/** Raw rolls (tag -> 0..1) of the inventory riven a card shows, if the snapshot has it. */
async function inventoryMatches(w, reads) {
  const inv = await getInventory().catch(() => null);
  return reads.map((read) => {
    const tags = read.map((r) => r.tag).sort().join();
    for (const r of inv?.data?.rivens ?? []) {
      if (r[1] !== w.gameRef) continue;
      const raw = new Map([...(r[5] ?? []), ...(r[6] ?? [])].map(([t, v]) => [t, Math.min(Math.max(v / ROLL_MAX, 0), 1)]));
      if ([...raw.keys()].sort().join() !== tags) continue;
      const est = read.filter((s) => s.sure).map((s) => s.x / (0.9 + 0.2 * raw.get(s.tag)));
      if (est.length < 2) continue;
      if (Math.max(...est) / Math.min(...est) > 1.012) continue; // same stats, different riven (or a misread)
      return { raw, F: est.reduce((a, b) => a + b, 0) / est.length };
    }
    return null;
  });
}

/**
 * The weapon's real disposition, as the card's numbers imply. Exact when the inventory has one
 * of the rivens on screen; otherwise narrowed down from every card seen, since each roll is within ±10%.
 */
function calibrate(w, reads, matches) {
  const c = (calib.weapons[w.gameRef] ??= {});
  const m = matches.find(Boolean);
  if (m) {
    c.exact = m.F;
    delete c.lo; delete c.hi;
    if (w.disposition) calib.ratios = [...calib.ratios.filter((x) => x.ref !== w.gameRef), { ref: w.gameRef, r: m.F / w.disposition }].slice(-30);
    saveCalib();
    return { F: m.F, exact: true };
  }
  if (c.exact) {
    // A card whose every roll sits far outside ±10%, all on one side, means the disposition changed: learn it again.
    const moved = reads.some((read) => {
      const sure = read.filter((s) => s.sure);
      return sure.length >= 2 && (sure.every((s) => s.x / c.exact > 1.12) || sure.every((s) => s.x / c.exact < 0.88));
    });
    if (!moved) return { F: c.exact, exact: true };
    delete c.exact;
  }
  // Bounds: every roll is between 90% and 110% of average (a little slack for rounding on the card).
  let lo = 0, hi = Infinity;
  for (const s of reads.flat()) if (s.sure) { lo = Math.max(lo, s.x / 1.105); hi = Math.min(hi, s.x / 0.895); }
  if (lo > hi) { lo = 0; hi = Infinity; } // the reads contradict each other (a misread): learn nothing from them
  if (c.lo && c.hi) {
    const nlo = Math.max(lo, c.lo), nhi = Math.min(hi, c.hi);
    if (nlo <= nhi) { lo = nlo; hi = nhi; } // otherwise the old bounds were off: start over from this card
  }
  if (Number.isFinite(hi) && lo > 0) { c.lo = lo; c.hi = hi; saveCalib(); }
  const ratio = median(calib.ratios.map((x) => x.r)) ?? 1;
  const prior = (w.disposition ?? 1) * ratio;
  const F = Number.isFinite(hi) ? Math.min(Math.max(prior, lo), hi) : prior;
  return { F, exact: false, spread: Number.isFinite(hi) && lo > 0 ? hi / lo : null };
}

function gradeCard(card, read, F, w, match) {
  const stats = read.map((s) => {
    // Exact roll when this is a riven from your inventory; otherwise worked out from the number on the card.
    const roll = match ? 0.9 + 0.2 * match.raw.get(s.tag) : s.x / F;
    const raw = s.curse ? (1 - roll) * 100 : (roll - 1) * 100;
    const dev = Math.max(-10, Math.min(10, raw));
    return {
      tag: s.tag, name: s.name, curse: s.curse, dev, grade: gradeOf(dev), odd: Math.abs(raw) > 11.5,
      shown: s.unit === "x" ? `x${s.num.toFixed(2)}` : `${s.sign < 0 ? "-" : "+"}${s.num.toFixed(1)}${s.unit}`,
      weight: weightOf(w, s.tag),
    };
  });
  const dev = stats.length ? stats.reduce((n, s) => n + s.dev, 0) / stats.length : 0;
  // Stat quality first, rolls as the tie-breaker.
  const score = stats.reduce((n, s) => n + (s.curse ? 1 - s.weight : s.weight * (1 + s.dev / 100)), 0);
  return { rect: card.rect, title: card.title, mr: card.mr, rerolls: card.rerolls, stats, overall: { dev, grade: gradeOf(dev) }, score, exact: !!match };
}

export async function gradeCards(cards, { logTitle = null } = {}) {
  const list = await rivenWeapons();
  const w = findWeapon(list, logTitle) ?? cards.map((c) => findWeapon(list, c.title)).find(Boolean) ?? null;
  if (!w) return { weapon: null, cards: cards.map((c) => ({ rect: c.rect, title: c.title, stats: [], overall: null, score: 0 })) };
  // Cards are shown at max rank with "Show ranked" ticked (the default); unranked cards are ~9x smaller.
  let rank = 8;
  let reads = cards.map((c) => readStats(c, w, rank));
  const guess = (w.disposition ?? 1) * (median(calib.ratios.map((x) => x.r)) ?? 1);
  const avgX = median(reads.flat().map((s) => s.x)) ?? guess;
  if (avgX < guess * 0.35) { rank = 0; reads = cards.map((c) => readStats(c, w, rank)); }
  const matches = await inventoryMatches(w, reads);
  const cal = calibrate(w, reads, matches);
  const graded = cards.map((c, i) => gradeCard(c, reads[i], cal.F, w, matches[i]));
  // Suggest a pick when two rolls are on screen.
  const full = graded.filter((g) => g.stats.length >= 2);
  let pick = null;
  if (full.length === 2) {
    const [a, b] = full;
    const sameStats = a.stats.map((s) => s.tag).sort().join() === b.stats.map((s) => s.tag).sort().join();
    const diff = a.score - b.score;
    const better = Math.abs(diff) < 0.05 ? (a.overall.dev >= b.overall.dev ? a : b) : diff > 0 ? a : b;
    better.best = true;
    pick = { reason: sameStats ? "same stats, better rolls" : Math.abs(diff) < 0.3 ? "close call: similar stats" : "better stats" };
  }
  return {
    weapon: { name: w.i18n.en.name, slug: w.slug, gameRef: w.gameRef, disposition: w.disposition, rivenType: w.rivenType },
    rank, calibration: { F: cal.F, exact: cal.exact, spread: cal.spread ?? null }, cards: graded, pick,
  };
}

// ---------- scans ----------
let busy = false;
let lastCycleTitle = null;
export async function runRivenScan({ reason = "manual", delays = [0], want = 1 } = {}) {
  if (!scanner) throw new Error("Riven reading works in the Tenno Deck desktop app.");
  if (busy) return null;
  busy = true;
  try {
    let res = null, best = null, waited = 0;
    for (const d of delays) {
      if (d > waited) { await new Promise((r) => setTimeout(r, d - waited)); waited = d; }
      res = await scanner();
      if (!best || res.cards.length > best.cards.length) best = res;
      if (res.cards.length >= want) break;
    }
    res = best;
    if (!res?.cards.length) {
      const empty = { at: Date.now(), reason, cards: [], ms: res?.ms ?? 0 };
      bus.emit("riven", { type: "result", result: empty });
      return empty;
    }
    const g = await gradeCards(res.cards, { logTitle: lastCycleTitle });
    const result = { at: Date.now(), reason, ms: res.ms, display: res.display, ...g };
    history.unshift(result);
    if (history.length > 30) history.length = 30;
    bus.emit("riven", { type: "result", result });
    return result;
  } finally {
    busy = false;
  }
}

let autoEnabled = true;
export const setRivenAuto = (on) => { autoEnabled = !!on; };
// After you confirm a cycle, the new roll appears next to the old one a moment later.
bus.on("riven:trigger", ({ title }) => {
  if (title) lastCycleTitle = title;
  if (!autoEnabled || !scanner) return;
  runRivenScan({ reason: "cycled", delays: [1600, 2600, 3800, 5500], want: 2 }).catch(() => {});
});
bus.on("riven:close", () => bus.emit("riven", { type: "hide" }));

/** Forget a weapon's calibration (e.g. after a disposition change). */
export function resetCalibration(ref) {
  if (ref) delete calib.weapons[ref];
  else calib = { weapons: {}, ratios: [] };
  saveCalib();
}

/** A made-up comparison, to check the overlay's position and look. */
export function testResult() {
  const st = (shown, name, dev, curse = false) => ({ tag: name, name, shown, dev, grade: gradeOf(dev), curse, weight: 1 });
  const card = (x, title, stats, best) => {
    const dev = stats.reduce((n, s) => n + s.dev, 0) / stats.length;
    return { rect: { x, y: 0.6, width: 0.126, height: 0.1 }, title, stats, overall: { dev, grade: gradeOf(dev) }, score: 0, best };
  };
  return {
    at: Date.now(), reason: "test", test: true, ms: 0, rank: 8,
    weapon: { name: "War", slug: "war", disposition: 1.05, rivenType: "melee" },
    calibration: { F: 1.2, exact: true, spread: null },
    pick: { reason: "better stats" },
    cards: [
      card(0.3, "War Tempitis", [st("+10.1s", "Combo Duration", 4.5), st("+104.9%", "Critical Damage", -1.9)], false),
      card(0.56, "War Critaacrinem", [st("+213.0%", "Critical Chance", 5), st("+96.4%", "Critical Damage", -5), st("+185.6%", "Melee Damage", 0), st("-99.3%", "Impact", 8, true)], true),
    ],
  };
}
