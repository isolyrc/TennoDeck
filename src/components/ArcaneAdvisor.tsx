import { useMemo, useState } from "react";
import Scan from "./Scan";
import { arcaneRows, copiesIn, FAST_SALES, getAdvisorData, packValue, useSalesScan, type ArcaneAdvice, type ArcaneRow } from "../lib/advisor";
import type { Entry } from "../lib/inventory";
import type { MarketItem } from "../lib/market";
import { openPrices } from "../lib/orders";
import { useFloor } from "../lib/plat";
import FloorToggle from "./FloorToggle";
import { useStored } from "../lib/store";
import { MARKET_ASSETS, useAsync } from "../lib/util";

type Show = "all" | ArcaneAdvice;
type Sort = "value" | "bonus" | "progress" | "count" | "name";
const SHOW: Show[] = ["all", "Sell R5", "Sell R0", "Dissolve"];
const fmt = (n: number) => (n >= 100 ? Math.round(n).toLocaleString() : (Math.round(n * 10) / 10).toString());

/** Inventory > Arcanes: which Loid pack is worth it, and whether to sell or dissolve each arcane. */
export default function ArcaneAdvisor({ entries, items, listed }: { entries: Entry[]; items: MarketItem[]; listed: (e: Entry) => React.ReactNode }) {
  const data = useAsync(getAdvisorData, []);
  const [salesCache] = useStored<Record<string, unknown>>("salesCache", {}); // re-render as sales arrive
  const scan = useSalesScan();
  const floor = useFloor();
  const [q, setQ] = useState("");
  const [show, setShow] = useStored<Show>("arcaneShow", "all");
  const [sort, setSort] = useStored<Sort>("arcaneSort", "value");
  const byRef = useMemo(() => new Map(items.filter((i) => i.gameRef).map((i) => [i.gameRef!, i])), [items]);
  const mine = useMemo(() => entries.filter((e) => e.cat === "Arcanes"), [entries]);

  const slugs = useMemo(() => {
    if (!data.data) return [];
    const refs = new Set([...data.data.packs.flatMap((p) => Object.keys(p.drops)), ...mine.map((e) => e.u)]);
    return [...refs].map((u) => byRef.get(u)?.slug).filter((s): s is string => !!s);
  }, [data.data, mine, byRef]);
  const packs = useMemo(() => (data.data?.packs ?? []).map((p) => packValue(p, byRef)).sort((a, b) => b.fast - a.fast),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.data, byRef, salesCache]);
  const ready = packs.length > 0 && packs.every((p) => p.unknown === 0);
  // Dissolving is judged by what you can really sell, so slow arcanes don't make it look better than it is.
  const perVosfor = ready ? packs[0].fast / packs[0].pack.cost : null;
  const rows = useMemo(() => (data.data ? arcaneRows(mine, data.data, perVosfor) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mine, data.data, perVosfor, salesCache]);

  if (data.error) return <p className="error">{data.error}</p>;
  if (!data.data) return <p className="muted">Loading…</p>;

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const best = (r: ArcaneRow) => Math.max(r.p0 ?? 0, r.dissolve ?? 0) * r.unranked;
  const found = rows.filter((r) => words.every((w) => r.name.toLowerCase().includes(w)));
  // What one trade could bring: unranked, or rank 5 when you have the copies for it. Ones to dissolve aren't for trading.
  const each = (r: ArcaneRow) => (r.p5 != null && r.copies >= copiesIn(r.wfm?.maxRank ?? 5) ? Math.max(r.p0 ?? 0, r.p5) : r.p0);
  const chosen = found.filter((r) => show === "all" || r.advice === show);
  const view = chosen.filter((r) => show === "Dissolve" || !floor.low(each(r))).sort((a, b) => {
    switch (sort) {
      case "bonus": return (b.bonus ?? -1e9) - (a.bonus ?? -1e9);
      case "progress": return b.copies - a.copies;
      case "count": return b.unranked - a.unranked;
      case "name": return a.name.localeCompare(b.name);
      default: return best(b) - best(a) || a.name.localeCompare(b.name);
    }
  });
  const toDissolve = rows.filter((r) => r.advice === "Dissolve");
  const gain = toDissolve.reduce((s, r) => s + r.unranked * r.vosfor, 0);

  return (
    <>
      <section className="card wide">
        <header className="card-head">
          <h3>Loid's arcane packs <span className="muted small">200 Vosfor each</span></h3>
          <Scan scan={scan} slugs={slugs} label="Load arcane sales" />
        </header>
        {!ready ? (
          <p className="muted small">Load the sales once to rank the packs and see whether each arcane is worth selling or dissolving. They're kept for a day.</p>
        ) : (
          <>
            <div className="packs">
              {packs.map((p, i) => (
                <div key={p.pack.n} className={`pack${i === 0 ? " best" : ""}`} title={`Worth most per pack: ${p.top.map((t) => `${t.name} ${fmt(t.plat)}p`).join(", ")}`}>
                  <div className="row"><b>{p.pack.n}</b>{i === 0 && <span className="tag sp">best</span>}</div>
                  <div className="big">{fmt(p.fast)}p</div>
                  <div className="muted small">{fmt(p.raw)}p if everything sells</div>
                </div>
              ))}
            </div>
            <p className="muted small">
              Average platinum from the 3 arcanes in a pack, using what they sold for unranked. The big number counts arcanes that sell fewer than {FAST_SALES} in two days for less.
              {gain > 0 && <> Dissolving the {toDissolve.length} arcanes marked Dissolve gives {gain.toLocaleString()} Vosfor, about {fmt(gain * perVosfor!)}p in {packs[0].pack.n} packs.</>}
            </p>
          </>
        )}
      </section>

      <div className="filters">
        <input type="search" placeholder="Search arcanes…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="seg">
          {SHOW.map((s) => <button key={s} className={show === s ? "on" : ""} onClick={() => setShow(s)}>{s === "all" ? "All" : s}<i>{s === "all" ? found.length : found.filter((r) => r.advice === s).length}</i></button>)}
        </span>
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="value">Sort: total value</option><option value="bonus">Sort: R5 bonus</option>
          <option value="progress">Sort: closest to R5</option><option value="count">Sort: count</option><option value="name">Sort: name</option>
        </select>
        <FloorToggle hidden={chosen.length - view.length} />
      </div>
      <section className="card wide flush"><table className="table inv">
        <thead><tr>
          <th>Arcane</th><th className="r">Unranked</th><th className="r" title="All your copies below rank 5, counted as unranked ones. 21 make a rank 5.">To R5</th>
          <th className="r" title="What unranked ones typically sold for">R0</th><th className="r" title="What rank 5 ones typically sold for">R5</th>
          <th className="r" title="Platinum from one rank 5 minus 21 unranked">R5 bonus</th><th className="r" title="What the Vosfor from one copy is worth in the best pack">Dissolve</th><th>Best for spares</th><th />
        </tr></thead>
        <tbody>
          {view.map((r) => {
            const max = r.wfm?.maxRank ?? 5, need = copiesIn(max);
            const e = mine.find((x) => x.u === r.u && (x.rank ?? 0) === 0) ?? mine.find((x) => x.u === r.u)!;
            return (
              <tr key={r.u}>
                <td><div className="row" style={{ flexWrap: "nowrap" }}>
                  {r.wfm?.i18n.en.thumb ? <img className="thumb sm" src={MARKET_ASSETS + r.wfm.i18n.en.thumb} alt="" loading="lazy" /> : <div className="thumb sm" />}
                  <div><b>{r.name}</b><div className="muted small">
                    {[...r.ranked.map((x) => `${x.count}× R${x.rank}`), r.vosfor ? `${r.vosfor} Vosfor each` : "", !r.wfm && "not tradable"].filter(Boolean).join(" · ")}
                  </div></div>
                </div></td>
                <td className="r">{r.unranked}</td>
                <td className="r"><span className={r.copies >= need ? "pos" : "muted"}>{r.copies}/{need}</span></td>
                <td className="r plat">{r.p0 != null ? `${fmt(r.p0)}p` : ""}{r.r0 !== undefined && r.wfm && <div className="muted small">{r.r0?.v48 ?? 0} sold</div>}</td>
                <td className="r plat">{r.p5 != null ? `${fmt(r.p5)}p` : ""}{r.r5 !== undefined && r.wfm && <div className="muted small">{r.r5?.v48 ?? 0} sold</div>}</td>
                <td className="r">{r.bonus != null && <span className={r.bonus > 0 ? "pos" : "neg"}>{r.bonus > 0 ? "+" : "−"}{fmt(Math.abs(r.bonus))}p</span>}</td>
                <td className="r muted">{r.dissolve != null ? `${fmt(r.dissolve)}p` : ""}</td>
                <td className="small">{r.advice && <span className={`advice ${r.advice === "Dissolve" ? "baro" : "sell"}`}>{r.advice}</span>}{listed(e)}</td>
                <td className="r">{r.wfm && <button className="ghost" onClick={() => openPrices({ slug: r.wfm!.slug, rank: r.advice === "Sell R5" ? max : 0, subtype: null })}>List</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table></section>
      {!view.length && <p className="muted">No arcanes match.</p>}
      <p className="muted small">"Sold" is copies sold on warframe.market in the last 48 hours. "Best for spares" counts slow sellers for less, like the packs. It doesn't know which arcanes you still want to use, so check before dissolving: it can't be undone.</p>
    </>
  );
}
