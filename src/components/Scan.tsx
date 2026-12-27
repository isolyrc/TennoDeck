import type { useSalesScan } from "../lib/advisor";
import { about } from "../lib/util";

/** "Load sales" button with progress, shared by the arcane and Endo advice. */
export default function Scan({ scan, slugs, label }: { scan: ReturnType<typeof useSalesScan>; slugs: string[]; label: string }) {
  const n = scan.missing(slugs).length;
  if (!n) return null; // nothing left to load here, even if another list is still loading
  return (
    <div className="scan">
      {scan.progress ? (
        <>
          <span className="muted small">Loading sales {scan.progress.done}/{scan.progress.total} </span>
          <button className="ghost" onClick={scan.stop}>Stop</button>
        </>
      ) : (
        <button className="primary" onClick={() => scan.start(slugs)} title="Asks warframe.market what each one sold for, at most 3 per second. Kept for a day.">
          {label} ({n}, {about(n / 1.7)})
        </button>
      )}
      {scan.error && <div className="error small">{scan.error}</div>}
    </div>
  );
}
