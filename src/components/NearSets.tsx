import { Fragment, useMemo, useState } from "react";
import Scan from "./Scan";
import { useSalesScan } from "../lib/advisor";
import type { MarketItem } from "../lib/market";
import { openPrices, whisper } from "../lib/orders";
import { liveOf, nearSets, nearSlugs, useLiveCheck, type NearSet, type SetRow } from "../lib/sets";
import { useFloor } from "../lib/plat";
import FloorToggle from "./FloorToggle";
import { useStored } from "../lib/store";
import { copy, fmtAgo, MARKET_ASSETS, useNow } from "../lib/util";

type Sort = "extra" | "left" | "cost" | "sold" | "name";
const nm = (i: MarketItem) => i.i18n.en.name;
const slugsOf = (n: NearSet) => n.missing.map((m) => m.item.slug);
const plat = (n: number) => `${Math.round(n).toLocaleString()}p`;

const Extra = ({ n }: { n: number }) => (n ? <b className={n > 0 ? "pos" : "neg"}>{n > 0 ? "+" : "−"}{plat(Math.abs(n))}</b> : <span className="muted">0p</span>);

/** The cheapest sellers of the missing part, with a whisper to copy. */
function Sellers({ item, checking }: { item: MarketItem; checking: boolean }) {
  const now = useNow(15e3);
  const [copied, setCopied] = useState<string>();
  const l = liveOf(item.slug);
  return (
    <>
      <div className="row small">
        <b>{nm(item)}</b>
        <span className="muted">{l ? `checked ${fmtAgo(l.at, now)}` : checking ? "Checking sellers…" : "Sellers not checked"}</span>
        <a href={`https://warframe.market/items/${item.slug}`} target="_blank" rel="noreferrer">open on warframe.market</a>
      </div>
      {l && !l.sell.length && <p className="muted small">Nobody online is selling it right now.</p>}
      {l && l.sell.length > 0 && (
        <table className="table"><tbody>
          {l.sell.slice(0, 5).map((o) => (
            <tr key={o.id}>
              <td className="plat">{o.platinum}p</td>
              <td className="muted small">×{o.quantity}</td>
              <td><span className={`dot ${o.user.status}`} />{o.user.ingameName} <span className="muted small">({o.user.reputation})</span></td>
              <td className="r"><button className="ghost" onClick={async () => { if (await copy(whisper(o, nm(item)))) setCopied(o.id); }}>{copied === o.id ? "Copied" : "Copy /w"}</button></td>
            </tr>
          ))}
        </tbody></table>
      )}
    </>
  );
}

/** Inventory > Full sets > Almost complete: buy one or two parts, sell the whole set. */
export default function NearSets({ rows, mastered, loading }: { rows: SetRow[]; mastered: Set<string>; loading: boolean }) {
  const [salesCache] = useStored<Record<string, unknown>>("salesCache", {}); // re-render as sales arrive
  const scan = useSalesScan(), check = useLiveCheck();
  const [q, setQ] = useState("");
  const [sort, setSort] = useStored<Sort>("nearSort", "extra");
  const [skipNew, setSkipNew] = useStored<boolean>("nearSkipUnmastered", false);
  const [max, setMax] = useStored<number>("nearMax", 1);
  const [open, setOpen] = useState<string>();
  const floor = useFloor();
  const all = useMemo(() => nearSets(rows, 2),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, salesCache, check.version]);
  const isNew = (n: NearSet) => n.row.mastery && !mastered.has(n.row.u);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const num = (v: number | null) => v ?? -Infinity;
  const by: Record<Exclude<Sort, "name">, (n: NearSet) => number> = { extra: (n) => num(n.extra), left: (n) => num(n.left), cost: (n) => -(n.cost ?? Infinity), sold: (n) => n.setSold };
  const matching = all
    .filter((n) => n.short <= max && (!skipNew || !isNew(n)) && words.every((w) => `${n.row.name} ${n.missing.map((m) => nm(m.item)).join(" ")}`.toLowerCase().includes(w)))
    .sort((a, b) => {
      const d = sort === "name" ? 0 : by[sort](b) - by[sort](a);
      return d || a.row.name.localeCompare(b.row.name); // NaN (both unknown) also falls back to the name
    });
  const view = matching.filter((n) => !floor.low(n.setPrice));
  const toCheck = [...new Set(view.filter((n) => !n.unknown).flatMap((n) => slugsOf(n)))].filter((s) => !liveOf(s));
  const worth = view.filter((n) => Math.round(n.extra ?? 0) > 0);

  const toggle = (n: NearSet) => {
    if (open === n.row.u) return setOpen(undefined);
    setOpen(n.row.u);
    check.start(slugsOf(n)); // skips the ones just checked
  };

  if (loading) return <p className="muted">Loading…</p>;
  if (!all.length) return <p className="muted">None of your sets are one or two parts short.</p>;
  return (
    <>
      <div className="filters">
        <input type="search" placeholder="Search a set or part…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="seg">{[1, 2].map((x) => <button key={x} className={max === x ? "on" : ""} onClick={() => setMax(x)}>{x === 1 ? "1 part away" : "Up to 2"}<i>{all.filter((n) => n.short <= x).length}</i></button>)}</span>
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="extra">Sort: extra platinum</option><option value="left">Sort: platinum after buying</option>
          <option value="cost">Sort: cheapest to finish</option><option value="sold">Sort: sets sold</option><option value="name">Sort: name</option>
        </select>
        <label className="chk"><input type="checkbox" checked={skipNew} onChange={(e) => setSkipNew(e.target.checked)} />Hide sets I haven't mastered</label>
        <FloorToggle hidden={matching.length - view.length} />
        <span className="muted small">{view.length} sets{worth.length > 0 && `, ${worth.length} worth finishing`}</span>
        <div className="scan row">
          <Scan scan={scan} slugs={nearSlugs(view)} label="Load sales" />
          {check.progress ? check.progress.total > 1 && (
            <><span className="muted small">Checking sellers {check.progress.done}/{check.progress.total}</span><button className="ghost" onClick={check.stop}>Stop</button></>
          ) : toCheck.length > 0 && (
            <button onClick={() => check.start(toCheck)} title="Asks warframe.market who sells each missing part right now. Kept for 10 minutes.">
              Check sellers ({toCheck.length}, about {Math.ceil(toCheck.length / 1.7)}s)
            </button>
          )}
        </div>
      </div>
      {check.error && <p className="error small">{check.error}</p>}
      <section className="card wide flush"><table className="table inv">
        <thead><tr>
          <th>Set</th><th>Missing</th>
          <th className="r" title="The cheapest seller online, or what it typically sells for (~) until sellers are checked">Buy for</th>
          <th className="r" title="What the whole set typically sold for">Sells for</th>
          <th className="r" title="What the parts you have would sell for one by one">Parts alone</th>
          <th className="r" title="Set price, minus the missing parts, minus what your parts would sell for alone">Extra</th>
          <th className="r" title="Whole sets sold in the last 48 hours">Sold 48h</th><th />
        </tr></thead>
        <tbody>
          {view.map((n) => (
            <Fragment key={n.row.u}>
              <tr className="click" onClick={() => toggle(n)}>
                <td><div className="row" style={{ flexWrap: "nowrap" }}>
                  {n.set.i18n.en.thumb ? <img className="thumb sm" src={MARKET_ASSETS + n.set.i18n.en.thumb} alt="" loading="lazy" /> : <div className="thumb sm" />}
                  <div><b>{n.row.name}</b>
                    <div className="muted small">{[isNew(n) && "not mastered", n.row.complete > 0 && `${n.row.complete} already complete`, n.times > 1 && `parts for ${n.times} more`].filter(Boolean).join(" · ")}</div></div>
                </div></td>
                <td>{n.missing.map((m) => <div key={m.item.slug}>{nm(m.item).replace(n.row.name, "").trim()}{m.n > 1 && ` ×${m.n}`}{n.missing.length > 1 && m.cost != null && <span className="muted small"> {m.live ? "" : "~"}{plat(m.cost)}</span>}</div>)}</td>
                <td className="r plat">{n.cost != null ? `${n.live ? "" : "~"}${plat(n.cost)}` : ""}{n.missing.some((m) => m.noSeller) && <div className="muted small">no seller online</div>}</td>
                <td className="r">{n.setPrice != null ? plat(n.setPrice) : ""}</td>
                <td className="r muted">{n.parts != null ? plat(n.parts) : ""}</td>
                <td className="r">{n.extra != null && <Extra n={Math.round(n.extra)} />}</td>
                <td className="r">{n.unknown ? "" : n.setSold}</td>
                <td className="r"><button className="ghost" onClick={(e) => { e.stopPropagation(); openPrices({ slug: n.missing[0].item.slug, rank: 0, subtype: null }); }}>Prices</button></td>
              </tr>
              {open === n.row.u && <tr className="sub"><td colSpan={8}>{n.missing.map((m) => <Sellers key={m.item.slug} item={m.item} checking={!!check.progress} />)}</td></tr>}
            </Fragment>
          ))}
        </tbody>
      </table></section>
      <p className="muted small">
        Extra is what you gain by buying what's missing and selling the whole set, instead of selling your parts one by one. If it's negative, sell the parts separately.
        Set and part values are what they typically sold for; "Buy for" is the cheapest seller online once checked. Click a set to see who sells the missing parts.
      </p>
    </>
  );
}
