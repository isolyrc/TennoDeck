// Drawn in a transparent, click-through window over the game while the relic reward screen
// (or the riven cycle screen) is up.
import { useEffect, useState } from "react";
import { onLocalEvent } from "./lib/local";
import { bestIndex, type RelicEvent, type RelicResult } from "./lib/relics";
import { confidence, shortStat, type CycleEvent, type CycleResult } from "./lib/rivenCycle";
import { gradeClass } from "./lib/rivens";

export default function Overlay() {
  const [r, setR] = useState<RelicResult | null>(null);
  const [cy, setCy] = useState<CycleResult | null>(null);
  useEffect(() => onLocalEvent((type, data) => {
    if (type === "relic") {
      const ev = data as RelicEvent;
      if (ev.type === "hide") setR(null);
      else if (ev.result?.n) { setR(ev.result); setCy(null); }
    } else if (type === "riven") {
      const ev = data as CycleEvent;
      if (ev.type === "hide") setCy(null);
      else if (ev.result?.cards?.length) { setCy(ev.result); setR(null); }
    }
  }), []);
  if (cy) return <RivenOverlay r={cy} />;
  if (!r) return null;
  const bestPlat = bestIndex(r.slots, (s) => s.plat);
  const bestDucats = bestIndex(r.slots, (s) => s.ducats);
  return (
    <div className="ov">
      {r.slots.map((s, i) => (
        <div
          key={i}
          className={`ov-card${i === bestPlat ? " best" : ""}`}
          style={{ left: `${s.rect.x * 100}vw`, width: `${s.rect.width * 100}vw`, top: `${(s.rect.y + s.rect.height + 0.036) * 100}vh` }}
        >
          {s.name ? (
            <>
              {i === bestPlat && <div className="ov-badge">BEST PLAT</div>}
              <div className="ov-plat">{s.plat != null ? `${s.plat}p` : s.slug ? "no sellers" : "untradable"}</div>
              <div className="ov-row">
                {s.ducats != null && <span className={i === bestDucats ? "ov-hi" : ""}>{s.ducats} ducats</span>}
                {s.owned != null && <span>own {s.owned}</span>}
                {s.vaulted && <span>vaulted</span>}
              </div>
            </>
          ) : (
            <div className="ov-row">not recognised</div>
          )}
        </div>
      ))}
      {r.test && <div className="ov-test">Tenno Deck test overlay. It closes by itself.</div>}
    </div>
  );
}

function RivenOverlay({ r }: { r: CycleResult }) {
  const conf = confidence(r);
  return (
    <div className="ov">
      {r.cards.map((c, i) => {
        // Beside the card (the buttons under it stay clear): the left card of a pair gets it on its left.
        const width = 0.15;
        const left = r.cards.length > 1 && i === 0 ? c.rect.x - 0.012 - width : c.rect.x + c.rect.width + 0.012;
        return (
          <div
            key={i}
            className={`ov-card ov-riven${c.best ? " best" : ""}`}
            style={{ left: `${Math.max(0.005, Math.min(0.995 - width, left)) * 100}vw`, width: `${width * 100}vw`, top: `${Math.max(0.02, c.rect.y - 0.02) * 100}vh` }}
          >
            {c.best && <div className="ov-badge">KEEP THIS ONE</div>}
            {c.overall ? (
              <>
                <div className="ov-riven-head">
                  <span className={`ov-grade ${gradeClass(c.overall.grade)}`}>{c.overall.grade}</span>
                  <span className="ov-riven-sub">overall{conf && conf.label !== "exact" ? ` · ${conf.label}` : ""}</span>
                </div>
                {c.stats.map((s) => (
                  <div key={s.tag} className={`ov-stat${s.curse ? " curse" : ""}`}>
                    <span className="ov-stat-name">{s.shown} {shortStat(s.name)}</span>
                    <span className={`ov-grade small ${gradeClass(s.grade)}`}>{s.grade}</span>
                  </div>
                ))}
              </>
            ) : (
              <div className="ov-row">{r.weapon === null ? "weapon not recognised" : "no stats read"}</div>
            )}
          </div>
        );
      })}
      {r.pick && <div className="ov-pick">Tenno Deck pick: {r.pick.reason}</div>}
      {r.test && <div className="ov-test">Tenno Deck test overlay. It closes by itself.</div>}
    </div>
  );
}
