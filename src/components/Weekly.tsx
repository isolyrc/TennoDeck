import { useMemo, useState } from "react";
import { useInventory } from "../lib/inventory";
import { useStored } from "../lib/store";
import { fmtLeft } from "../lib/util";
import { affordable, dayEnd, dayOf, STANDING, STANDING_DEFAULT, standingCap, teshinSpecial, weekEnd, WEEKLY, weekOf, type Weekly } from "../lib/weekly";

const n = (x: number) => x.toLocaleString();

/** World State: weekly Kuva and other limited buys, and daily standing. You tick things off; they clear at reset. */
export default function WeeklyCard({ now, baro, teshin }: { now: number; baro?: { activation: string; expiry: string } | null; teshin?: { name?: string; cost?: number } }) {
  const { snap } = useInventory();
  const [picked, setPicked] = useStored<string[] | null>("weeklyList", null);
  const [week, setWeek] = useStored<{ week: number; done: Record<string, number> }>("weeklyDone", { week: 0, done: {} });
  const [syn, setSyn] = useStored<string[]>("standingList", STANDING_DEFAULT);
  const [day, setDay] = useStored<{ day: number; done: string[] }>("standingDone", { day: 0, done: [] });
  const [edit, setEdit] = useState(false);

  const have = useMemo(() => new Map(snap?.data?.misc ?? []), [snap]);
  const w = weekOf(now), d = dayOf(now);
  const done = week.week === w ? week.done : {}, dayDone = day.day === d ? day.done : [];
  const setCount = (id: string, v: number) => setWeek((p) => ({ week: w, done: { ...(p.week === w ? p.done : {}), [id]: v } }));

  const std = WEEKLY.filter((x) => x.std).map((x) => x.id);
  const ids = picked ?? std;
  const list = [...teshinSpecial(teshin), ...WEEKLY.filter((x) => ids.includes(x.id))];
  const count = (x: Weekly) => Math.min(x.limit, done[x.id] ?? 0);
  const kuvaGot = list.reduce((s, x) => s + (x.kuva ?? 0) * count(x), 0), kuvaAll = list.reduce((s, x) => s + (x.kuva ?? 0) * x.limit, 0);
  const mr = snap?.data?.player.mr;
  const here = baro && Date.parse(baro.activation) <= now && Date.parse(baro.expiry) > now;
  const baroAt = baro ? Date.parse(here ? baro.expiry : baro.activation) : NaN;

  return (
    <section className="card wide">
      <header className="card-head">
        <h3>Weekly checklist</h3>
        <span className="row small">
          {baroAt > now && <span className="muted">Baro {here ? "leaves" : "arrives"} in <span className="timer">{fmtLeft(baroAt - now)}</span></span>}
          <button className="ghost" onClick={() => setEdit(!edit)}>{edit ? "Done" : "Choose what's here"}</button>
        </span>
      </header>
      {edit ? (
        <div className="two">
          <div>
            <h4>Every week</h4>
            {WEEKLY.map((x) => (
              <label key={x.id} className="chk pick"><input type="checkbox" checked={ids.includes(x.id)} onChange={(e) => setPicked(e.target.checked ? [...ids, x.id] : ids.filter((i) => i !== x.id))} />
                <span>{x.what}{x.limit > 1 && ` ×${x.limit}`} <span className="muted small">{x.where}</span></span></label>
            ))}
          </div>
          <div>
            <h4>Daily standing</h4>
            {STANDING.map((s) => (
              <label key={s} className="chk pick"><input type="checkbox" checked={syn.includes(s)} onChange={(e) => setSyn(e.target.checked ? [...syn, s] : syn.filter((i) => i !== s))} />{s}</label>
            ))}
          </div>
        </div>
      ) : (
        <div className="two">
          <div>
            <h4>This week · resets in {fmtLeft(weekEnd(now) - now)}</h4>
            {!list.length && <p className="muted small">Nothing on the list.</p>}
            {list.map((x) => {
              const c = count(x), left = x.limit - c, can = affordable(x, have);
              return (
                <div key={x.id} className={`todo${left ? "" : " done"}`}>
                  <input type="checkbox" aria-label={`${x.what}, ${x.where}`} checked={!left} onChange={(e) => setCount(x.id, e.target.checked ? x.limit : 0)} />
                  <div className="grow">
                    <div><b>{x.what}</b> <span className="muted small">{x.where}</span></div>
                    {left > 0 && x.cost && (
                      <div className="muted small">{x.cost.map((k) => `${n(k.n)} ${k.name}`).join(" + ")}{x.limit > 1 && " each"}
                        {snap?.data && <span className={can ? "pos" : "neg"}> · you have {x.cost.map((k) => n(have.get(k.u) ?? 0)).join(" + ")}{can > 0 && can < left && `, enough for ${can}`}</span>}
                      </div>
                    )}
                  </div>
                  {x.limit > 1 && (
                    <span className="small stepper">
                      <button className="ghost" aria-label="One less" disabled={!c} onClick={() => setCount(x.id, c - 1)}>−</button>
                      <span>{c}/{x.limit}</span>
                      <button className="ghost" aria-label="One more" disabled={!left} onClick={() => setCount(x.id, c + 1)}>+</button>
                    </span>
                  )}
                </div>
              );
            })}
            {kuvaAll > 0 && <><div className="bar"><div style={{ width: `${(kuvaGot / kuvaAll) * 100}%` }} /></div><div className="muted small">{n(kuvaGot)} of {n(kuvaAll)} Kuva</div></>}
          </div>
          <div>
            <h4>Standing today · resets in {fmtLeft(dayEnd(now) - now)}</h4>
            {!syn.length && <p className="muted small">No syndicates chosen.</p>}
            {STANDING.filter((s) => syn.includes(s)).map((s) => {
              const on = dayDone.includes(s);
              return (
                <label key={s} className={`todo${on ? " done" : ""}`}>
                  <input type="checkbox" checked={on} onChange={() => setDay((p) => { const cur = (p.day === d ? p.done : []).filter((i) => i !== s); return { day: d, done: on ? cur : [...cur, s] }; })} />
                  <b className="grow">{s}</b>
                  {mr != null && <span className="muted small">{n(standingCap(mr))}</span>}
                </label>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
