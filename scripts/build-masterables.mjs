// Builds public/data/masterables.json from the @wfcd/items package.
// Run with `npm run data` after updating @wfcd/items (npm i -D @wfcd/items@latest).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "node_modules", "@wfcd", "items", "data", "json");

const FILES = [
  "Warframes", "Primary", "Secondary", "Melee", "Pets", "Sentinels",
  "SentinelWeapons", "Archwing", "Arch-Gun", "Arch-Melee", "Misc",
];

// Groups whose items use the "warframe" XP curve (1000 * rank^2, 200 mastery per rank).
const FRAME_LIKE = new Set(["Warframes", "Necramechs", "Archwing", "Companions", "K-Drives"]);

function group(x) {
  const pc = x.productCategory;
  if (pc === "Suits") return "Warframes";
  if (pc === "MechSuits") return "Necramechs";
  if (pc === "SpaceSuits") return "Archwing";
  if (pc === "SpecialItems") return "Warframes";
  if (pc === "SpaceGuns") return "Arch-Guns";
  if (pc === "SpaceMelee") return "Arch-Melee";
  if (pc === "OperatorAmps") return "Secondary";
  if (pc === "SentinelWeapons") return "Companion Weapons";
  if (x.category === "Pets" || x.category === "Sentinels") return "Companions";
  if (x.type === "K-Drive Component") return "K-Drives";
  if (x.type === "Kitgun Component") return "Kitguns";
  if (x.category === "Primary" || x.category === "Secondary" || x.category === "Melee") return x.category;
  return x.category || "Other";
}

const seen = new Map();
for (const f of FILES) {
  const items = JSON.parse(fs.readFileSync(path.join(dir, `${f}.json`), "utf8"));
  for (const x of items) {
    if (!x.masterable || seen.has(x.uniqueName)) continue;
    const g = group(x);
    seen.set(x.uniqueName, {
      n: x.name,
      u: x.uniqueName,
      g,
      k: FRAME_LIKE.has(g) ? "frame" : "weapon",
      cap: x.maxLevelCap || (g === "Necramechs" ? 40 : 30),
      p: !!x.isPrime,
      v: !!x.vaulted,
      mr: x.masteryReq || 0,
      img: x.imageName || null,
    });
  }
}

const out = [...seen.values()].sort((a, b) => a.g.localeCompare(b.g) || a.n.localeCompare(b.n));
const outFile = path.join(root, "public", "data", "masterables.json");
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(out));

const counts = {};
for (const x of out) counts[x.g] = (counts[x.g] || 0) + 1;
console.log(`Wrote ${out.length} masterable items to ${path.relative(root, outFile)}`);
console.log(counts);

// Star chart node names (arbitration schedule, and new places the world state feed only gives as codes).
const nodes = JSON.parse(fs.readFileSync(path.join(root, "node_modules", "warframe-worldstate-data", "dist", "data", "solNodes.json"), "utf8"));
const compact = {};
for (const [k, v] of Object.entries(nodes)) compact[k] = { n: v.value, e: v.enemy, t: v.type };
fs.writeFileSync(path.join(root, "public", "data", "nodes.json"), JSON.stringify(compact));
console.log(`Wrote ${Object.keys(compact).length} nodes`);

// Item names for everything in the game (inventory shows non-tradable items too).
// And prime sets with the parts (and counts) each one needs, used for "complete sets".
{
  const names = {};
  const primeSets = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    for (const x of JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))) {
      if (x.uniqueName && x.name && !names[x.uniqueName]) names[x.uniqueName] = x.name;
      if (x.isPrime && Array.isArray(x.components) && x.components.length) {
        primeSets.push({ u: x.uniqueName, n: x.name, parts: x.components.map((c) => ({ u: c.uniqueName, c: c.itemCount || 1 })) });
      }
    }
  }
  fs.writeFileSync(path.join(root, "public", "data", "names.json"), JSON.stringify(names));
  fs.writeFileSync(path.join(root, "public", "data", "primeSets.json"), JSON.stringify(primeSets));
  console.log(`Wrote ${Object.keys(names).length} item names and ${primeSets.length} prime sets`);
}

// Every possible relic reward with its warframe.market slug (for the reward overlay).
{
  const relics = JSON.parse(fs.readFileSync(path.join(dir, "Relics.json"), "utf8"));
  const rewards = new Map();
  for (const r of relics) for (const w of r.rewards || []) {
    const it = w.item || {};
    if (it.name && !rewards.has(it.name)) rewards.set(it.name, { n: it.name, u: it.uniqueName || null, slug: it.warframeMarket?.urlName || null });
  }
  fs.writeFileSync(path.join(root, "public", "data", "relicRewards.json"), JSON.stringify([...rewards.values()]));
  console.log(`Wrote ${rewards.size} relic rewards`);
}

// Riven stats: base value, name prefix and suffix for each stat, per riven type.
// From warframe-public-export-plus (MIT, calamity-inc / browse.wf).
{
  const pe = path.join(root, "node_modules", "warframe-public-export-plus");
  const upgrades = JSON.parse(fs.readFileSync(path.join(pe, "ExportUpgrades.json"), "utf8"));
  const dict = JSON.parse(fs.readFileSync(path.join(pe, "dict.en.json"), "utf8"));
  const out = {};
  for (const [type, u] of Object.entries(upgrades)) {
    if (!type.includes("/Randomized/") || !u.upgradeEntries) continue;
    const stats = {};
    for (const e of u.upgradeEntries) {
      // Card text, e.g. "|val|% <DT_FIRE_COLOR>Heat" -> name "Heat", unit "%" (used to read cards on screen).
      const loc = String(dict[e.upgradeValues?.[0]?.locTag] ?? "");
      const m = loc.match(/^\|[A-Za-z0-9_]+\|(%|s)?\s*(.*)$/);
      const name = (m ? m[2] : loc).replace(/<[^>]*>/g, "").replace(/\|[A-Za-z0-9_]+\|/g, "").replace(/\s+/g, " ").trim();
      const unit = /FactionDamage/.test(e.tag) ? "x" : m?.[1] ?? "";
      // The game stores a few stats as reductions (ammo use, combo chance) but the card shows them the normal
      // way round. Recoil is the only one whose good roll is really shown as a minus.
      const raw = e.upgradeValues?.[0]?.value ?? 0;
      stats[e.tag] = [e.tag === "WeaponRecoilReductionMod" ? raw : Math.abs(raw), dict[e.prefixTag] ?? "", dict[e.suffixTag] ?? "", name, unit];
    }
    out[type] = stats;
  }
  fs.writeFileSync(path.join(root, "public", "data", "rivenStats.json"), JSON.stringify(out));
  console.log(`Wrote riven stats for ${Object.keys(out).length} riven types`);
}

// ---------- bounty names: Holdfasts (Zariman), Cavia (Sanctum) and The Hex (Höllvania) ----------
// The live bounty list comes from oracle.browse.wf with game paths only; these turn them into text.
{
  const pe = path.join(root, "node_modules", "warframe-public-export-plus");
  const regions = JSON.parse(fs.readFileSync(path.join(pe, "ExportRegions.json"), "utf8"));
  const challenges = JSON.parse(fs.readFileSync(path.join(pe, "ExportChallenges.json"), "utf8"));
  const dict = JSON.parse(fs.readFileSync(path.join(pe, "dict.en.json"), "utf8"));
  const title = (s) => s.toLowerCase().replace(/(^|[\s-])\w/g, (x) => x.toUpperCase());
  const systems = new Set(["/Lotus/Language/Zariman/ZarimanRegionName", "/Lotus/Language/InfestedMicroplanet/SolarMapDeimosName", "/Lotus/Language/1999/1999MapName"]);
  const nodes = {};
  for (const [k, r] of Object.entries(regions)) {
    if (!systems.has(r.systemName) || !dict[r.name]) continue;
    nodes[k] = [dict[r.name], dict[r.missionName] ? title(dict[r.missionName]) : ""];
  }
  const tasks = {};
  for (const [k, c] of Object.entries(challenges)) {
    if (!/\/Challenges\/(Zariman|EntratiLab|Vania)\//.test(k) || !dict[c.description]) continue;
    const text = dict[c.description].split(/\r?\n/).pop().split("|COUNT|").join(String(c.requiredCount ?? "")).replace(/\|[A-Z_]+\|/g, "").trim();
    tasks[k] = [text, dict[c.name] ?? ""];
  }
  fs.writeFileSync(path.join(root, "public", "data", "bounties.json"), JSON.stringify({ nodes, tasks }));
  console.log(`Wrote bounty names: ${Object.keys(nodes).length} nodes, ${Object.keys(tasks).length} tasks`);
}

// ---------- advisor data: Loid's arcane packs, Vosfor per arcane, and mod rarities (for Endo costs) ----------
{
  const pe = path.join(root, "node_modules", "warframe-public-export-plus");
  const read = (f) => JSON.parse(fs.readFileSync(path.join(pe, f), "utf8"));
  const dict = read("dict.en.json"), arcanes = read("ExportArcanes.json"), packs = read("ExportBoosterPacks.json"), upgrades = read("ExportUpgrades.json");
  const vosfor = {};
  for (const [u, a] of Object.entries(arcanes)) if (a.distillPointValue) vosfor[u] = a.distillPointValue;
  const out = { packs: [], vosfor, rarity: {} };
  for (const [u, p] of Object.entries(packs)) {
    if (!u.includes("/EntratiLabsArcanePack")) continue; // the ones Loid sells for 200 Vosfor
    const drops = {}; // arcane -> average number per pack
    const inTier = {};
    for (const c of p.components) inTier[c.Rarity] = (inTier[c.Rarity] ?? 0) + 1;
    for (const roll of p.rarityWeightsPerRoll) {
      const total = Object.entries(roll).reduce((s, [r, w]) => s + (inTier[r] ? w : 0), 0);
      for (const c of p.components) drops[c.Item] = (drops[c.Item] ?? 0) + (roll[c.Rarity] / total / inTier[c.Rarity]) * c.Amount;
    }
    out.packs.push({ n: (dict[p.name] ?? u.split("/").pop()).replace(/ Arcane Collection$/, ""), cost: 200, drops });
  }
  for (const [u, m] of Object.entries(upgrades)) if (m.fusionLimit === 10 && m.rarity && !u.includes("/Randomized/")) out.rarity[u] = m.rarity;
  fs.writeFileSync(path.join(root, "public", "data", "advisor.json"), JSON.stringify(out));
  console.log(`Wrote ${out.packs.length} arcane packs, ${Object.keys(vosfor).length} Vosfor values, ${Object.keys(out.rarity).length} rank 10 mods`);
}

// ---------- relic contents, keyed by game path without the refinement (all four hold the same parts) ----------
{
  const out = {};
  for (const r of JSON.parse(fs.readFileSync(path.join(dir, "Relics.json"), "utf8"))) {
    // Requiem Eterna comes in one refinement: eight mods at 9.5% each, and something untradable otherwise.
    if (r.uniqueName.endsWith("ImmortalOmniA") && r.rewards?.length) {
      out[r.uniqueName] = {
        n: r.name.replace(/ Relic$/, ""),
        d: [...r.rewards.map((w) => ({ n: w.item.name, s: w.item.warframeMarket?.urlName ?? null, t: "e" })), { n: "Other rewards", s: null, t: "o" }],
      };
      continue;
    }
    // The intact version, with the standard six drops (the odds are fixed per refinement).
    if (!/Bronze$/.test(r.uniqueName) || r.rewards?.length !== 6) continue;
    out[r.uniqueName.replace(/Bronze$/, "")] = {
      n: r.name.replace(/ Intact$/, ""),
      d: r.rewards.map((w) => ({ n: w.item.name, s: w.item.warframeMarket?.urlName ?? null, t: w.chance < 5 ? "r" : w.chance < 20 ? "u" : "c" })),
    };
  }
  fs.writeFileSync(path.join(root, "public", "data", "relics.json"), JSON.stringify(out));
  console.log(`Wrote contents of ${Object.keys(out).length} relics`);
}
