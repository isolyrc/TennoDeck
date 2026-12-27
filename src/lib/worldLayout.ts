// World State: which sections are shown, and in what order.
import { useStored } from "./store";

export const SECTIONS = [
  ["cascade", "Steel Path Void Cascade"], ["weekly", "Weekly checklist"], ["cycles", "Open-world cycles"], ["arbitration", "Arbitration"],
  ["darvo", "Darvo's Deal"], ["archon", "Archon Hunt"], ["baro", "Baro Ki'Teer"], ["teshin", "Steel Path · Teshin"], ["varzia", "Prime Resurgence · Varzia"],
  ["deep", "Deep Archimedea"], ["temporal", "Temporal Archimedea"], ["fissures", "Void Fissures"], ["bounties", "Bounties"], ["invasions", "Invasions"],
] as const;
export type SectionId = (typeof SECTIONS)[number][0];
export interface Layout { order: SectionId[]; hidden: SectionId[] }
const DEFAULT = SECTIONS.map(([id]) => id);

/** Your order, with sections it doesn't know yet (from a newer version) put after the one they normally follow. */
export function fullOrder(saved: readonly string[] | undefined): SectionId[] {
  const out = [...new Set(saved ?? [])].filter((id): id is SectionId => (DEFAULT as string[]).includes(id));
  DEFAULT.forEach((id, i) => { if (!out.includes(id)) out.splice(i ? out.indexOf(DEFAULT[i - 1]) + 1 : 0, 0, id); });
  return out;
}
export function move(order: SectionId[], id: SectionId, by: -1 | 1) {
  const i = order.indexOf(id), j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const out = [...order];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
export function useLayout() {
  const [saved, set] = useStored<Layout | null>("worldLayout", null);
  return { order: fullOrder(saved?.order), hidden: saved?.hidden ?? [], custom: !!saved, set };
}
