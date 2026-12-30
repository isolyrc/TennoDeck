import type { MemoryStatus } from "../lib/inventory";
import { local } from "../lib/local";
import { RELIC_DEFAULTS, type RelicPrefs } from "../lib/relics";
import { useStored } from "../lib/store";
import { Setting } from "../pages/Settings";
import Switch from "./Switch";

/** The two things Tenno Deck does with the running game by itself, each with its own switch (to rule it out when the game misbehaves). */
export default function GameContact({ m }: { m: MemoryStatus }) {
  const [raw, setPrefs] = useStored<Partial<RelicPrefs>>("relics", {});
  const instant = raw.instant ?? RELIC_DEFAULTS.instant;
  const setInstant = (v: boolean) => {
    setPrefs({ ...raw, instant: v });
    // Settings are saved to disk first, then the desktop app re-reads them.
    setTimeout(() => local("POST", "/local/relics/prefs").catch(() => {}), 700);
  };
  return (
    <section className="card">
      <header className="card-head"><h3>While Warframe is running</h3></header>
      <Setting title="Automatic inventory reads" about={!m.enabled ? "Reading from the game is off, under Inventory" : m.auto ? "After login, missions and trades, and every 10 min" : "Paused: only when you press Read now"}>
        <Switch on={m.enabled && m.auto} disabled={!m.enabled} label="Read my inventory automatically" onChange={(auto) => { local("POST", "/local/inventory/read-game-settings", { auto }).catch(() => {}); }} />
      </Setting>
      <Setting title="Instant detection" about={instant ? "Gets the game's log lines as they are written" : "Off: uses the log file only, so overlays can be a few seconds late"}>
        <Switch on={instant} label="Instant detection" onChange={setInstant} />
      </Setting>
      <p className="muted small">If the game gets stuck, turn off one at a time to see if it still happens.</p>
    </section>
  );
}
