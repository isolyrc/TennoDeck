// Reads riven cards from OCR lines: finds the cards on screen, then each card's title and stat lines.
// Pure functions (no screen capture here), so they can be tested on saved OCR output.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// public/ first: in development dist/ can hold an older build (the packaged app only has dist/).
const TABLE_FILES = [path.join(ROOT, "public", "data", "rivenStats.json"), path.join(ROOT, "dist", "data", "rivenStats.json")];

let table = null;
/** riven type -> tag -> [base, prefix, suffix, card name, unit ("%" | "s" | "x" | "")] */
export function rivenTable() {
  if (!table) {
    const file = TABLE_FILES.find((f) => fs.existsSync(f));
    table = file ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  }
  return table;
}

export const squash = (s) => String(s).toLowerCase().replace(/[^a-z]/g, "");

function lev(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** 0..1, 1 = identical (letters only, case-insensitive). */
export function similarity(a, b) {
  const x = squash(a), y = squash(b);
  if (!x || !y) return 0;
  return 1 - lev(x, y) / Math.max(x.length, y.length);
}

/** Card names to try for a stat: the full text and, if it has one, the text without "(x2 for Bows)". */
const variants = (name) => {
  const short = name.replace(/\s*\(.*\)\s*$/, "").trim();
  return short && short !== name ? [name, short] : [name];
};

/** Best stat for some text among [tag, name] pairs. */
export function matchStat(text, stats) {
  let best = null;
  for (const [tag, name] of stats) {
    for (const v of variants(name)) {
      const score = similarity(text, v);
      if (!best || score > best.score) best = { tag, name, score };
    }
  }
  return best;
}

let allNames = null;
/** Every stat name of every riven type, for finding stat lines before the weapon is known. */
export function allStatNames() {
  if (!allNames) {
    const m = new Map();
    for (const stats of Object.values(rivenTable())) for (const [tag, v] of Object.entries(stats)) if (v[3]) m.set(v[3], tag);
    allNames = [...m].map(([name, tag]) => [tag, name]);
  }
  return allNames;
}

// Characters OCR mistakes for digits in small game fonts ("+10. Is" = "+10.1s", "+104.gz" = "+104.9%").
const DIGITISH = { I: "1", l: "1", i: "1", "|": "1", "!": "1", L: "1", O: "0", o: "0", D: "0", Q: "0", S: "5", s: "5", g: "9", q: "9", z: "2", Z: "2", B: "8", G: "6", b: "6", T: "7" };
const SIGNS = { "+": 1, "-": -1, "−": -1, "–": -1, "—": -1, "~": -1 };

/**
 * "+104.9% Critical Damage" -> { sign: 1, num: 104.9, multiply: false, name: "Critical Damage" }.
 * "x1.32 Damage to Grineer" -> { sign: 1, num: 1.32, multiply: true, ... }. Null if it isn't a stat line.
 */
export function splitStatLine(text) {
  const t = String(text).trim();
  const tokens = t.split(/\s+/);
  let i = 0;
  const numTokens = [];
  // Number part: tokens with a digit, or short tokens made only of digit look-alikes and unit symbols.
  while (i < tokens.length) {
    const tok = tokens[i];
    if (/\d/.test(tok) || (i > 0 && tok.length <= 2 && /^[IlioOsSgzZ%/|.!]+$/.test(tok)) || (i === 0 && /^[+\-−–—x×X~]$/.test(tok))) { numTokens.push(tok); i++; }
    else break;
  }
  if (!numTokens.length || !/\d/.test(numTokens.join(""))) return null;
  const name = tokens.slice(i).join(" ");
  if (squash(name).length < 3) return null;
  let s = numTokens.join("");
  let sign = 1, multiply = false;
  const c0 = s[0];
  if (c0 in SIGNS) { sign = SIGNS[c0]; s = s.slice(1); }
  else if (/[x×X]/.test(c0)) { multiply = true; s = s.slice(1); }
  if (/^[x×X]/.test(s)) { multiply = true; s = s.slice(1); }
  s = [...s].map((ch) => DIGITISH[ch] ?? ch).join("");
  const m = s.match(/^(\d+)(?:[.,](\d+))?/);
  if (!m) return null;
  // The game shows one decimal (two for multipliers); anything after that is the unit misread as digits.
  const dec = m[2] ? m[2].slice(0, multiply ? 2 : 1) : "";
  const num = Number(dec ? `${m[1]}.${dec}` : m[1]);
  if (!Number.isFinite(num)) return null;
  return { sign, num, multiply, name, hasDecimal: !!m[2] };
}

const cx = (b) => b.x + b.width / 2;

/** A stat line among OCR lines, matched against all known stat names. */
function asStat(line) {
  const p = splitStatLine(line.text);
  if (!p) return null;
  const m = matchStat(p.name, allStatNames());
  return m && m.score >= 0.6 ? { ...p, line } : null;
}

/**
 * Finds riven cards in a full-screen OCR result. Returns screen-fraction rectangles around each
 * card's text (title to MR line), padded so a closer second read can be done on just that area.
 */
export function locateCards(lines) {
  const stats = lines.map(asStat).filter(Boolean);
  const groups = [];
  for (const s of stats.sort((a, b) => cx(a.line.boundingBox) - cx(b.line.boundingBox))) {
    const b = s.line.boundingBox;
    const g = groups.find((g) => Math.abs(g.cx - cx(b)) < 0.07);
    if (g) { g.items.push(s); g.cx = (g.cx * (g.items.length - 1) + cx(b)) / g.items.length; }
    else groups.push({ cx: cx(b), items: [s] });
  }
  const cards = [];
  for (const g of groups) {
    // Split a column into separate cards where stat lines are far apart vertically.
    const items = g.items.sort((a, b) => a.line.boundingBox.y - b.line.boundingBox.y);
    let cur = [];
    const flush = () => { if (cur.length) cards.push(cur); cur = []; };
    for (const it of items) {
      const prev = cur[cur.length - 1];
      if (prev && it.line.boundingBox.y - (prev.line.boundingBox.y + prev.line.boundingBox.height) > 0.05) flush();
      cur.push(it);
    }
    flush();
  }
  return cards.filter((c) => c.length >= 2 && c.length <= 4).map((c) => {
    const bs = c.map((s) => s.line.boundingBox);
    const lh = Math.max(...bs.map((b) => b.height));
    const x0 = Math.min(...bs.map((b) => b.x)), x1 = Math.max(...bs.map((b) => b.x + b.width));
    const y0 = Math.min(...bs.map((b) => b.y)), y1 = Math.max(...bs.map((b) => b.y + b.height));
    const padX = Math.max(0.02, (x1 - x0) * 0.12);
    // Title sits about two line heights above the first stat; the MR line about two below the last.
    const rect = { x: Math.max(0, x0 - padX), y: Math.max(0, y0 - lh * 2.6), width: 0, height: 0 };
    rect.width = Math.min(1, x1 + padX) - rect.x;
    rect.height = Math.min(1, y1 + lh * 2.8) - rect.y;
    return { rect, statRect: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, lines: c.map((s) => s.line) };
  });
}

/**
 * One card's lines (any coordinates, top to bottom) -> { title, stats: [{ sign, num, multiply, name }], mr, rerolls }.
 * Stat names wrapped onto a second line are joined back.
 */
export function parseCard(lines) {
  const sorted = [...lines].sort((a, b) => a.boundingBox.y - b.boundingBox.y || a.boundingBox.x - b.boundingBox.x);
  const names = allStatNames();
  const stats = [];
  let title = null, mr = null, rerolls = null;
  for (const l of sorted) {
    const text = l.text.trim();
    const mrm = text.match(/\bMR\s*(\d{1,2})\b(.*)$/i);
    if (mrm) {
      mr = Number(mrm[1]);
      const rr = mrm[2].match(/(\d{1,3})\s*\W*$/);
      if (rr) rerolls = Number(rr[1].length > 1 && rr[1][0] === "0" ? rr[1].slice(1) : rr[1]);
      continue;
    }
    if (mr != null) {
      // Reroll count drawn after a cycle icon that OCR often reads as "0" or "O".
      const rr = text.match(/^[0Oo@©Cc]?\s*(\d{1,3})\s*\W*$/);
      if (rr && rerolls == null) rerolls = Number(rr[1]);
      continue;
    }
    const p = splitStatLine(text);
    const m = p && matchStat(p.name, names);
    if (p && m && m.score >= 0.6) { stats.push({ ...p, raw: text }); continue; }
    const last = stats[stats.length - 1];
    if (last) {
      // A wrapped continuation like "(x2 for Heavy Attacks)": keep it if it makes the name match better.
      const joined = `${last.name} ${text}`;
      const a = matchStat(last.name, names), b = matchStat(joined, names);
      if (b && a && b.score > a.score) { last.name = joined; last.raw += ` ${text}`; }
      continue;
    }
    if (/[a-z]{3}/i.test(text)) title = title ? title : text; // first wordy line above the stats
  }
  return { title, stats, mr, rerolls };
}
