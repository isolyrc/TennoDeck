import { useEffect, useMemo, useState } from "react";
import NeedInventory from "../components/Empty";
import Scan from "../components/Scan";
import { useSalesScan } from "../lib/advisor";
import { getNodes, named, spCascades, type Fissure, type NodeMap } from "../lib/cascade";
import { buildEntries, getMasterables, getNames, getPrimeSets, masteredSet, useInventory } from "../lib/inventory";
import { local, useWfm } from "../lib/local";
import { getItems, type MarketItem } from "../lib/market";
import { openFissures, pace, partsToSell, relicRuns, roughSales, setRuns, setsToSell, type FissureKinds, type Run } from "../lib/now";
import { openPrices } from "../lib/orders";
import { balance, useFloor, usePlat } from "../lib/plat";
import { dropSlugs, getRelicTable, relicRows, type Refinement } from "../lib/relicValue";
import { nearSets, nearSlugs, setRows } from "../lib/sets";
import { setStored, useStored } from "../lib/store";
import { fmtAgo, fmtLeft, getJSON, MARKET_ASSETS, useAsync, useNow } from "../lib/util";
import { affordable, teshinSpecial, weekEnd, WEEKLY, weekOf } from "../lib/weekly";

const TRACES = "/Lotus/Types/Items/MiscItems/VoidTearDrop";
const plat = (n: number) => `${n >= 20 ? Math.round(n).toLocaleString() : n.toFixed(1)}p`;
const pct = (n: number) => `${n >= 99.5 ? 99 : n < 1 ? n.toFixed(1) : Math.round(n)}%`;
const nm = (i: MarketItem) => i.i18n.en.name;
const PACE_TEXT = { quick: "quick", normal: "", endless: "endless" };

interface World {
  fissures?: Fissure[];
  voidTrader?: { activation: string; expiry: string; location?: string } | null;
  steelPath?: { currentReward?: { name?: string; cost?: number } };
}

function Left({ to, prefix }: { to: number; prefix?: string }) {
  const left = to - useNow(1000);
  return <span className={`timer${left < 10 * 60e3 ? " urgent" : left < 30 * 60e3 ? " soon" : ""}`}>{prefix}{fmtLeft(left)}</span>;
}

/** "Capture · Hepit, Void · 24m left", with the relic tier it's for. */
function Where({ f, nodes }: { f: Fissure; nodes?: NodeMap }) {
  const x = named(f, nodes), p = PACE_TEXT[pace(f.missionType)];
  return (
    <div className="where">
      <span className={`tier t-${f.tier.toLowerCase()}`}>{f.tier}</span> <b>{x.mission}</b> <span className="muted">{x.node}</span>
      {f.isStorm ? <span className="tag">Void Storm</span> : f.isHard && <span className="tag sp">Steel Path</span>}
      {p && <span className="tag">{p}</span>}
      <span className="small"> <Left to={Date.parse(f.expiry)} /></span>
    </div>
  );
}

const have = (r: Run) => (Object.entries(r.row.have) as [Refinement, number][]).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(", ");
const Value = ({ r }: { r: Run }) => <span className="plat">{r.row.unknown > 0 && <span className="muted">≥ </span>}{plat(r.value)}</span>;

/** The first page: what's worth doing right now, from your relics, sets, open fissures and platinum goal. */
export default function Now() {
  const { snap, error } = useInventory();
  const tick = useNow(15e3);
  const ws = useAsync(() => getJSON<World>("/api/worldstate"), []);
  const nodes = useAsync(getNodes, []), items = useAsync(getItems, []), names = useAsync(getNames, []), sets = useAsync(getPrimeSets, []);
  const table = useAsync(getRelicTable, []), masterables = useAsync(getMasterables, []);
  const [salesCache] = useStored<Record<string, unknown>>("salesCache", {}); // re-render as sales arrive
  const scan = useSalesScan();
  const [kinds, setKinds] = useStored<FissureKinds>("nowFissures", { normal: true, steel: true, storm: false });
  const [goal] = useStored<number>("platGoal", 20_000);
  const [picked] = useStored<string[] | null>("weeklyList", null);
  const [week] = useStored<{ week: number; done: Record<string, number> }>("weeklyDone", { week: 0, done: {} });
  const [wfm] = useWfm();
  const signedIn = !!wfm?.loggedIn;
  const orders = useAsync(() => (signedIn ? local<{ type: string; itemId: string }[]>("GET", "/local/wfm/orders") : Promise.resolve([])), [signedIn]);
  const trades = usePlat();
  const floor = useFloor();
  const [more, setMore] = useState(false);

  const { reload } = ws;
  useEffect(() => { const t = setInterval(reload, 60e3); return () => clearInterval(t); }, [reload]);

  const entries = useMemo(() => (snap?.data && items.data && names.data && sets.data ? buildEntries(snap, items.data, names.data, sets.data) : []), [snap, items.data, names.data, sets.data]);
  const rows = useMemo(() => (table.data ? relicRows(entries, table.data, roughSales) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, table.data, salesCache]);
  const allSets = useMemo(() => (items.data && sets.data ? setRows(entries, items.data, sets.data) : []), [entries, items.data, sets.data]);
  const near = useMemo(() => nearSets(allSets, 1, roughSales),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allSets, salesCache]);
  const mastered = useMemo(() => masteredSet(snap, masterables.data), [snap, masterables.data]);
  const open = useMemo(() => openFissures(ws.data?.fissures, tick, kinds), [ws.data, tick, kinds]);
  const inv = useMemo(() => new Map(snap?.data?.misc ?? []), [snap]);
  const traces = inv.get(TRACES) ?? 0;
  const runs = useMemo(() => relicRuns(rows, open, near, traces), [rows, open, near, traces]);
  const finish = useMemo(() => setRuns(runs), [runs]);
  const selling = useMemo(() => [...setsToSell(allSets, mastered), ...partsToSell(entries, allSets, near, mastered)].sort((a, b) => b.price - a.price),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, allSets, near, mastered, salesCache]);
  const thumbs = useMemo(() => new Map((items.data ?? []).filter((i) => i.gameRef).map((i) => [i.gameRef!, i.i18n.en.thumb])), [items.data]);

  const failed = error || table.error || items.error || names.error || sets.error;
  if (failed) return <div className="page"><p className="error">{failed}</p></div>;
  if (!snap || !items.data || !names.data || !sets.data || !table.data || !masterables.data) return <div className="page"><p className="muted">Loading…</p></div>;

  // ---------- time-limited things ----------
  const w = weekOf(tick), done = week.week === w ? week.done : {};
  const ids = picked ?? WEEKLY.filter((x) => x.std).map((x) => x.id);
  const weekly = [...teshinSpecial(ws.data?.steelPath?.currentReward), ...WEEKLY.filter((x) => ids.includes(x.id))]
    .map((x) => ({ x, left: x.limit - Math.min(x.limit, done[x.id] ?? 0), can: affordable(x, inv) }))
    .filter((x) => x.left > 0 && (!snap.data ? !x.x.cost : x.can > 0));
  const cascades = spCascades(ws.data?.fissures, tick);
  const baro = ws.data?.voidTrader, baroHere = !!baro && Date.parse(baro.activation) <= tick && Date.parse(baro.expiry) > tick;
  const soon = (cascades.length > 0 || baroHere || weekly.length > 0) && (
    <section className="card">
      <header className="card-head"><h3>Before time runs out</h3><button className="ghost" onClick={() => setStored("tab", "world")}>World State</button></header>
      <ul className="list">
        {cascades.map((f) => <li key={f.id}><span><b>Steel Path Void Cascade</b> <span className="muted small">{named(f, nodes.data).node}</span></span><Left to={Date.parse(f.expiry)} /></li>)}
        {baroHere && <li><span><b>Baro Ki'Teer is here</b> <span className="muted small">{baro!.location}</span></span><Left to={Date.parse(baro!.expiry)} /></li>}
        {weekly.slice(0, 5).map(({ x, left, can }) => (
          <li key={x.id}><span><b>{x.what}</b> <span className="muted small">{x.where}{x.limit > 1 && ` · ${Math.min(left, can)} more ${can < left ? "with what you have" : "this week"}`}</span></span><Left to={weekEnd(tick)} /></li>
        ))}
      </ul>
      {weekly.length > 5 && <p className="muted small">And {weekly.length - 5} more on your weekly checklist.</p>}
    </section>
  );

  const head = (
    <div className="page-head">
      <h2>What should I do now?</h2>
      {snap.data && <span className="muted small">{snap.importedAt && `Inventory from ${fmtAgo(Date.parse(snap.importedAt), tick)}`}</span>}
    </div>
  );
  if (!snap.data) return (
    <div className="page">{head}
      <NeedInventory title="Your best next step">See which relic to open in the fissures that are up right now, which sets one more part would finish, and what you could sell towards your platinum goal.</NeedInventory>
      {soon && <div className="grid">{soon}</div>}
    </div>
  );

  // ---------- prices still to load: the sets first, they're few ----------
  const slugs = [...new Set([...nearSlugs(near), ...allSets.filter((s) => s.complete > 0 && s.set).map((s) => s.set!.slug), ...entries.filter((e) => e.cat === "Prime parts" && e.wfm).map((e) => e.wfm!.slug), ...dropSlugs(runs.map((r) => r.row))])]
    .filter((s) => roughSales(s, 0) === undefined);
  // Only a relic with all its prices can be the pick; until the rest are loaded it's the best so far.
  const top = runs.find((r) => !r.row.unknown && r.value > 0), partly = runs.some((r) => r.row.unknown > 0);
  const rest = runs.filter((r) => r !== top && r.value > 0);
  const bal = trades ? balance(snap, trades) : null, toGo = bal ? goal - bal.plat : null;
  const listed = new Set((orders.data ?? []).filter((o) => o.type === "sell").map((o) => o.itemId));
  const sell = selling.filter((s) => !floor.low(s.price) && s.sold > 0).slice(0, 6), sellAll = sell.reduce((n, s) => n + s.price, 0);
  const thumb = (u: string) => (thumbs.get(u) ? <img className="thumb sm" src={MARKET_ASSETS + thumbs.get(u)} alt="" loading="lazy" /> : <div className="thumb sm" />);
  const bestDrop = (r: Run) => [...r.row.drops].sort((a, b) => b.p - a.p)[0];

  return (
    <div className="page">
      {head}
      {(slugs.length > 0 || scan.error) && (
        <div className="card wide row scan-row">
          <span className="muted small">{top ? "Some prices are missing or over a week old." : "Load what your relic parts and sets sell for, about once a week."}</span>
          <Scan scan={scan} slugs={slugs} label="Load prices" />
        </div>
      )}

      {top && (
        <section className="card wide top-pick">
          <div className="muted small">{partly ? "Best so far, until all prices are loaded" : "Best right now"}</div>
          <div className="big">Open {top.row.name} <Value r={top} /> <span className="muted small">on average each</span></div>
          <Where f={top.fissures[0]} nodes={nodes.data} />
          <ul>
            <li>You have {have(top)}{top.refine != null && <>. Making one radiant first adds about <b>{plat(top.refine)}</b> for 100 of your {traces.toLocaleString()} traces</>}.</li>
            {bestDrop(top).p > 0 && <li>Its best drop is {bestDrop(top).n}, <span className="plat">{plat(bestDrop(top).p)}</span>.</li>}
            {top.finishes.map((f) => <li key={f.drop.s}>It can drop <b>{f.drop.n}</b> ({pct(f.chance)}), the last part you need for a {f.near.row.name} set{f.near.setPrice != null && <>, which sells for <span className="plat">{plat(f.near.setPrice)}</span></>}.</li>)}
          </ul>
        </section>
      )}

      <section className="card wide">
        <header className="card-head">
          <h3>Relics to open now</h3>
          <span className="row small">
            {([["normal", "Normal"], ["steel", "Steel Path"], ["storm", "Void Storm"]] as const).map(([k, l]) => (
              <label key={k} className="chk"><input type="checkbox" checked={kinds[k]} onChange={(e) => setKinds({ ...kinds, [k]: e.target.checked })} />{l}</label>
            ))}
          </span>
        </header>
        {!ws.data ? <p className={ws.error ? "error small" : "muted small"}>{ws.error ? `Could not load the fissures: ${ws.error}` : "Loading fissures…"}</p>
          : !open.length ? <p className="muted small">No fissures of this kind are open right now.</p>
          : !rest.length ? <p className="muted small">{runs.length ? "Nothing else to show until prices are loaded." : "None of your relics fit the fissures that are open."}</p> : (
            <table className="table inv now-relics">
              <thead><tr><th>Relic</th><th className="r" title="Average platinum from one, opened alone, as you have it">Average</th><th>Best drop</th><th>Where</th></tr></thead>
              <tbody>{rest.slice(0, more ? 25 : 6).map((r) => {
                const b = bestDrop(r);
                return (
                  <tr key={r.row.u}>
                    <td><div className="row" style={{ flexWrap: "nowrap" }}>{thumb(r.row.u)}<div><b style={{ whiteSpace: "nowrap" }}>{r.row.name}</b><div className="muted small">{have(r)}</div></div></div></td>
                    <td className="r"><Value r={r} />{r.refine != null && <div className="muted small" title="What making it radiant adds, for 100 traces">+{plat(r.refine)} radiant</div>}</td>
                    <td className="small">{b.p > 0 && <>{b.n} <span className="plat">{plat(b.p)}</span></>}{r.finishes.length > 0 && <div className="pos">can finish {r.finishes.map((f) => f.near.row.name).join(", ")}</div>}</td>
                    <td className="small"><Where f={r.fissures[0]} nodes={nodes.data} />{r.fissures.length > 1 && <span className="muted">or {r.fissures.length - 1} other fissure{r.fissures.length > 2 ? "s" : ""}</span>}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          )}
        <p className="row small">
          {rest.length > 6 && <button className="ghost" onClick={() => setMore(!more)}>{more ? "Show fewer" : "Show more"}</button>}
          <button className="ghost" onClick={() => { setStored("relicTab", "mine"); setStored("tab", "relics"); }}>All my relics</button>
        </p>
      </section>

      <div className="grid now-grid">
        {finish.length > 0 && (
          <section className="card">
            <header className="card-head"><h3>Finish a set</h3><button className="ghost" onClick={() => { setStored("setView", "near"); setStored("invTab", "Full sets"); setStored("tab", "inventory"); }}>Almost complete sets</button></header>
            <ul className="list">
              {finish.slice(0, 6).map(({ run, f }) => (
                <li key={f.near.row.u}>
                  <span><b>{f.near.row.name}</b>{f.near.row.mastery && !mastered.has(f.near.row.u) && <span className="tag sp">not mastered</span>}
                    <div className="muted small">Needs {f.drop.n.replace(f.near.row.name, "").trim()}. Open {run.row.name}, you have {run.row.count}{f.near.cost != null && `, or buy it for about ${plat(f.near.cost)}`}.</div></span>
                  <span className="r small" style={{ whiteSpace: "nowrap" }} title={`${pct(f.chance)} from one relic`}><b>{pct(f.all)}</b><div className="muted">{run.row.count > 1 ? "opening all" : "chance"}</div></span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(sell.length > 0 || (toGo != null && toGo > 0)) && (
          <section className="card">
            <header className="card-head"><h3>Sell for your goal</h3><button className="ghost" onClick={() => { setStored("marketTab", "goal"); setStored("tab", "trade"); }}>Platinum goal</button></header>
            {toGo != null && <p className="small">{toGo > 0 ? <><b>{toGo.toLocaleString()}p</b> to go to {goal.toLocaleString()}p.{sell.length > 0 && <> One of each below brings about <b>{plat(sellAll)}</b>.</>}</> : <b className="pos">You reached your {goal.toLocaleString()}p goal!</b>}</p>}
            {sell.length ? <ul className="list">
              {sell.map((s) => (
                <li key={s.item.id}>
                  <span><button className="link" onClick={() => openPrices({ slug: s.item.slug, rank: 0, subtype: null })}>{nm(s.item)}</button>{listed.has(s.item.id) && <span className="tag sp">listed</span>}
                    <div className="muted small">{s.n > 1 ? `${s.n} to spare` : "1 to spare"} · {s.sold} sold in 48h</div></span>
                  <span className="plat">{plat(s.price)}</span>
                </li>
              ))}
            </ul> : <p className="muted small">No sets or prime parts to spare{slugs.length > 0 && " with a price yet"}.</p>}
          </section>
        )}
        {soon}
      </div>
      <p className="muted small">
        Averages are for opening relics alone, from what the parts typically sold for. "Quick" missions end by themselves in a few minutes; in "endless" ones you can open several relics in a row.
        Omnia fissures take any Lith, Meso, Neo or Axi relic. For anything you haven't mastered, one copy of each part is kept for you.
      </p>
    </div>
  );
}
