import { useState } from "react";
import { useInventory } from "../lib/inventory";
import { balance, bars, daysLeft, net, periodStart, usePlat, type Bar, type PlatTrade } from "../lib/plat";
import { setStored, useStored } from "../lib/store";
import { fmtAgo, useNow } from "../lib/util";

const STEPS = [20_000, 100_000, 1_000_000];
const n = (x: number) => x.toLocaleString();
const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${n(Math.abs(x))}p`;
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** Net platinum per day or week. Gains grow up from the line, losses down. */
function Chart({ list, weekly }: { list: Bar[]; weekly: boolean }) {
  const [on, setOn] = useState<number>();
  const up = Math.max(0, ...list.map((b) => b.net)), down = Math.max(0, ...list.map((b) => -b.net)), span = up + down || 1;
  const top = list.reduce((m, b, i) => (Math.abs(b.net) > Math.abs(list[m].net) ? i : m), 0);
  const label = (b: Bar) => (weekly ? `Week of ${day(b.from)}` : day(b.from));
  const cur = on != null ? list[on] : undefined;
  return (
    <div className="pchart" onMouseLeave={() => setOn(undefined)}>
      <div className="muted small pchart-tip" aria-live="polite">
        {cur ? <><b>{label(cur)}</b> · {cur.trades ? <>{signed(cur.net)} from {cur.trades} trade{cur.trades > 1 ? "s" : ""}{cur.spent > 0 && ` (${n(cur.earned)}p in, ${n(cur.spent)}p out)`}</> : "no trades"}</> : "Point at a bar for details"}
      </div>
      <div className="pchart-plot">
        {list.map((b, i) => (
          <button key={b.from} type="button" className={`pbar${on === i ? " on" : ""}`} aria-label={`${label(b)}: ${signed(b.net)}, ${b.trades} trades`} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)}>
            <span className="pbar-up" style={{ flexGrow: up / span }}>
              {(i === top || i === list.length - 1) && b.net > 0 && <i>{n(b.net)}</i>}
              {b.net > 0 && <span style={{ height: `${(b.net / up) * 100}%` }} />}
            </span>
            {down > 0 && <span className="pbar-down" style={{ flexGrow: down / span }}>{b.net < 0 && <span style={{ height: `${(-b.net / down) * 100}%` }} />}</span>}
          </button>
        ))}
      </div>
      <div className="pchart-x muted">{list.map((b, i) => <span key={b.from}>{(list.length - 1 - i) % (weekly ? 3 : 4) === 0 ? day(b.from) : ""}</span>)}</div>
    </div>
  );
}

const itemsText = (l: PlatTrade["gave"]) => l.map((i) => `${i.count > 1 ? `${i.count}× ` : ""}${i.name}${i.riven ? " riven" : i.rank != null ? ` (rank ${i.rank})` : ""}`).join(", ");

/** Market > Platinum goal. */
export default function Goal() {
  const now = useNow(60e3);
  const trades = usePlat();
  const { snap } = useInventory();
  const [goal, setGoal] = useStored<number>("platGoal", STEPS[0]);
  const [weekly, setWeekly] = useStored<boolean>("platWeekly", false);
  const [draft, setDraft] = useState<string>();
  const [all, setAll] = useState(false);
  if (!trades || !snap) return <p className="muted">Loading…</p>;

  const bal = balance(snap, trades);
  const sum = (from: number) => trades.filter((t) => t.at >= from).reduce((s, t) => s + net(t), 0);
  const eta = bal ? daysLeft(trades, bal.plat, goal, now) : null;
  const reached = !!bal && bal.plat >= goal, next = STEPS.find((s) => s > Math.max(goal, bal?.plat ?? 0));
  const save = () => { const v = Math.round(Number(draft)); if (draft != null && v > 0) setGoal(v); setDraft(undefined); };
  const recent = [...trades].reverse();

  return (
    <>
      <section className="card wide">
        <header className="card-head">
          <h3>Platinum goal</h3>
          <span className="row small">
            <span className="seg">{STEPS.map((s) => <button key={s} className={goal === s ? "on" : ""} onClick={() => setGoal(s)}>{s >= 1e6 ? `${s / 1e6}M` : `${s / 1000}k`}</button>)}</span>
            <label className="inline">Your own <input className="num" type="number" min={1} value={draft ?? goal} onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); }} /></label>
          </span>
        </header>
        {bal ? (
          <>
            <div className="goal-line"><span className="goal-now">{n(bal.plat)}p</span><span className="muted">of {n(goal)}p · {Math.min(100, Math.floor((bal.plat / goal) * 1000) / 10)}%</span></div>
            <div className="bar goal-bar" role="progressbar" aria-label="Platinum goal" aria-valuenow={Math.min(goal, bal.plat)} aria-valuemin={0} aria-valuemax={goal}><div style={{ width: `${Math.max(0, Math.min(100, (bal.plat / goal) * 100))}%` }} /></div>
            <p className="small">
              {reached ? <b className="pos">Goal reached!</b> : <>{n(goal - bal.plat)}p to go{eta && <>, about <b>{n(eta.days)} days</b> at your recent {n(Math.round(eta.perDay))}p a day</>}.</>}
              {reached && next && <button className="ghost" onClick={() => setGoal(next)}>Next: {n(next)}p</button>}
              <span className="muted"> Read from the game {fmtAgo(bal.at, now)}{bal.since > 0 && `, plus ${bal.since} trade${bal.since > 1 ? "s" : ""} since`}.</span>
            </p>
          </>
        ) : <p className="small"><span className="muted">Add your inventory to see your platinum here.</span> <button className="ghost" onClick={() => setStored("tab", "inventory")}>Add your inventory</button></p>}
      </section>

      <section className="card wide">
        <header className="card-head">
          <h3>Net platinum from trades</h3>
          <span className="seg small"><button className={weekly ? "" : "on"} onClick={() => setWeekly(false)}>Daily</button><button className={weekly ? "on" : ""} onClick={() => setWeekly(true)}>Weekly</button></span>
        </header>
        <div className="stats">
          {([["Today", periodStart(now, false)], ["This week", periodStart(now, true)], ["Last 30 days", periodStart(now, false, 29)]] as const).map(([l, from]) => (
            <div key={l}><div className="muted small">{l}</div><div className="big">{signed(sum(from))}</div></div>
          ))}
        </div>
        {trades.length ? <Chart list={bars(trades, now, weekly, weekly ? 12 : 14)} weekly={weekly} /> : <p className="muted small">Your trades show up here as you make them.</p>}
        <p className="muted small">Counted from the game's log, so it starts with the trades still in there. If you trade while Tenno Deck is closed, open it before you start Warframe again: the game clears its log at launch.</p>
      </section>

      {recent.length > 0 && (
        <section className="card wide flush"><table className="table">
          <thead><tr><th>When</th><th>With</th><th>You gave</th><th>You got</th><th className="r">Platinum</th></tr></thead>
          <tbody>{recent.slice(0, all ? 500 : 10).map((t) => (
            <tr key={`${t.at}${t.partner}`}>
              <td className="small muted" style={{ whiteSpace: "nowrap" }}>{new Date(t.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
              <td>{t.partner}</td><td>{itemsText(t.gave) || "—"}</td><td>{itemsText(t.got) || "—"}</td>
              <td className={`r ${net(t) < 0 ? "neg" : "plat"}`}>{signed(net(t))}</td>
            </tr>))}</tbody>
        </table>
        {recent.length > 10 && <p><button className="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${recent.length}`}</button></p>}
        </section>
      )}
    </>
  );
}
