import NeedInventory from "../components/Empty";
import { Fragment, useEffect, useMemo, useState } from "react";
import Scan from "../components/Scan";
import { salesOf, typical, useSalesScan } from "../lib/advisor";
import { buildEntries, getNames, getPrimeSets, useInventory } from "../lib/inventory";
import { getItems } from "../lib/market";
import { CHANCE, dropSlugs, getRelicTable, relicRows, valueRelic, varziaRelics, type RelicRow, type Refinement } from "../lib/relicValue";
import { useStored } from "../lib/store";
import { fmtLeft, getJSON, MARKET_ASSETS, titleCase, useAsync, useNow } from "../lib/util";

type Sort = "intact" | "radiant" | "share" | "gain" | "total" | "count" | "name";
type Vault = "all" | "vaulted" | "current";
const ERAS = ["All", "Lith", "Meso", "Neo", "Axi", "Requiem"];
const REFS = Object.keys(CHANCE) as Refinement[];
const TIER = { c: "Common", u: "Uncommon", r: "Rare", e: "9.5% each", o: "" };
const fmt = (n: number) => `${n >= 100 ? Math.round(n).toLocaleString() : n.toFixed(1)}p`;

/** Relics > My relics: which ones to open, how, and what Varzia's are worth. */
export default function RelicValues() {
  const { snap, error } = useInventory();
  const now = useNow(60e3);
  const items = useAsync(getItems, []), names = useAsync(getNames, []), sets = useAsync(getPrimeSets, []), table = useAsync(getRelicTable, []);
  const ws = useAsync(() => getJSON<any>("/api/worldstate"), []);
  const [salesCache] = useStored<Record<string, unknown>>("salesCache", {}); // re-render as sales arrive
  const scan = useSalesScan();
  const [q, setQ] = useState("");
  const [era, setEra] = useStored<string>("relicEra", "All");
  const [vault, setVault] = useStored<Vault>("relicVault", "all");
  const [sort, setSort] = useStored<Sort>("relicSort", "intact");
  const [open, setOpen] = useState<string>();
  const [limit, setLimit] = useState(100);
  useEffect(() => setLimit(100), [q, era, vault, sort]);

  const entries = useMemo(() => (snap?.data && items.data && names.data && sets.data ? buildEntries(snap, items.data, names.data, sets.data).filter((e) => e.cat === "Relics") : []),
    [snap, items.data, names.data, sets.data]);
  const rows = useMemo(() => (table.data ? relicRows(entries, table.data) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, table.data, salesCache]);
  const byRef = useMemo(() => new Map((items.data ?? []).filter((i) => i.gameRef).map((i) => [i.gameRef!, i])), [items.data]);
  const aya = useMemo(() => (table.data ? [...varziaRelics(ws.data)].filter(([u]) => table.data![u]).map(([u, cost]) => {
    const item = byRef.get(u), row = valueRelic(u, table.data![u], true);
    return { row, cost, item, sells: item ? typical(salesOf(item.slug, "intact")) : null, have: rows.find((r) => r.u === u)?.count ?? 0 };
  }).sort((a, b) => b.row.intact / b.cost - a.row.intact / a.cost) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ws.data, table.data, byRef, rows, salesCache]);

  if (error || table.error || items.error) return <p className="error">{error || table.error || items.error}</p>;
  if (!snap || !table.data || !items.data || !names.data || !sets.data) return <p className="muted">Loading…</p>;

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const match = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const view = rows
    .filter((r) => (era === "All" || r.era === era) && (vault === "all" || r.vaulted === (vault === "vaulted")))
    .filter((r) => match(r.name) || r.drops.some((d) => match(d.n)))
    .sort((a, b) => {
      switch (sort) {
        case "radiant": return +b.refinable - +a.refinable || b.radiant - a.radiant;
        case "share": return +b.refinable - +a.refinable || b.share - a.share;
        case "gain": return (b.radiant - b.intact) - (a.radiant - a.intact);
        case "total": return b.intact * b.count - a.intact * a.count;
        case "count": return b.count - a.count;
        case "name": return a.name.localeCompare(b.name, undefined, { numeric: true });
        default: return b.intact - a.intact;
      }
    });
  const unpriced = view.filter((r) => r.unknown > 0).length;
  const relics = view.reduce((s, r) => s + r.count, 0);
  const ayaSlugs = [...dropSlugs(aya.map((a) => a.row)), ...aya.map((a) => a.item?.slug).filter((s): s is string => !!s)];
  const val = (r: RelicRow, n: number) => <>{r.unknown > 0 && <span className="muted">≥ </span>}{fmt(n)}</>;

  return (
    <>
      {aya.length > 0 && (
        <section className="card wide">
          <header className="card-head">
            <h3>Varzia's relics <span className="muted small">worth per Aya · leaves in {fmtLeft(Date.parse(ws.data.vaultTrader.expiry) - now)}</span></h3>
            <Scan scan={scan} slugs={ayaSlugs} label="Load sales" />
          </header>
          <div className="packs aya">
            {aya.map(({ row, cost, sells, have }, i) => {
              const ready = row.unknown === 0;
              return (
                <div key={row.u} className={`pack${i === 0 && ready ? " best" : ""}`} title={row.drops.map((d) => `${d.n} ${d.p ? fmt(d.p) : ""}`).join("\n")}>
                  <div className="row"><b>{row.name}</b>{i === 0 && ready && <span className="tag sp">best</span>}</div>
                  <div className="big">{ready ? fmt(row.intact / cost) : "—"}</div>
                  <div className="muted small">{ready ? `opened intact · ${fmt(row.share / cost)} in a radshare` : "sales not loaded"}</div>
                  <div className="muted small">{ready && (sells != null ? `sells unopened for ${fmt(sells / cost)}` : "rarely sold unopened")}{have > 0 && ` · you have ${have}`}</div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!snap.data ? <NeedInventory title="What your relics are worth">See the average platinum in each relic you own, opened alone or in a radshare, which ones to refine, and what they drop.</NeedInventory> : (
        <>
          <div className="filters">
            <input type="search" placeholder="Search a relic or a part…" value={q} onChange={(e) => setQ(e.target.value)} />
            <span className="seg">{ERAS.map((x) => <button key={x} className={era === x ? "on" : ""} onClick={() => setEra(x)}>{x}</button>)}</span>
            <select value={vault} onChange={(e) => setVault(e.target.value as Vault)}>
              <option value="all">Vaulted or not</option><option value="vaulted">Vaulted only</option><option value="current">Still dropping</option>
            </select>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="intact">Best to open intact</option><option value="share">Best radshare</option><option value="radiant">Best radiant solo</option>
              <option value="gain">Gains most from refining</option><option value="total">Total value</option><option value="count">Count</option><option value="name">Name</option>
            </select>
            <span className="muted small">{view.length} kinds, {relics.toLocaleString()} relics</span>
          </div>
          {unpriced > 0 && (
            <div className="card wide row scan-row">
              <span className="muted small">{unpriced} of these relics still need sales for their parts. Pick one era to load less.</span>
              <Scan scan={scan} slugs={dropSlugs(view)} label="Load part sales" />
            </div>
          )}
          <section className="card wide flush"><table className="table inv relics">
            <thead><tr>
              <th>Relic</th><th className="r">Owned</th>
              <th className="r" title="Average platinum from one intact relic">Intact</th>
              <th className="r" title="Average platinum from one radiant relic, opened alone">Radiant</th>
              <th className="r" title="What the 100 traces for radiant add, opened alone">Refining adds</th>
              <th className="r" title="Four players open this relic radiant and everyone takes the best reward">Radshare</th><th>Best drop</th>
            </tr></thead>
            <tbody>
              {view.slice(0, limit).map((r) => {
                const best = [...r.drops].sort((a, b) => b.p - a.p)[0], thumb = byRef.get(r.u)?.i18n.en.thumb;
                return (
                  <Fragment key={r.u}>
                    <tr className="click" onClick={() => setOpen(open === r.u ? undefined : r.u)}>
                      <td><div className="row" style={{ flexWrap: "nowrap" }}>
                        {thumb ? <img className="thumb sm" src={MARKET_ASSETS + thumb} alt="" loading="lazy" /> : <div className="thumb sm" />}
                        <div><b>{r.name}</b><div className="muted small">{r.vaulted ? "vaulted" : "still dropping"}</div></div>
                      </div></td>
                      <td className="r">{r.count}<div className="muted small">{REFS.filter((x) => x !== "intact" && r.have[x]).map((x) => `${r.have[x]} ${x}`).join(", ")}</div></td>
                      <td className="r plat">{val(r, r.intact)}</td>
                      <td className="r">{r.refinable && val(r, r.radiant)}</td>
                      <td className="r muted">{r.unknown || !r.refinable ? "" : `${r.radiant < r.intact ? "−" : "+"}${fmt(Math.abs(r.radiant - r.intact))}`}</td>
                      <td className="r">{r.refinable && <b>{val(r, r.share)}</b>}</td>
                      <td className="small">{best.p > 0 && <>{best.n} <span className="plat">{fmt(best.p)}</span><div className="muted">{TIER[best.t]}</div></>}</td>
                    </tr>
                    {open === r.u && (
                      <tr className="sub"><td colSpan={7}><div className="drops">
                        {r.drops.map((d) => (
                          <div key={d.n}><b>{d.n}</b> <span className="plat">{d.sales === undefined ? "not loaded" : d.p ? fmt(d.p) : ""}</span>
                            <div className="muted small">{r.refinable ? `${CHANCE.intact[d.t]}% intact, ${CHANCE.radiant[d.t]}% radiant` : `${CHANCE.intact[d.t]}%`}{d.sales ? ` · ${d.sales.v48} sold in 48h` : d.s ? "" : " · can't be traded"}</div></div>
                        ))}
                      </div></td></tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table></section>
          {view.length > limit && <button className="ghost" onClick={() => setLimit(limit + 200)}>Show more ({view.length - limit})</button>}
          {!view.length && <p className="muted">No relics match.</p>}
          <p className="muted small">
            Values are averages over many runs, from what the parts typically sold for on warframe.market. Forma and Kuva count as 0p.
            Radshare is four players opening the same relic radiant, each taking the best of the four rewards. Click a relic to see its drops.
          </p>
        </>
      )}
    </>
  );
}
