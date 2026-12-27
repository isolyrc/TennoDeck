// Rivens > Cycling: grades for the riven(s) on the in-game cycle screen, and which roll to keep.
import { Fragment, useEffect, useState } from "react";
import { local, onLocalEvent, type GameState } from "../lib/local";
import { confidence, RIVEN_CYCLE_DEFAULTS, shortStat, type CycleEvent, type CycleResult, type RivenCyclePrefs } from "../lib/rivenCycle";
import { gradeClass } from "../lib/rivens";
import { useStored } from "../lib/store";
import { fmtAgo, useNow } from "../lib/util";

interface Status {
  available: boolean; hotkey: string | null; history: CycleResult[]; game: GameState;
  calibration: { weapons: Record<string, { exact?: number; lo?: number; hi?: number }>; ratios: { ref: string; r: number }[] };
}

const HOTKEYS = ["CommandOrControl+Shift+K", "Alt+K", "F9", "CommandOrControl+Alt+K", ""];
const prettyKey = (k: string) => (k ? k.replace("CommandOrControl", "Ctrl") : "off");

function Grade({ g, big }: { g: string; big?: boolean }) {
  return <span className={`grade ${gradeClass(g)}${big ? " big-grade" : ""}`}>{g}</span>;
}

function Result({ r, now }: { r: CycleResult; now: number }) {
  const conf = confidence(r);
  return (
    <div className="cycle-result">
      <div className="row small muted">
        <span>{fmtAgo(r.at, now)} · {r.reason}{r.weapon ? ` · ${r.weapon.name}` : ""}</span>
        {conf && <span className={`tag${conf.label === "exact" ? " sp" : ""}`} title={conf.tip}>{conf.label}</span>}
        {r.pick && <span>Tenno Deck pick: <b>{r.pick.reason}</b></span>}
      </div>
      {!r.cards.length && <p className="muted small">No riven card found on screen.</p>}
      <div className="cycle-cards">
        {r.cards.map((c, i) => (
          <div key={i} className={`cycle-card${c.best ? " best" : ""}`}>
            <div className="cycle-card-head">
              <b>{c.title ?? "Riven"}</b>
              {c.overall && <Grade g={c.overall.grade} big />}
            </div>
            {c.best && <div className="tag sp" style={{ marginBottom: 6 }}>Keep this one</div>}
            <div className="riven-stats">
              {c.stats.map((s) => (
                <Fragment key={s.tag}>
                  <span className={s.curse ? "neg" : "pos"} title={s.odd ? "This number doesn't fit the usual ±10% range; the read or the calibration may be off." : undefined}>
                    {s.shown} {shortStat(s.name)}{s.odd ? " ?" : ""}
                  </span>
                  <Grade g={s.grade} />
                </Fragment>
              ))}
            </div>
            {!c.stats.length && <p className="muted small">{r.weapon === null ? "Weapon not recognised from the card title." : "No stats read."}</p>}
            {c.exact && <p className="muted small" style={{ marginTop: 6 }}>Your inventory has this riven: exact rolls.</p>}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function RivenCycle() {
  const now = useNow(5000);
  const [status, setStatus] = useState<Status | null>(null);
  const [prefsRaw, setPrefs] = useStored<Partial<RivenCyclePrefs>>("rivenCycle", {});
  const prefs = { ...RIVEN_CYCLE_DEFAULTS, ...prefsRaw };
  const [msg, setMsg] = useState<string>();
  const [countdown, setCountdown] = useState<number | null>(null);

  const load = () => local<Status>("GET", "/local/rivens/cycle").then(setStatus).catch((e) => setMsg(e.message));
  useEffect(() => {
    load();
    return onLocalEvent((type, data) => {
      if (type === "riven" && (data as CycleEvent).type === "result") load();
    });
  }, []);

  const update = (patch: Partial<RivenCyclePrefs>) => {
    setPrefs({ ...prefsRaw, ...patch });
    setTimeout(() => local("POST", "/local/relics/prefs").then(load).catch(() => {}), 700);
  };

  async function scanSoon() {
    setMsg(undefined);
    for (let i = 3; i > 0; i--) { setCountdown(i); await new Promise((r) => setTimeout(r, 1000)); }
    setCountdown(0);
    try {
      const r = await local<CycleResult>("POST", "/local/rivens/cycle/scan", {});
      setMsg(r?.cards.length ? `Read ${r.cards.length} riven card${r.cards.length > 1 ? "s" : ""} in ${r.ms} ms.` : "No riven card found on screen.");
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setCountdown(null);
      load();
    }
  }

  if (!status) return <section className="card wide"><p className="muted">Loading…</p></section>;
  const learned = Object.values(status.calibration.weapons).filter((w) => w.exact).length;
  return (
    <>
      <div className="grid">
        <section className="card">
          <header className="card-head"><h3>Riven cycling</h3></header>
          {!status.available && <p className="error small">This works in the Tenno Deck desktop app (it needs screen capture and an overlay window).</p>}
          <p className="small">Cycle a riven in game and Tenno Deck reads both rolls off the screen, grades every stat, and marks which one to keep, over the game.</p>
          <label className="chk"><input type="checkbox" checked={prefs.auto} onChange={(e) => update({ auto: e.target.checked })} />Read automatically after each cycle</label>
          <div className="row small" style={{ marginTop: 8 }}>
            <span>Read hotkey</span>
            <select value={prefs.hotkey} onChange={(e) => update({ hotkey: e.target.value })}>
              {HOTKEYS.map((k) => <option key={k} value={k}>{prettyKey(k)}</option>)}
            </select>
            {status.available && <span className="muted">{status.hotkey ? "active" : prefs.hotkey ? "couldn't register (in use?)" : ""}</span>}
          </div>
          <div className="row small" style={{ marginTop: 8 }}>
            <span>Show grades for</span>
            <input className="num" type="number" min={10} max={300} value={prefs.seconds} onChange={(e) => update({ seconds: Math.min(300, Math.max(10, Number(e.target.value))) })} />
            <span>seconds (they also close when you pick a roll)</span>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button disabled={!status.available} onClick={() => local("POST", "/local/rivens/cycle/test")}>Show test overlay</button>
            <button className="primary" disabled={!status.available || countdown != null} onClick={scanSoon}>
              {countdown ? `Reading in ${countdown}…` : countdown === 0 ? "Reading…" : "Read screen in 3 s"}
            </button>
          </div>
          {msg && <p className="muted small">{msg}</p>}
        </section>

        <section className="card">
          <header className="card-head"><h3>How the grades work</h3></header>
          <p className="small">Each stat rolls between 90% and 110% of its average: <b>S</b> is a top roll, <b>B</b> average, <b>F</b> the bottom. For a curse, smaller is better. The overall grade is the average.</p>
          <p className="small"><b>Pick</b>: better stats first (critical chance, critical damage, multishot and damage beat zoom or ammo; a curse on a stat nobody uses is a plus), then better rolls.</p>
          <p className="small muted">Keep <b>Show ranked</b> ticked in game. Exact grades need the weapon's real disposition: Tenno Deck learns it from your inventory, or narrows it down with every cycle. Weapons learned exactly: {learned}.</p>
          <button className="ghost" onClick={() => local("POST", "/local/rivens/cycle/reset", {}).then(load)}>Forget what it learned</button>
        </section>
      </div>

      <section className="card wide">
        <header className="card-head"><h3>Recent reads</h3><span className="muted small">{status.history.length ? `${status.history.length} this session` : ""}</span></header>
        {!status.history.length && <p className="muted">Nothing yet. Cycle a riven in game, or press the hotkey with a riven card on screen.</p>}
        {status.history.slice(0, 8).map((r) => <Result key={r.at} r={r} now={now} />)}
      </section>
    </>
  );
}
