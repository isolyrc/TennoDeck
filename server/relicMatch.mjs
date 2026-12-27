// Fuzzy-matches OCR text from a reward card to a real relic reward name.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_FILES = [path.join(ROOT, "dist", "data", "relicRewards.json"), path.join(ROOT, "public", "data", "relicRewards.json")];

export const norm = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim();
const squash = (s) => norm(s).replace(/ /g, "");

let candidates = null;
export function rewardCandidates() {
  if (candidates) return candidates;
  const file = DATA_FILES.find((f) => fs.existsSync(f));
  const list = file ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  candidates = list.map((r) => ({ ...r, key: squash(r.n) }));
  return candidates;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

const similarity = (a, b) => 1 - levenshtein(a, b) / Math.max(a.length, b.length, 1);

export const MATCH_THRESHOLD = 0.74;

/** Best reward for one card's text, or null if nothing is close enough. */
export function bestMatch(text) {
  // Drop stack prefixes such as "2 X" and stray OCR fragments of the card art.
  const t = squash(String(text).replace(/^\s*\d+\s*[xX]\s*/, ""));
  if (t.length < 4) return null;
  let best = null;
  for (const c of rewardCandidates()) {
    let s = similarity(t, c.key);
    // OCR sometimes adds junk around the name; also score the best window of the text.
    if (s < MATCH_THRESHOLD && t.length > c.key.length) {
      const i = t.indexOf(c.key.slice(0, 4));
      if (i >= 0) s = Math.max(s, similarity(t.slice(i, i + c.key.length), c.key) - 0.02);
    }
    if (!best || s > best.score) best = { name: c.n, slug: c.slug, u: c.u, score: s };
  }
  return best && best.score >= MATCH_THRESHOLD ? { ...best, score: Math.round(best.score * 1000) / 1000 } : null;
}
