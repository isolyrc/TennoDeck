import { useFloor } from "../lib/plat";

/** "Hide under 30p": the same setting on every page that lists things to sell. */
export default function FloorToggle({ hidden = 0 }: { hidden?: number }) {
  const f = useFloor();
  return (
    <span className="inline small floor" title="Hides anything selling for less than this each, in Inventory and in My orders. Items without a price stay.">
      <label className="chk"><input type="checkbox" checked={f.on} onChange={(e) => f.set({ on: e.target.checked, plat: f.plat })} />Hide under</label>
      <input className="num" type="number" min={1} aria-label="Minimum platinum" value={f.plat} onChange={(e) => f.set({ on: f.on, plat: Math.max(1, Math.round(Number(e.target.value)) || 1) })} />
      <span>p{f.on && hidden > 0 && <span className="muted"> · {hidden} hidden</span>}</span>
    </span>
  );
}
