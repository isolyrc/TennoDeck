// Steel Path Void Cascade with Omnia relics: finding the active ones, and telling you when one starts.
import { useEffect } from "react";
import { announce } from "./alerts";
import { getStored, setStored, storeReady } from "./store";
import { fmtLeft, getJSON } from "./util";

export interface Fissure { id: string; activation: string; expiry: string; node: string; enemy: string; missionType: string; tier: string; tierNum: number; isStorm: boolean; isHard: boolean }
export type NodeMap = Record<string, { n: string; e: string; t: string }>;

let nodesP: Promise<NodeMap> | null = null;
export const getNodes = () => (nodesP ??= getJSON<NodeMap>("/data/nodes.json"));

/** New places reach us as codes ("TauNode104", "Convoy_defense"): use our own names for those. */
export function named(f: Fissure, nodes?: NodeMap) {
  const n = nodes?.[f.node];
  return {
    node: n?.n ?? f.node.replace(/^TauNode(\d+)$/, "Tau, node $1"),
    enemy: n && f.enemy === f.node ? n.e : /^TauNode/.test(f.enemy) ? "" : f.enemy,
    mission: f.missionType.includes("_") ? n?.t ?? f.missionType.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : f.missionType,
  };
}

/** Fornax has one too, but the Origin System's is the one worth running. The feed calls it by code or by name. */
const inTau = (f: Fissure) => /^TauNode|\((Fornax|Perita)\)/.test(f.node);

export const spCascades = (list: Fissure[] | undefined, now: number) => (list ?? [])
  .filter((f) => f.isHard && f.tier === "Omnia" && /cascade/i.test(f.missionType) && !inTau(f) && Date.parse(f.activation) <= now && Date.parse(f.expiry) > now)
  .sort((a, b) => Date.parse(b.expiry) - Date.parse(a.expiry));

export const CASCADE_ALERT = "cascadeAlert", CASCADE_SEEN = "cascadeSeen";
const MIN_LEFT = 5 * 60e3; // not worth an alert when it's about to end

/** The ones to announce now; the rest of the active ones only get remembered. */
export const toAnnounce = (active: Fissure[], seen: string[], now: number) =>
  active.filter((f) => !seen.includes(f.id) && Date.parse(f.expiry) - now > MIN_LEFT);

async function check() {
  await storeReady();
  if (!getStored<boolean>(CASCADE_ALERT)) return;
  const [ws, nodes] = await Promise.all([getJSON<{ fissures?: Fissure[] }>("/api/worldstate"), getNodes()]);
  if (!getStored<boolean>(CASCADE_ALERT)) return;
  const now = Date.now(), active = spCascades(ws.fissures, now), seen = getStored<string[]>(CASCADE_SEEN) ?? [];
  const fresh = toAnnounce(active, seen, now);
  if (active.some((f) => !seen.includes(f.id))) setStored(CASCADE_SEEN, [...new Set([...seen, ...active.map((f) => f.id)])].slice(-30));
  if (!fresh.length) return;
  await announce("Steel Path Void Cascade is up", fresh.map((f) => `${named(f, nodes).node} · ${fmtLeft(Date.parse(f.expiry) - now)} left`).join("\n"), "cascade");
}

/** Mount once in App: looks every minute while the alert is on, on any page and in the tray. */
export function useCascadeAlert() {
  useEffect(() => {
    const run = () => { check().catch(() => {}); }; // no connection: try again next minute
    const first = setTimeout(run, 3000), t = setInterval(run, 60e3);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);
}
