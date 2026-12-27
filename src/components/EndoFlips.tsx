import { useMemo, useState } from "react";
import Scan from "./Scan";
import { endoPlan, flipMods, flips, getAdvisorData, useSalesScan } from "../lib/advisor";
import type { Entry } from "../lib/inventory";
import type { MarketItem } from "../lib/market";
import { openPrices } from "../lib/orders";
import { useStored } from "../lib/store";
import { MARKET_ASSETS, titleCase, useAsync } from "../lib/util";

/** Inventory > Mods > Endo flips: which mods earn the most platinum for ranking them to 10. */
export default function EndoFlips({ entries, items, endo }: { entries: Entry[]; items: MarketItem[]; endo: number | null }) {
  const data = useAsync(getAdvisorData, []);
  const [salesCache] = useStored<Record<string, unknown>>("salesCache", {}); // re-render as sales arrive
  const scan = useSalesScan();
  const [q, setQ] = useState("");
  const [minSold, setMinSold] = useStored<number>("flipMinSold", 10);
  const [ownedOnly, setOwnedOnly] = useStored<boolean>("flipOwned", false);
  const [typed, setTyped] = useStored<number | null>("endoTyped", null);
  const slugs = useMemo(() => flipMods(items).map((i) => i.slug), [items]);
  const all = useMemo(() => (data.data ? flips(items, data.data, entries) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, data.data, entries, salesCache]);
  if (data.error) return <p className="error">{data.error}</p>;

  const budget = typed ?? endo ?? 0;
  const fast = all.filter((f) => f.per1k != null && f.sold >= minSold);
  const plan = endoPlan(fast, budget);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const view = fast.filter((f) => (!ownedOnly || f.owned > 0) && words.every((w) => f.item.i18n.en.name.toLowerCase().includes(w))).sort((a, b) => b.per1k! - a.per1k!);

  return (
    <>
      <div className="stats card wide" style={{ padding: "12px 16px" }}>
        <div>
          <div className="muted small">Your Endo</div>
          <input className="num endo" type="number" min={0} placeholder={endo != null ? String(endo) : "type it in"} value={typed ?? ""} onChange={(e) => setTyped(e.target.value === "" ? null : Math.max(0, Number(e.target.value)))} />
          <div className="muted small">{typed != null && endo != null ? <button className="link" onClick={() => setTyped(null)}>use {endo.toLocaleString()} from the game</button> : endo != null ? "read from the game" : "filled in after the next game read"}</div>
        </div>
        <div className="grow">
          <div className="muted small">Could earn you</div>
          <div className="big">{fast.length && budget ? `about ${Math.round(plan.plat).toLocaleString()}p` : "—"}</div>
          <div className="muted small">{plan.picks.length > 0 && plan.picks.slice(0, 6).map((p) => `${p.n}× ${p.f.item.i18n.en.name}`).join(", ") + (plan.picks.length > 6 ? ` and ${plan.picks.length - 6} more` : "")}</div>
        </div>
        <Scan scan={scan} slugs={slugs} label="Load mod sales" />
      </div>
      <div className="filters">
        <input type="search" placeholder="Search mods…" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="inline small">Sold in 48h, at least <input className="num" type="number" min={0} value={minSold} onChange={(e) => setMinSold(Math.max(0, Number(e.target.value)))} /></label>
        <label className="chk"><input type="checkbox" checked={ownedOnly} onChange={(e) => setOwnedOnly(e.target.checked)} />Only ones I own unranked</label>
        <span className="muted small">{view.length} mods</span>
      </div>
      {view.length > 0 && (
        <section className="card wide flush"><table className="table inv">
          <thead><tr><th>Mod</th><th className="r">Unranked</th><th className="r">Rank 10</th><th className="r">Sold in 48h</th><th className="r">Profit</th><th className="r">Endo</th><th className="r">Per 1k Endo</th><th>You own</th><th /></tr></thead>
          <tbody>
            {view.map((f) => (
              <tr key={f.item.slug}>
                <td><div className="row" style={{ flexWrap: "nowrap" }}>
                  {f.item.i18n.en.thumb ? <img className="thumb sm" src={MARKET_ASSETS + f.item.i18n.en.thumb} alt="" loading="lazy" /> : <div className="thumb sm" />}
                  <div><b>{f.item.i18n.en.name}</b><div className="muted small">{titleCase(f.rarity.toLowerCase())}</div></div>
                </div></td>
                <td className="r">{f.p0}p</td><td className="r plat">{f.p10}p</td><td className="r">{f.sold}</td>
                <td className="r"><span className={f.profit! > 0 ? "pos" : "neg"}>{f.profit! > 0 ? "+" : ""}{Math.round(f.profit!)}p</span></td>
                <td className="r muted" title={`and ${f.credits.toLocaleString()} credits`}>{f.endo.toLocaleString()}</td>
                <td className="r"><b>{f.per1k!.toFixed(2)}p</b></td>
                <td className="small">{f.owned > 0 && <span className="advice sell">{f.owned} unranked</span>}{f.ownedMaxed > 0 && <div className="muted">{f.ownedMaxed} at rank 10</div>}</td>
                <td className="r"><button className="ghost" onClick={() => openPrices({ slug: f.item.slug, rank: 10, subtype: null })}>Prices</button></td>
              </tr>
            ))}
          </tbody>
        </table></section>
      )}
      <p className="muted small">
        Prices are what the mods typically sold for, not asking prices. Profit is one rank 10 minus one unranked, before the credits for ranking and the trade tax.
        "Could earn you" takes at most a quarter of what sells in two days of each mod, so you aren't stuck with ten of the same.
      </p>
    </>
  );
}
