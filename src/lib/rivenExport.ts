// Export your rivens as text: a Markdown table, CSV (spreadsheets) or JSON.
import { getStored } from "./store";
import { FLOOR_DEFAULT, type Floor } from "./plat";
import { actionLabel, actionOf } from "./rivenTags";
import { cachedSimilar, floorOf, fmtStat, matchText, overall, rivenValue, statName, type OwnedRiven } from "./rivens";

export type ExportFormat = "md" | "csv" | "json";
export const POLARITY: Record<string, string> = {
  AP_ATTACK: "Madurai", AP_DEFENSE: "Vazarin", AP_TACTIC: "Naramon", AP_POWER: "Zenurik", AP_WARD: "Unairu", AP_PRECEPT: "Penjaga", AP_UMBRA: "Umbra",
};
const VALUE_FROM = { similar: "similar listings", floor: "unrolled floor (nothing similar)", brick: "unrolled floor (bad negative)", none: "" };
const statText = (r: OwnedRiven, curse: boolean) =>
  r.stats.filter((s) => s.curse === curse).map((s) => `${fmtStat(s) ?? (curse ? "-" : "+")} ${statName(s)} (${s.grade})`);

function toRow(r: OwnedRiven) {
  const p = cachedSimilar(r), ok = p && !p.error && p.count;
  return {
    weapon: r.weaponName, name: r.name ?? "", grade: overall(r)?.grade ?? "", positives: statText(r, false), negatives: statText(r, true),
    polarity: r.polarity ? POLARITY[r.polarity] ?? r.polarity : "", rolls: r.rerolls, rank: r.rank, mr: r.mr,
    disposition: r.weapon?.disposition ?? null, similarLowest: ok ? p.low : null, similarMedian: ok ? p.median : null,
    similarListed: p && !p.error ? p.count : null, similarMatch: ok ? matchText(p) : null, exactLowest: ok ? (p.level ? p.exact?.low ?? null : p.low) : null, unrolledFloor: floorOf(r.weapon?.slug) ?? null, value: rivenValue(r)?.plat ?? null, valueFrom: VALUE_FROM[rivenValue(r)?.from ?? "none"],
    action: actionLabel(actionOf(r, (getStored<Floor>("minPlat") ?? FLOOR_DEFAULT).plat)) ?? "",
  };
}

export function exportRivens(list: OwnedRiven[], format: ExportFormat): string {
  const rows = list.map(toRow);
  if (format === "json") return JSON.stringify(rows, null, 2);
  const head = ["Weapon", "Name", "Grade", "Positives", "Negatives", "Polarity", "Rolls", "Rank", "MR", "Disposition", "Similar lowest (p)", "Similar median (p)", "Similar listed", "Similar match", "Exact lowest (p)", "Unrolled floor (p)", "Value (p)", "Value from", "Action"];
  const cells = rows.map((r) => [r.weapon, r.name, r.grade, r.positives.join(", "), r.negatives.join(", "), r.polarity, r.rolls, r.rank, r.mr, r.disposition, r.similarLowest, r.similarMedian, r.similarListed, r.similarMatch, r.exactLowest, r.unrolledFloor, r.value, r.valueFrom, r.action].map((c) => String(c ?? "")));
  if (format === "md") {
    const line = (c: string[]) => `| ${c.map((x) => x.replace(/\|/g, "\\|")).join(" | ")} |`;
    return [line(head), line(head.map(() => "---")), ...cells.map(line)].join("\n") + "\n";
  }
  // Excel reads a cell starting with + or - as a formula, so those start with a space.
  const q = (x: string) => { const v = /^[=+\-@]/.test(x) ? ` ${x}` : x; return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  return [head, ...cells].map((c) => c.map(q).join(",")).join("\r\n") + "\r\n";
}

export function saveText(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([type === "text/csv" ? "\ufeff" + text : text], { type: `${type};charset=utf-8` }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10e3);
}
