import { useMemo, useRef, useState } from "react";
import ArcaneAdvisor from "../components/ArcaneAdvisor";
import EndoFlips from "../components/EndoFlips";
import FloorToggle from "../components/FloorToggle";
import { SourceCard } from "../components/InventorySource";
import NearSets from "../components/NearSets";
import { ducatAdvice, ducatsPerPlat, type DucatAdvice } from "../lib/advisor";
import { local, useWfm } from "../lib/local";
import {
  buildEntries, cachedPrice, CATEGORIES, getNames, getPrimeSets, loadPrices, useInventory,
  type Category, type Entry,
} from "../lib/inventory";
import { getItems } from "../lib/market";
import { openOrders, openPrices } from "../lib/orders";
import { useFloor } from "../lib/plat";
import { setRows } from "../lib/sets";
import { useStored } from "../lib/store";
import { about, getJSON, MARKET_ASSETS, titleCase, useAsync } from "../lib/util";

interface Masterable { u: string; k: "frame" | "weapon"; cap: number }
// Rivens have their own page.
type Tab = Exclude<Category, "Rivens"> | "Full sets";
const TABS: Tab[] = [...CATEGORIES.filter((c) => c !== "Rivens"), "Full sets"];
type Sort = "name" | "count" | "ducats" | "price" | "value" | "dp";

const xpNeeded = (m: Masterable) => (m.k === "frame" ? 1000 : 500) * m.cap * m.cap;

/** Your warframe.market sell order, as the Market page sees it. */
interface SellOrder { id: string; type: "sell" | "buy"; platinum: number; quantity: number; visible: boolean; itemId: string; rank?: number; subtype?: string }

export default function Inventory() {
  const { snap, setSnap, error } = useInventory();
  // Your warframe.market sell orders, to show what's already listed (only when signed in to warframe.market).
  const [wfm] = useWfm();
  const signedIn = !!wfm?.loggedIn;
  const myOrders = useAsync(() => (signedIn ? local<SellOrder[]>("GET", "/local/wfm/orders") : Promise.resolve([] as SellOrder[])), [signedIn]);
  const listedFor = (e: Entry) => {
    if (!e.wfm || !myOrders.data) return undefined;
    return myOrders.data.find((o) => o.type === "sell" && o.itemId === e.wfm!.id
      && (o.rank == null || e.rank == null || o.rank === e.rank)
      && (!o.subtype || !e.refinement || o.subtype === e.refinement.toLowerCase()));
  };
  const items = useAsync(getItems, []);
  const names = useAsync(getNames, []);
  const sets = useAsync(getPrimeSets, []);
  const masterables = useAsync(() => getJSON<Masterable[]>("/data/masterables.json"), []);
  const [savedTab, setTab] = useStored<Tab>("invTab", "Prime parts");
  const tab = TABS.includes(savedTab) ? savedTab : "Prime parts";
  const [q, setQ] = useState("");
  const [sort, setSort] = useStored<Sort>("invSort", "value");
  const [tradableOnly, setTradableOnly] = useState(true);
  const [showIncomplete, setShowIncomplete] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [limit, setLimit] = useStored<number>("ducatLimit", 10);
  const [adviceShow, setAdviceShow] = useState<"all" | DucatAdvice>("all");
  const [modView, setModView] = useStored<"mine" | "flips">("modView", "mine");
  const [setView, setSetView] = useStored<"complete" | "near">("setView", "complete");
  const cancel = useRef(false);
  const floor = useFloor();
  useStored("priceCache", {}); // re-render as prices arrive

  const entries = useMemo(
    () => (snap?.data && items.data && names.data && sets.data ? buildEntries(snap, items.data, names.data, sets.data) : []),
    [snap, items.data, names.data, sets.data],
  );

  // Mastery and ownership, for "safe to sell".
  const mastered = useMemo(() => {
    const xp = new Map(snap?.data?.xp ?? []);
    const set = new Set<string>();
    for (const m of masterables.data ?? []) if ((xp.get(m.u) ?? 0) >= xpNeeded(m)) set.add(m.u);
    for (const [u] of snap?.data?.equipment ?? []) set.add(u); // owned built = no part needed
    return set;
  }, [snap, masterables.data]);

  const counts = useMemo(() => {
    const c: Partial<Record<Tab, number>> = {};
    for (const e of entries) if (e.cat !== "Rivens") c[e.cat] = (c[e.cat] ?? 0) + 1;
    return c;
  }, [entries]);

  // Complete prime sets from owned parts.
  const allSets = useMemo(() => (items.data && sets.data ? setRows(entries, items.data, sets.data) : []), [entries, items.data, sets.data]);
  const fullSets = allSets.filter((s) => s.complete > 0 || showIncomplete).sort((a, b) => b.complete - a.complete || a.name.localeCompare(b.name));

  /** For prime parts: copies to keep for mastery (one set's worth) if the item isn't mastered or owned yet. */
  function keep(e: Entry) { return e.cat === "Prime parts" && e.parent && !mastered.has(e.parent) ? 1 : 0; }
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const prime = tab === "Prime parts";
  const dp = (e: Entry) => ducatsPerPlat(e.ducats, cachedPrice(e));
  /** Baro or a buyer? Only for spares: parts you still need for mastery get no advice. */
  const advice = (e: Entry): DucatAdvice | null => { const r = dp(e); return r == null || e.count <= keep(e) ? null : ducatAdvice(r, limit); };
  const inTab = entries
    .filter((e) => e.cat === tab)
    .filter((e) => !tradableOnly || e.wfm)
    .filter((e) => words.every((w) => e.name.toLowerCase().includes(w)));
  const price = (e: Entry) => cachedPrice(e);
  const chosen = prime && adviceShow !== "all" ? inTab.filter((e) => advice(e) === adviceShow) : inTab;
  // Parts for Baro are cheap by nature, so the minimum doesn't hide them there.
  const view = prime && adviceShow === "baro" ? chosen : chosen.filter((e) => !floor.low(price(e)));
  const value = (e: Entry) => { const p = price(e); return p == null ? undefined : p * e.count; };
  const sorted = [...view].sort((a, b) => {
    switch (sort) {
      case "count": return b.count - a.count;
      case "ducats": return (b.ducats ?? -1) * b.count - (a.ducats ?? -1) * a.count;
      case "dp": return (dp(b) ?? -1) - (dp(a) ?? -1);
      case "price": return (price(b) ?? -1) - (price(a) ?? -1);
      case "value": return (value(b) ?? -1) - (value(a) ?? -1) || a.name.localeCompare(b.name);
      default: return a.name.localeCompare(b.name);
    }
  });
  const spare = (e: Entry) => Math.max(0, e.count - keep(e));
  const toSell = prime ? inTab.filter((e) => advice(e) === "sell") : [], toBaro = prime ? inTab.filter((e) => advice(e) === "baro") : [];
  const priced = view.filter((e) => value(e) !== undefined);
  const unpricedTradable = view.filter((e) => e.wfm && price(e) === undefined).length;
  const totalPlat = priced.reduce((s, e) => s + (value(e) ?? 0), 0);
  const totalDucats = view.reduce((s, e) => s + (e.ducats ?? 0) * e.count, 0);

  const sell = (e: Entry) => {
    if (!e.wfm) return;
    if (listedFor(e)) openOrders(e.wfm.i18n.en.name);
    else openPrices({ slug: e.wfm.slug, rank: e.rank ?? 0, subtype: e.refinement?.toLowerCase() ?? null });
  };

  const listedTag = (e: Entry) => {
    const lo = listedFor(e);
    if (!signedIn || !e.wfm || !myOrders.data) return null;
    return lo
      ? <div><span className={`tag${lo.visible ? " sp" : ""}`} title={lo.visible ? "Your sell order on warframe.market" : "Your sell order is hidden on warframe.market"}>
          Listed · {lo.platinum}p{lo.quantity > 1 ? ` ×${lo.quantity}` : ""}{lo.visible ? "" : " · hidden"}
        </span></div>
      : <div className="muted">Not listed</div>;
  };

  async function startPrices() {
    cancel.current = false;
    setProgress({ done: 0, total: 0 });
    await loadPrices(view, (done, total) => setProgress({ done, total }), () => cancel.current);
    setProgress(null);
  }

  if (error) return <div className="page"><p className="error">{error}</p></div>;
  if (!snap) return <div className="page"><p className="muted">Loading…</p></div>;

  const p = snap.data?.player;
  return (
    <div className="page">
      <div className="page-head">
        <h2>Inventory</h2>
        {p && <span className="muted small">MR {p.mr} · {p.plat?.toLocaleString()} platinum · {p.credits?.toLocaleString()} credits</span>}
      </div>
      <SourceCard key={String(!!snap.data)} snap={snap} setSnap={setSnap} />

      {snap.data && (
        <>
          <div className="tabs">
            {TABS.map((c) => (
              <button key={c} className={tab === c ? "on" : ""} onClick={() => setTab(c)}>
                {c}<span className="count">{c === "Full sets" ? fullSets.filter((s) => s.complete > 0).length : counts[c] ?? 0}</span>
              </button>
            ))}
          </div>

          {tab === "Full sets" && (
            <div className="seg sub-seg">
              <button className={setView === "complete" ? "on" : ""} onClick={() => setSetView("complete")}>Complete</button>
              <button className={setView === "near" ? "on" : ""} onClick={() => setSetView("near")}>Almost complete</button>
            </div>
          )}
          {tab === "Full sets" && setView === "near" ? <NearSets rows={allSets} mastered={mastered} loading={!entries.length} /> : tab === "Full sets" ? (
            <section className="card wide">
              <header className="card-head">
                <h3>Prime sets you can complete</h3>
                <label className="chk small"><input type="checkbox" checked={showIncomplete} onChange={(e) => setShowIncomplete(e.target.checked)} />Show incomplete sets</label>
              </header>
              {!fullSets.length && <p className="muted">No complete sets from the parts you own.</p>}
              <table className="table">
                <tbody>
                  {fullSets.map((s) => (
                    <tr key={s.u}>
                      <td><b>{s.name}</b>{!s.mastery ? null : mastered.has(s.u) ? <span className="tag">mastered</span> : <span className="tag sp">not mastered</span>}</td>
                      <td className="small">{s.parts.map((pt) => (
                        <span key={pt.item.slug} className={pt.have >= pt.need ? "pos" : "neg"} style={{ marginRight: 10 }}>
                          {pt.item.i18n.en.name.replace(s.name, "").trim() || "Blueprint"} {pt.have}/{pt.need}
                        </span>
                      ))}</td>
                      <td className="r"><b>{s.complete}</b> <span className="muted small">complete</span></td>
                      <td className="r">{s.set && s.complete > 0 && (
                        <button className="ghost" onClick={() => openPrices({ slug: s.set!.slug, rank: 0, subtype: null })}>Sell set</button>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : tab === "Arcanes" ? (
            <ArcaneAdvisor entries={entries} items={items.data ?? []} listed={listedTag} />
          ) : (
            <>
              {tab === "Mods" && (
                <div className="seg sub-seg">
                  <button className={modView === "mine" ? "on" : ""} onClick={() => setModView("mine")}>My mods</button>
                  <button className={modView === "flips" ? "on" : ""} onClick={() => setModView("flips")}>Endo to platinum</button>
                </div>
              )}
              {tab === "Mods" && modView === "flips" ? <EndoFlips entries={entries} items={items.data ?? []} endo={p?.endo ?? null} /> : <>
              <div className="filters">
                <input type="search" placeholder={`Search ${tab.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} />
                <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  <option value="value">Sort: total value</option><option value="price">Sort: price each</option>
                  <option value="ducats">Sort: ducats</option>{prime && <option value="dp">Sort: ducats per plat</option>}<option value="count">Sort: count</option><option value="name">Sort: name</option>
                </select>
                <label className="chk"><input type="checkbox" checked={tradableOnly} onChange={(e) => setTradableOnly(e.target.checked)} />Tradable only</label>
                {prime && <span className="seg">
                  {(["all", "sell", "baro"] as const).map((a) => <button key={a} className={adviceShow === a ? "on" : ""} onClick={() => setAdviceShow(a)}>{a === "all" ? "All" : a === "sell" ? "Sell" : "Baro"}<i>{a === "all" ? inTab.length : (a === "sell" ? toSell : toBaro).length}</i></button>)}
                </span>}
                {prime && <label className="inline small" title="Parts giving more ducats than this for each platinum they sell for are marked Baro">Baro above <input className="num" type="number" min={1} value={limit} onChange={(e) => setLimit(Math.max(1, Number(e.target.value) || 1))} /> ducats per plat</label>}
                <FloorToggle hidden={chosen.length - view.length} />
                <span className="muted small">{view.length} items</span>
              </div>

              <div className="stats card wide" style={{ padding: "10px 16px" }}>
                <div><div className="muted small">Value in view</div><div className="big">{unpricedTradable ? "≥ " : ""}{totalPlat.toLocaleString()}p</div>
                  <div className="muted small">{priced.length} priced{unpricedTradable ? `, ${unpricedTradable} not loaded yet` : ""}</div></div>
                {prime && toSell.length + toBaro.length > 0 && <>
                  <div><div className="muted small">Spares to sell</div><div className="big pos">{toSell.reduce((s, e) => s + spare(e) * price(e)!, 0).toLocaleString()}p</div>
                    <div className="muted small">{toSell.reduce((s, e) => s + spare(e), 0)} parts</div></div>
                  <div><div className="muted small">Spares for Baro</div><div className="big">{toBaro.reduce((s, e) => s + spare(e) * e.ducats!, 0).toLocaleString()} ducats</div>
                    <div className="muted small">{toBaro.reduce((s, e) => s + spare(e), 0)} parts</div></div>
                </>}
                {totalDucats > 0 && !(prime && toSell.length + toBaro.length > 0) && <div><div className="muted small">Ducats in view</div><div className="big">{totalDucats.toLocaleString()}</div></div>}
                <div className="grow r">
                  {progress ? (
                    <>
                      <span className="muted small">Loading prices {progress.done}/{progress.total || "…"} </span>
                      <button className="ghost" onClick={() => { cancel.current = true; }}>Stop</button>
                    </>
                  ) : unpricedTradable > 0 && (
                    <button className="primary" onClick={startPrices} title="Asks warframe.market for the cheapest online seller of each item, at most 3 per second">
                      Load prices ({unpricedTradable}, {about(unpricedTradable / 2.8)})
                    </button>
                  )}
                </div>
              </div>

              <section className="card wide flush"><table className="table inv">
                <thead><tr><th>Item</th><th className="r">Owned</th><th className="r">Ducats</th>{prime && <th className="r" title="Ducats for each platinum it sells for">D/p</th>}<th className="r">Price</th><th className="r">Value</th><th>Sell?</th><th /></tr></thead>
                <tbody>
                  {sorted.slice(0, 400).map((e) => {
                    const k = keep(e), pr = price(e), v = value(e), lo = listedFor(e);
                    return (
                      <tr key={e.key}>
                        <td>
                          <div className="row" style={{ flexWrap: "nowrap" }}>
                            {e.wfm?.i18n.en.thumb ? <img className="thumb sm" src={MARKET_ASSETS + e.wfm.i18n.en.thumb} alt="" loading="lazy" /> : <div className="thumb sm" />}
                            <div><b>{e.name}</b>
                              <div className="muted small">
                                {[e.refinement && titleCase(e.refinement), e.rank != null && e.cat !== "Relics" && `rank ${e.rank}`, e.wfm?.vaulted && "vaulted"].filter(Boolean).join(" · ")}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="r">{e.count.toLocaleString()}</td>
                        <td className="r muted">{e.ducats ?? ""}</td>
                        {prime && <td className="r muted">{dp(e)?.toFixed(1) ?? ""}</td>}
                        <td className="r plat">{pr != null ? `${pr}p` : pr === null ? <span className="muted">none</span> : ""}</td>
                        <td className="r">{v != null ? `${v.toLocaleString()}p` : ""}</td>
                        <td className="small">
                          {advice(e) && <span className={`advice ${advice(e)}`}>{advice(e) === "baro" ? "Baro" : "Sell"}</span>}
                          {e.cat === "Prime parts" && <div>{k > 0
                            ? (e.count > k ? <span className="pos">{e.count - k} spare</span> : <span className="neg">keep for mastery</span>)
                            : !advice(e) && <span className="pos">safe</span>}</div>}
                          {listedTag(e)}
                        </td>
                        <td className="r">{e.wfm && <button className="ghost" onClick={() => sell(e)}>{lo ? "Edit" : "List"}</button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </section>
              {!view.length && chosen.length > 0 && <p className="muted small">Everything here sells for less than {floor.plat}p each. Lower the minimum or untick it to see {chosen.length === 1 ? "it" : `all ${chosen.length}`}.</p>}
              {sorted.length > 400 && <p className="muted small">Showing 400 of {sorted.length}. Search to narrow it down.</p>}
              </>}
            </>
          )}
        </>
      )}
    </div>
  );
}
