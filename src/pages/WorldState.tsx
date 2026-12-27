import { Fragment, useEffect, useMemo } from "react";
import { fmtAgo, fmtLeft, getJSON, useAsync, useNow } from "../lib/util";
import { useStored } from "../lib/store";
import CascadeSwitch from "../components/CascadeSwitch";
import WeeklyCard from "../components/Weekly";
import { CASCADE_ALERT, getNodes, named, spCascades } from "../lib/cascade";
import { move, SECTIONS, useLayout, type SectionId } from "../lib/worldLayout";

/* eslint-disable @typescript-eslint/no-explicit-any */
type WS = Record<string, any>;

const ms = (iso?: string) => (iso ? Date.parse(iso) : NaN);

function Timer({ to, now, prefix }: { to?: string | number; now: number; prefix?: string }) {
  const t = typeof to === "number" ? to : ms(to);
  if (!Number.isFinite(t)) return null;
  const left = t - now;
  const cls = left < 5 * 60e3 ? "timer urgent" : left < 30 * 60e3 ? "timer soon" : "timer";
  return <span className={cls}>{prefix}{left > 0 ? fmtLeft(left) : "refreshing…"}</span>;
}

function Card({ title, right, children, wide }: { title: string; right?: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  return (
    <section className={`card${wide ? " wide" : ""}`}>
      <header className="card-head"><h3>{title}</h3>{right}</header>
      {children}
    </section>
  );
}

// Each cycle's states in order with their durations (minutes). Used to roll a cycle forward
// locally when the API hasn't caught up yet, so timers never get stuck at zero.
const CYCLES: { key: string; name: string; states: [string, number][] }[] = [
  { key: "cetusCycle", name: "Cetus (Plains)", states: [["day", 100], ["night", 50]] },
  { key: "vallisCycle", name: "Orb Vallis", states: [["warm", 400 / 60], ["cold", 20]] },
  { key: "cambionCycle", name: "Cambion Drift", states: [["fass", 100], ["vome", 50]] },
  { key: "zarimanCycle", name: "Zariman", states: [["corpus", 150], ["grineer", 150]] },
  { key: "earthCycle", name: "Earth", states: [["day", 240], ["night", 240]] },
  { key: "duviriCycle", name: "Duviri", states: [["joy", 120], ["anger", 120], ["envy", 120], ["sorrow", 120], ["fear", 120]] },
];

const cap = (s: string) => s.replace(/^\w/, (x) => x.toUpperCase());
/** Splits API ids like "DualToxocyst" into "Dual Toxocyst". */
const spaced = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2");

function currentCycle(def: (typeof CYCLES)[number], cy: any, now: number) {
  let state = String(cy.state ?? "").toLowerCase();
  let end = ms(cy.expiry);
  let projected = false;
  let i = def.states.findIndex(([s]) => s === state);
  while (i >= 0 && Number.isFinite(end) && end <= now) {
    i = (i + 1) % def.states.length;
    state = def.states[i][0];
    end += def.states[i][1] * 60e3;
    projected = true;
  }
  return { state: cap(state), end, projected };
}

function rewardText(side: any) {
  const r = side?.reward;
  if (!r) return "";
  const parts = [
    ...(r.countedItems || []).map((i: any) => `${i.count}× ${i.type}`),
    ...(r.items || []).map((i: any) => (typeof i === "string" ? i : i.type || i.name)),
  ];
  if (r.credits) parts.push(`${r.credits.toLocaleString()} cr`);
  return parts.join(", ");
}

const TIERS = ["Lith", "Meso", "Neo", "Axi", "Requiem", "Omnia"];
const ARCHIMEDEA: Record<string, string> = { "C T_ L A B": "Deep Archimedea", "C T_ H E X": "Temporal Archimedea" };

export default function WorldState() {
  const now = useNow(1000);
  const ws = useAsync(() => getJSON<WS>("/api/worldstate"), []);
  const arby = useAsync(() => getJSON<{ start: number; node: string }[]>("/api/arbitration"), []);
  const nodes = useAsync(getNodes, []);
  const [fis, setFis] = useStored("fissureFilter", { normal: true, steel: true, storm: false, tiers: TIERS });
  const [alertOn] = useStored<boolean>(CASCADE_ALERT, false);
  const [arrange, setArrange] = useStored<"on" | "">("worldArrange", "");
  const layout = useLayout();
  const d = ws.data;

  // Refresh every 60s, and shortly after anything visible expires.
  const nextExpiry = useMemo(() => {
    if (!d) return Infinity;
    const all = [
      ...CYCLES.map((c) => ms(d[c.key]?.expiry)),
      ...(d.fissures || []).map((f: any) => ms(f.expiry)),
      ...(d.dailyDeals || []).map((x: any) => ms(x.expiry)), ms(d.archonHunt?.expiry), ms(d.voidTrader?.activation), ms(d.voidTrader?.expiry),
    ].filter((t) => Number.isFinite(t) && t > (ws.at ?? 0));
    return Math.min(...all);
  }, [d, ws.at]);

  const { reload, at } = ws;
  useEffect(() => {
    const t = setInterval(reload, 60e3);
    return () => clearInterval(t);
  }, [reload]);
  useEffect(() => {
    if (Number.isFinite(nextExpiry) && now > nextExpiry + 3000 && at && now - at > 10e3) reload();
  }, [now, nextExpiry, at, reload]);
  useEffect(() => {
    const cur = arby.data?.[1];
    if (cur && now > cur.start + 2000) arby.reload();
  }, [now, arby]);

  if (!d) return <div className="page"><p className={ws.error ? "error" : "muted"}>{ws.error ? `Could not load world state: ${ws.error}` : "Loading world state…"}</p></div>;

  const fissures = (d.fissures || [])
    .filter((f: any) => ms(f.expiry) > now)
    .filter((f: any) => (f.isStorm ? fis.storm : f.isHard ? fis.steel : fis.normal))
    .filter((f: any) => fis.tiers.includes(f.tier))
    .sort((a: any, b: any) => a.tierNum - b.tierNum || ms(a.expiry) - ms(b.expiry));

  const cascades = spCascades(d.fissures, now);
  const baro = d.voidTrader;
  const baroActive = baro && ms(baro.activation) <= now && ms(baro.expiry) > now;
  const nodeName = (k: string) => nodes.data?.[k];
  const arbyNow = arby.data?.find((x, i, a) => x.start <= now && (a[i + 1]?.start ?? Infinity) > now);
  const arbyNext = arby.data?.filter((x) => x.start > now).slice(0, 3) ?? [];

  const archimedea = (deep: boolean) => (d.archimedeas || []).filter((a: any) => (a.type === "C T_ L A B") === deep).map((a: any) => (
    <Card key={a.id} title={ARCHIMEDEA[a.type] ?? "Archimedea"} right={<Timer to={a.expiry} now={now} />}>
            <ol className="list small">
              {(a.missions || []).map((m: any, i: number) => (
                <li key={i} title={m.deviation?.description}>
                  <span><b>{m.missionType}</b> <span className="muted">{m.faction}</span></span>
                  <span className="tag">{m.deviation?.name}</span>
                </li>
              ))}
            </ol>
          </Card>
  ));
  const sections: Record<SectionId, React.ReactNode> = {
    cascade: (
        <section className={`card wide ${cascades.length ? "cascade" : "line"}`}>
          <header className="card-head">
            <h3>Steel Path Void Cascade <span className="muted small">{cascades.length ? "Omnia fissures" : alertOn ? "none right now, you'll get a notification" : "none right now"}</span></h3>
            <span className="row small"><span className="muted">Tell me when one starts</span><CascadeSwitch visible={cascades.map((f) => f.id)} /></span>
          </header>
          {cascades.length > 0 && <ul className="list">
              {cascades.map((f) => {
                const x = named(f, nodes.data);
                return <li key={f.id}><span><b>{x.node}</b> <span className="muted small">{x.enemy}</span></span><Timer to={f.expiry} now={now} prefix="ends in " /></li>;
              })}
            </ul>}
        </section>
    ),
    weekly: (
        <WeeklyCard now={now} baro={d.voidTrader} teshin={d.steelPath?.currentReward} />
    ),
    cycles: (
        <Card title="Open-world cycles" wide>
          <div className="cycles-box"><div className="cycles">
            {CYCLES.map((c) => {
              const cy = d[c.key];
              if (!cy) return null;
              const cur = currentCycle(c, cy, now);
              return (
                <div key={c.key} className="cycle" title={cur.projected ? "Projected locally; the API hasn't updated yet" : undefined}>
                  <div className="muted small">{c.name}</div>
                  <div className="cycle-state">{cur.state}{cur.projected && <span className="muted small"> *</span>}</div>
                  <Timer to={cur.end} now={now} />
                </div>
              );
            })}
          </div></div>
          {d.duviriCycle?.choices && (
            <div className="duviri small">
              {d.duviriCycle.choices.map((ch: any) => (
                <div key={ch.category}><b>{ch.category === "hard" ? "Steel Path Circuit" : "Circuit"}:</b> {ch.choices.map(spaced).join(", ")}</div>
              ))}
            </div>
          )}
        </Card>
    ),
    arbitration: (
        <Card title="Arbitration" right={arbyNow && <Timer to={arbyNow.start + 3600e3} now={now} />}>
          {arby.error && <p className="error small">{arby.error}</p>}
          {arbyNow && nodes.data ? (
            <>
              <div className="big">{nodeName(arbyNow.node)?.n ?? arbyNow.node}</div>
              <div className="muted">{nodeName(arbyNow.node)?.t} · {nodeName(arbyNow.node)?.e}</div>
              <ul className="list small">
                {arbyNext.map((x) => (
                  <li key={x.start}><span>{nodeName(x.node)?.n ?? x.node} <span className="muted">{nodeName(x.node)?.t}</span></span><Timer to={x.start} now={now} prefix="in " /></li>
                ))}
              </ul>
            </>
          ) : <p className="muted">Loading schedule…</p>}
        </Card>
    ),
    darvo: (d.dailyDeals || []).map((dd: any) => (
          <Card key={dd.id} title="Darvo's Deal" right={<Timer to={dd.expiry} now={now} />}>
            <div className="big">{dd.item}</div>
            <div className="muted">{dd.salePrice}p <s>{dd.originalPrice}p</s> (−{dd.discount}%) · {dd.total - dd.sold} of {dd.total} left</div>
          </Card>
        )),
    archon: (
        <Card title={`Archon Hunt${d.archonHunt?.boss ? ` · ${d.archonHunt.boss}` : ""}`} right={<Timer to={d.archonHunt?.expiry} now={now} />}>
          <ol className="list">
            {(d.archonHunt?.missions || []).map((m: any, i: number) => (
              <li key={i}><span><b>{m.type}</b> <span className="muted">{m.node}</span></span></li>
            ))}
          </ol>
        </Card>
    ),
    baro: (
        <Card title={baroActive ? "Baro Ki'Teer is here" : "Baro Ki'Teer"} right={<Timer to={baroActive ? baro?.expiry : baro?.activation} now={now} prefix={baroActive ? "leaves in " : "arrives in "} />}>
          <div className="muted">{baro?.location}</div>
          {baroActive && (
            <ul className="list small scroll">
              {(baro.inventory || []).map((it: any) => (
                <li key={it.uniqueName || it.item}><span>{it.item}</span><span className="muted">{it.ducats} dc · {Number(it.credits).toLocaleString()} cr</span></li>
              ))}
            </ul>
          )}
        </Card>
    ),
    teshin: (
        <Card title="Steel Path · Teshin" right={<Timer to={d.steelPath?.expiry} now={now} />}>
          <div className="big">{d.steelPath?.currentReward?.name}</div>
          <div className="muted">{d.steelPath?.currentReward?.cost} Steel Essence</div>
        </Card>
    ),
    varzia: d.vaultTrader && (
          <Card title="Prime Resurgence · Varzia" right={<Timer to={d.vaultTrader.expiry} now={now} />}>
            <div className="muted small">{(d.vaultTrader.inventory || []).filter((i: any) => i.ducats != null || i.credits != null).length} items in rotation · {d.vaultTrader.location}</div>
          </Card>
        ),
    deep: archimedea(true),
    temporal: archimedea(false),
    fissures: (
        <Card title="Void Fissures" wide right={<span className="muted small">{fissures.length} shown</span>}>
          <div className="filters">
            {(["normal", "steel", "storm"] as const).map((k) => (
              <label key={k} className="chk">
                <input type="checkbox" checked={fis[k]} onChange={(e) => setFis({ ...fis, [k]: e.target.checked })} />
                {k === "normal" ? "Normal" : k === "steel" ? "Steel Path" : "Void Storm"}
              </label>
            ))}
            <span className="sep" />
            {TIERS.map((t) => (
              <label key={t} className="chk">
                <input type="checkbox" checked={fis.tiers.includes(t)}
                  onChange={(e) => setFis({ ...fis, tiers: e.target.checked ? [...fis.tiers, t] : fis.tiers.filter((x) => x !== t) })} />
                {t}
              </label>
            ))}
          </div>
          <table className="table">
            <thead><tr><th>Tier</th><th>Mission</th><th>Node</th><th>Enemy</th><th>Type</th><th className="r">Ends in</th></tr></thead>
            <tbody>
              {fissures.map((f: any) => {
                const x = named(f, nodes.data);
                return <tr key={f.id}>
                  <td><span className={`tier t-${f.tier.toLowerCase()}`}>{f.tier}</span></td>
                  <td>{x.mission}</td>
                  <td>{x.node}</td>
                  <td className="muted">{x.enemy}</td>
                  <td>{f.isStorm ? <span className="tag">Storm</span> : f.isHard ? <span className="tag sp">Steel Path</span> : ""}</td>
                  <td className="r"><Timer to={f.expiry} now={now} /></td>
                </tr>;
              })}
            </tbody>
          </table>
        </Card>
    ),
    bounties: (
        <Bounties d={d} now={now} />
    ),
    invasions: (
        <Card title="Invasions" wide>
          <table className="table">
            <tbody>
              {(d.invasions || []).filter((i: any) => !i.completed).map((i: any) => (
                <tr key={i.id}>
                  <td><b>{i.node}</b><div className="muted small">{i.desc}</div></td>
                  <td className="small">{!i.vsInfestation && <>{i.attacker.faction}: {rewardText(i.attacker) || "—"}<br /></>}{i.defender.faction}: {rewardText(i.defender) || "—"}</td>
                  <td style={{ width: 160 }}>
                    <div className="bar"><div style={{ width: `${Math.max(0, Math.min(100, i.completion))}%` }} /></div>
                    <div className="muted small">{i.completion.toFixed(1)}%</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
    ),
  };

  return (
    <div className="page">
      <div className="page-head">
        <h2>World State</h2>
        <span className="muted small">
          {ws.loading ? "Updating…" : `Updated ${fmtAgo(ws.at!, now)}`} · auto-refreshes
          <button className="ghost" onClick={reload}>Refresh</button>
          <button className="ghost" onClick={() => setArrange(arrange ? "" : "on")}>Arrange</button>
        </span>
      </div>
      {ws.error && <p className="error">Last refresh failed: {ws.error}. Showing older data.</p>}

      {arrange === "on" && <Arrange layout={layout} onDone={() => setArrange("")} />}
      <div className="grid">
        {layout.order.filter((id) => !layout.hidden.includes(id)).map((id) => <Fragment key={id}>{sections[id]}</Fragment>)}
      </div>
    </div>
  );
}

/** Tick what you want to see and move it up or down. */
function Arrange({ layout, onDone }: { layout: ReturnType<typeof useLayout>; onDone: () => void }) {
  const { order, hidden, custom, set } = layout;
  const name = new Map<string, string>(SECTIONS);
  return (
    <section className="card arrange">
      <header className="card-head"><h3>Arrange World State</h3>
        <span className="row small">{custom && <button className="ghost" onClick={() => set(null)}>Back to normal</button>}<button className="primary" onClick={onDone}>Done</button></span></header>
      {order.map((id, i) => (
        <div key={id} className="setting">
          <label className="chk"><input type="checkbox" checked={!hidden.includes(id)} onChange={(e) => set({ order, hidden: e.target.checked ? hidden.filter((h) => h !== id) : [...hidden, id] })} />{name.get(id)}</label>
          <span style={{ whiteSpace: "nowrap" }}>
            <button className="ghost" disabled={i === 0} aria-label={`Move ${name.get(id)} up`} onClick={() => set({ order: move(order, id, -1), hidden })}>↑</button>
            <button className="ghost" disabled={i === order.length - 1} aria-label={`Move ${name.get(id)} down`} onClick={() => set({ order: move(order, id, 1), hidden })}>↓</button>
          </span>
        </div>
      ))}
    </section>
  );
}

// ---------- bounties ----------
// Holdfasts, Cavia and The Hex come from browse.wf's bounty feed (game paths, named by /data/bounties.json);
// the open-world syndicates come from warframestat.us like the rest of the page.
type BountyNames = { nodes: Record<string, [string, string]>; tasks: Record<string, [string, string]> };
type BountyCycle = { expiry: number; zarimanFaction?: string; bounties: Record<string, { node: string; challenge: string; ally?: string }[]> };

let bountyNamesP: Promise<BountyNames> | null = null;
const getBountyNames = () => (bountyNamesP ??= getJSON<BountyNames>("/data/bounties.json"));

const SYNDICATES = [
  { key: "hex", name: "The Hex", tag: "HexSyndicate" },
  { key: "cavia", name: "Cavia", tag: "EntratiLabSyndicate" },
  { key: "holdfasts", name: "The Holdfasts", tag: "ZarimanSyndicate" },
  { key: "ostrons", name: "Ostrons", ws: "Ostrons" },
  { key: "solaris", name: "Solaris United", ws: "Solaris United" },
  { key: "entrati", name: "Entrati", ws: "Entrati" },
] as const;
type SynKey = (typeof SYNDICATES)[number]["key"];

const lastWord = (p: string) => p.split("/").pop()!;
const allyName = (p: string) => lastWord(p).replace(/AllyAgent$/, "");
const tierLabel = (i: number, n: number) => (i === n - 1 && n > 5 ? "Extra" : `Tier ${i + 1}`);

function Bounties({ d, now }: { d: WS; now: number }) {
  const [on, setOn] = useStored<Record<SynKey, boolean>>("bountyFilter", { hex: true, cavia: true, holdfasts: true, ostrons: false, solaris: false, entrati: false });
  const cycle = useAsync(() => getJSON<BountyCycle>("/api/bounties"), []);
  const names = useAsync(getBountyNames, []);
  const { reload, at } = cycle;
  // New bounties roll over every 2.5 h; check again a minute after they expire (at most once a minute).
  useEffect(() => {
    const exp = cycle.data?.expiry;
    if (exp && now > exp + 60e3 && at && now - at > 60e3) reload();
  }, [now, cycle.data, at, reload]);

  const shown = SYNDICATES.filter((s) => on[s.key]);
  return (
    <Card title="Bounties" wide right={cycle.data && <Timer to={cycle.data.expiry} now={now} prefix="new in " />}>
      <div className="filters">
        {SYNDICATES.map((s, i) => (
          <span key={s.key} style={{ display: "contents" }}>
            {i === 3 && <span className="sep" />}
            <label className="chk">
              <input type="checkbox" checked={!!on[s.key]} onChange={(e) => setOn({ ...on, [s.key]: e.target.checked })} />
              {s.name}
            </label>
          </span>
        ))}
      </div>
      {cycle.error && <p className="error small">Could not load Hex / Cavia / Holdfasts bounties: {cycle.error}</p>}
      {!shown.length && <p className="muted">Tick a syndicate to see its bounties.</p>}
      {shown.map((s) => {
        if ("tag" in s) {
          const list = cycle.data?.bounties?.[s.tag] ?? [];
          const extra = s.key === "holdfasts" && cycle.data?.zarimanFaction ? ` · Zariman: ${cycle.data.zarimanFaction === "FC_GRINEER" ? "Grineer" : "Corpus"}` : "";
          return (
            <div key={s.key} className="bounty-group">
              <h4>{s.name}<span className="muted small">{extra}</span></h4>
              {!cycle.data ? <p className="muted small">Loading…</p> : !list.length ? <p className="muted small">No bounties listed right now.</p> : (
                <table className="table">
                  <tbody>
                    {list.map((b, i) => {
                      const [node, mission] = names.data?.nodes[b.node] ?? [b.node, ""];
                      const [task, taskName] = names.data?.tasks[b.challenge] ?? [spaced(lastWord(b.challenge)), ""];
                      return (
                        <tr key={i}>
                          <td style={{ width: 70 }}><span className="tag">{tierLabel(i, list.length)}</span></td>
                          <td><b>{node}</b>{mission && !node.includes(mission) && <span className="muted"> · {mission}</span>}</td>
                          <td title={taskName}>{task}</td>
                          <td className="r muted">{b.ally ? allyName(b.ally) : ""}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          );
        }
        const syn = (d.syndicateMissions || []).find((x: any) => x.syndicate === s.ws);
        const jobs = syn?.jobs ?? [];
        return (
          <div key={s.key} className="bounty-group">
            <h4>{s.name}{syn && <span className="muted small"> · <Timer to={syn.expiry} now={now} prefix="new in " /></span>}</h4>
            {!jobs.length ? <p className="muted small">No bounties listed right now.</p> : (
              <table className="table">
                <tbody>
                  {jobs.map((j: any) => (
                    <tr key={j.id}>
                      <td style={{ width: 70 }}><span className="tag">Lv {j.enemyLevels?.join("–")}</span></td>
                      <td><b>{j.type}</b>{j.minMR ? <span className="muted small"> · MR {j.minMR}</span> : null}</td>
                      <td className="r muted">{(j.standingStages || []).reduce((n: number, x: number) => n + x, 0).toLocaleString()} standing</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        );
      })}
    </Card>
  );
}
