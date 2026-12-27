import { useEffect, useState } from "react";
import { local, onLocalEvent, type GameState } from "../lib/local";
import { bestIndex, RELIC_DEFAULTS, type RelicEvent, type RelicPrefs, type RelicResult } from "../lib/relics";
import { useStored } from "../lib/store";
import { fmtAgo, useNow } from "../lib/util";
import RelicValues from "./RelicValues";

interface Status { available: boolean; hotkey: string | null; history: RelicResult[]; game: GameState & { instant: string; overwolf: boolean } }

const INSTANT_TEXT: Record<string, string> = {
  on: "on: the reward screen is detected instantly",
  off: "waiting for the game to start",
  busy: "another program is using the game's debug output, so Tenno Deck reads the log file instead (can be a few seconds late)",
  blocked: "paused while Overwolf is running so AlecaFrame keeps working; using the log file (can be a few seconds late) and the hotkey",
  error: "unavailable on this PC; using the log file and the hotkey",
};

const HOTKEYS = ["CommandOrControl+Shift+R", "Alt+R", "F8", "CommandOrControl+Alt+R", ""];
const prettyKey = (k: string) => (k ? k.replace("CommandOrControl", "Ctrl") : "off");

function ResultRow({ r }: { r: RelicResult }) {
  const now = useNow(30e3);
  const bp = bestIndex(r.slots, (s) => s.plat);
  return (
    <tr>
      <td className="muted small" style={{ whiteSpace: "nowrap" }}>{fmtAgo(r.at, now)}<div>{r.reason}</div></td>
      <td>
        <div className="relic-row">
          {r.slots.map((s, i) => (
            <div key={i} className={`relic-cell${i === bp ? " best" : ""}`}>
              <b>{s.name ?? <span className="muted">not recognised</span>}</b>
              {s.name && <div className="small">
                <span className="plat">{s.plat != null ? `${s.plat}p` : "—"}</span>
                {s.ducats != null && <span className="muted"> · {s.ducats} dc</span>}
                {s.owned != null && <span className="muted"> · own {s.owned}</span>}
              </div>}
            </div>
          ))}
        </div>
      </td>
      <td className="r muted small">{r.ms} ms</td>
    </tr>
  );
}

export default function Relics() {
  const [tab, setTab] = useStored<"mine" | "screen">("relicTab", "mine");
  return (
    <div className="page">
      <div className="page-head"><h2>Relics</h2></div>
      <div className="tabs">
        <button className={tab === "mine" ? "on" : ""} onClick={() => setTab("mine")}>My relics</button>
        <button className={tab === "screen" ? "on" : ""} onClick={() => setTab("screen")}>Reward screen</button>
      </div>
      {tab === "mine" ? <RelicValues /> : <RewardScreen />}
    </div>
  );
}

/** The overlay that prices the rewards when a relic opens. */
function RewardScreen() {
  const [status, setStatus] = useState<Status | null>(null);
  const [prefsRaw, setPrefs] = useStored<Partial<RelicPrefs>>("relics", {});
  const prefs = { ...RELIC_DEFAULTS, ...prefsRaw };
  const [msg, setMsg] = useState<string>();
  const [countdown, setCountdown] = useState<number | null>(null);

  const load = () => local<Status>("GET", "/local/relics").then(setStatus).catch((e) => setMsg(e.message));
  useEffect(() => {
    load();
    return onLocalEvent((type, data) => {
      if (type === "relic" && (data as RelicEvent).type === "result") load();
      if (type === "game") setStatus((s) => (s ? { ...s, game: data as Status["game"] } : s));
    });
  }, []);

  const update = (patch: Partial<RelicPrefs>) => {
    setPrefs({ ...prefsRaw, ...patch });
    // Settings are saved to disk first, then the desktop app re-reads them.
    setTimeout(() => local("POST", "/local/relics/prefs").then(load).catch(() => {}), 700);
  };

  async function scanSoon() {
    setMsg(undefined);
    for (let i = 3; i > 0; i--) { setCountdown(i); await new Promise((r) => setTimeout(r, 1000)); }
    setCountdown(0);
    try {
      const r = await local<RelicResult>("POST", "/local/relics/scan", {});
      setMsg(r?.n ? `Found ${r.n} reward${r.n > 1 ? "s" : ""} in ${r.ms} ms.` : "No reward cards found on screen.");
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setCountdown(null);
      load();
    }
  }

  if (!status) return <p className="muted">Loading…</p>;
  const g = status.game;
  return (
    <>
      <p className="muted small">Prices on the reward screen, read from your screen with Windows' text recognition.</p>
      {!status.available && <p className="error">The reward overlay works in the Tenno Deck desktop app (it needs screen capture and an overlay window).</p>}

      <div className="grid">
        <section className="card">
          <header className="card-head"><h3>How it triggers</h3></header>
          <label className="chk"><input type="checkbox" checked={prefs.auto} onChange={(e) => update({ auto: e.target.checked })} />Scan automatically when the reward screen opens</label>
          <label className="chk"><input type="checkbox" checked={prefs.instant} onChange={(e) => update({ instant: e.target.checked })} />Instant detection</label>
          <p className="muted small" style={{ marginTop: 4 }}>{prefs.instant ? INSTANT_TEXT[g.instant] ?? g.instant : "Off: uses the log file only (can be a few seconds late)."}</p>
          <div className="row small" style={{ marginTop: 8 }}>
            <span>Scan hotkey</span>
            <select value={prefs.hotkey} onChange={(e) => update({ hotkey: e.target.value })}>
              {HOTKEYS.map((k) => <option key={k} value={k}>{prettyKey(k)}</option>)}
            </select>
            {status.available && <span className="muted">{status.hotkey ? "active" : prefs.hotkey ? "couldn't register (in use by another app?)" : ""}</span>}
          </div>
        </section>

        <section className="card">
          <header className="card-head"><h3>Overlay</h3></header>
          <div className="row small">
            <span>Show for</span>
            <input className="num" type="number" min={5} max={60} value={prefs.seconds} onChange={(e) => update({ seconds: Math.min(60, Math.max(5, Number(e.target.value))) })} />
            <span>seconds (it also closes when the reward screen does)</span>
          </div>
          <div className="row small" style={{ marginTop: 8 }}>
            <span>Warframe UI scale</span>
            <input className="num" type="number" min={50} max={100} value={prefs.uiScale} onChange={(e) => update({ uiScale: Math.min(100, Math.max(50, Number(e.target.value))) })} />
            <span className="muted">% (only change this if you lowered it in the game's settings)</span>
          </div>
          <label className="chk small" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={prefs.saveScreenshot} onChange={(e) => update({ saveScreenshot: e.target.checked })} />
            Save the last scanned screenshot (for troubleshooting)
          </label>
          <div className="row" style={{ marginTop: 10 }}>
            <button disabled={!status.available} onClick={() => local("POST", "/local/relics/test")}>Show test overlay</button>
            <button className="primary" disabled={!status.available || countdown != null} onClick={scanSoon}>
              {countdown ? `Scanning in ${countdown}…` : countdown === 0 ? "Scanning…" : "Scan screen in 3 s"}
            </button>
          </div>
          {msg && <p className="muted small">{msg}</p>}
          <p className="muted small">Use the game's <b>Borderless</b> or <b>Windowed</b> display mode; exclusive full screen can hide overlays and block screenshots.</p>
        </section>
      </div>

      <section className="card wide">
        <header className="card-head"><h3>Recent scans</h3></header>
        {!status.history.length && <p className="muted">Nothing yet. Open a relic in game, or press the hotkey on the reward screen.</p>}
        <table className="table"><tbody>{status.history.map((r) => <ResultRow key={r.at} r={r} />)}</tbody></table>
      </section>
    </>
  );
}
