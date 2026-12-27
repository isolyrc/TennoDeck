import { useMemo, useState } from "react";
import Switch from "../components/Switch";
import FloorToggle from "../components/FloorToggle";
import Goal from "./Goal";
import Investments from "./Investments";
import Prices from "./Prices";
import { SignIn, STATUS_LABEL, StatusDot } from "../components/Account";
import { local, useWfm } from "../lib/local";
import { getItems, getTopOrders, type MarketItem } from "../lib/market";
import { getOrderSearch, openPrices, setOrderSearch, type MarketTab, type MyOrder } from "../lib/orders";
import { useFloor } from "../lib/plat";
import { setStored, useStored } from "../lib/store";
import { fmtAgo, MARKET_ASSETS, titleCase, useAsync, useNow } from "../lib/util";

interface Draft { platinum: number; quantity: number }

// ---------------- orders ----------------
interface OrdersData { data?: MyOrder[]; error?: string; loading: boolean; reload: () => void }
type Sort = "name" | "price" | "updated";

function Orders({ items, orders, onNew }: { items: MarketItem[]; orders: OrdersData; onNew: () => void }) {
  const now = useNow(30e3);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [market, setMarket] = useState<Record<string, { low?: number; high?: number; at: number }>>({});
  const [busy, setBusy] = useState<string>();
  const [checkingId, setCheckingId] = useState<string>();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string>();
  const [q, setQ] = useState(() => getOrderSearch());
  const search = (v: string) => { setQ(v); setOrderSearch(v); };
  const [filter, setFilter] = useStored<{ type: "all" | "sell" | "buy"; vis: "all" | "visible" | "hidden" }>("orderFilter", { type: "all", vis: "all" });
  const [sort, setSort] = useStored<Sort>("orderSort", "name");

  const floor = useFloor();
  const itemName = (o: MyOrder) => byId.get(o.itemId)?.i18n.en.name ?? o.itemId;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  // Counts on the filter buttons follow the search.
  const found = (orders.data ?? []).filter((o) => words.every((w) => itemName(o).toLowerCase().includes(w)));
  // A price you're typing doesn't make the row disappear; only the saved price counts. Buy orders always stay.
  const all = found.filter((o) => o.type === "buy" || !floor.low(o.platinum));
  const list = all
    .filter((o) => (filter.type === "all" || o.type === filter.type) && (filter.vis === "all" || o.visible === (filter.vis === "visible")))
    .sort((a, b) => (sort === "price" ? b.platinum - a.platinum : sort === "updated" ? Date.parse(b.updatedAt) - Date.parse(a.updatedAt) : 0)
      || itemName(a).localeCompare(itemName(b)) || (a.rank ?? 0) - (b.rank ?? 0));
  const draft = (o: MyOrder): Draft => drafts[o.id] ?? { platinum: o.platinum, quantity: o.quantity };
  const dirty = (o: MyOrder) => { const d = draft(o); return d.platinum !== o.platinum || d.quantity !== o.quantity; };
  const edit = (o: MyOrder, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [o.id]: { ...draft(o), ...patch } }));

  async function check(o: MyOrder) {
    const it = byId.get(o.itemId);
    if (!it) return;
    setCheckingId(o.id);
    try {
      const t = await getTopOrders(it.slug, o.rank ?? null);
      // Ignore your own order when finding the competition.
      const others = (xs: typeof t.sell) => xs.filter((x) => x.id !== o.id && (!o.subtype || !x.subtype || x.subtype === o.subtype));
      setMarket((m) => ({ ...m, [o.id]: { low: others(t.sell)[0]?.platinum, high: others(t.buy)[0]?.platinum, at: Date.now() } }));
    } catch (e) {
      setError(`${itemName(o)}: ${(e as Error).message}`);
    } finally { setCheckingId(undefined); }
  }
  async function checkShown() {
    const todo = list;
    setError(undefined);
    for (let i = 0; i < todo.length; i++) { setProgress({ done: i, total: todo.length }); await check(todo[i]); }
    setProgress(null);
  }

  async function run(o: MyOrder, fn: () => Promise<unknown>, keepDraft = false) {
    setBusy(o.id); setError(undefined);
    try {
      await fn();
      if (!keepDraft) setDrafts((d) => { const { [o.id]: _, ...rest } = d; return rest; });
      orders.reload();
    } catch (e) {
      setError(`${itemName(o)}: ${(e as Error).message}`);
    } finally {
      setBusy(undefined);
    }
  }
  const save = (o: MyOrder) => run(o, () => local("PATCH", `/local/wfm/order/${o.id}`, { ...draft(o), visible: o.visible }));

  return (
    <section className="card wide">
      <div className="toolbar">
        <input className="grow" type="search" aria-label="Search my orders" placeholder="Search my orders…" value={q} onChange={(e) => search(e.target.value)} />
        <button disabled={!!progress || !list.length} onClick={checkShown}>{progress ? `Checking ${progress.done + 1}/${progress.total}…` : `Check prices (${list.length})`}</button>
        <button className="primary" onClick={onNew}>+ New order</button>
      </div>
      <div className="toolbar">
        <div className="seg">
          {([["all", "All"], ["sell", "Selling"], ["buy", "Buying"]] as const).map(([v, l]) => (
            <button key={v} className={filter.type === v ? "on" : ""} onClick={() => setFilter({ ...filter, type: v })}>{l} <i>{v === "all" ? all.length : all.filter((o) => o.type === v).length}</i></button>
          ))}
        </div>
        <div className="seg">
          {([["all", "Any"], ["visible", "Visible"], ["hidden", "Hidden"]] as const).map(([v, l]) => (
            <button key={v} className={filter.vis === v ? "on" : ""} onClick={() => setFilter({ ...filter, vis: v })}>{l}{v !== "all" && <> <i>{all.filter((o) => o.visible === (v === "visible")).length}</i></>}</button>
          ))}
        </div>
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="name">Name A–Z</option><option value="price">Highest price</option><option value="updated">Recently updated</option>
        </select>
        <FloorToggle hidden={found.length - all.length} />
      </div>
      {orders.error && <p className="error">{orders.error}</p>}
      {error && <p className="error">{error}</p>}
      {!orders.data && orders.loading && <p className="muted">Loading your orders…</p>}
      {orders.data && !orders.data.length && <p className="muted">You have no orders yet. Click “+ New order” to post one.</p>}
      {!!orders.data?.length && !list.length && (
        <p className="muted">No orders match. <button className="ghost" onClick={() => { search(""); setFilter({ type: "all", vis: "all" }); floor.set({ on: false, plat: floor.plat }); }}>Clear search and filters</button></p>
      )}
      {list.length > 0 && (
        <table className="table orders">
          <thead><tr><th>Item</th><th>Visible</th><th>Price</th><th>Qty</th><th>Market now</th><th /></tr></thead>
          <tbody>
            {list.map((o) => {
              const it = byId.get(o.itemId), d = draft(o), mk = market[o.id];
              const target = o.type === "sell" ? (mk?.low != null ? Math.max(1, mk.low - 1) : undefined) : (mk?.high != null ? mk.high + 1 : undefined);
              const beaten = mk && (o.type === "sell" ? mk.low != null && mk.low < o.platinum : mk.high != null && mk.high > o.platinum);
              return (
                <tr key={o.id} className={o.visible ? "" : "hidden-order"}>
                  <td>
                    <div className="row" style={{ flexWrap: "nowrap" }}>
                      {it?.i18n.en.thumb ? <img className="thumb sm" src={MARKET_ASSETS + it.i18n.en.thumb} alt="" loading="lazy" /> : <div className="thumb sm" />}
                      <div>
                        {it ? <button className="link" title="See all sellers and buyers" onClick={() => openPrices({ slug: it.slug, rank: o.rank ?? 0, subtype: o.subtype ?? null })}>{it.i18n.en.name}</button> : <b>{o.itemId}</b>}
                        {o.type === "buy" && <span className="tag buy">Buying</span>}
                        <div className="muted small">{[o.rank != null && `rank ${o.rank}`, o.subtype && titleCase(o.subtype), `updated ${fmtAgo(Date.parse(o.updatedAt), now)}`].filter(Boolean).join(" · ")}</div>
                      </div>
                    </div>
                  </td>
                  <td><Switch on={o.visible} disabled={busy === o.id} label={o.visible ? "Visible: click to hide" : "Hidden: click to show"}
                    onChange={(visible) => run(o, () => local("PATCH", `/local/wfm/order/${o.id}`, { platinum: o.platinum, quantity: o.quantity, visible }), true)} /></td>
                  <td><input className="num" type="number" min={1} aria-label="Price" value={d.platinum} onChange={(e) => edit(o, { platinum: Math.max(1, Number(e.target.value)) })} onKeyDown={(e) => { if (e.key === "Enter" && dirty(o)) save(o); }} /></td>
                  <td><input className="num" type="number" min={1} aria-label="Quantity" value={d.quantity} onChange={(e) => edit(o, { quantity: Math.max(1, Number(e.target.value)) })} onKeyDown={(e) => { if (e.key === "Enter" && dirty(o)) save(o); }} /></td>
                  <td className="small">
                    <div className="row" style={{ gap: 6 }}>
                      {mk && <span className={beaten ? "neg" : "pos"} title={fmtAgo(mk.at, now)}>{o.type === "sell" ? `lowest ${mk.low != null ? `${mk.low}p` : "none"}` : `highest ${mk.high != null ? `${mk.high}p` : "none"}`}</span>}
                      {mk && target != null && target !== d.platinum && <button className="ghost" title="Fills in the price; click Save to apply it" onClick={() => edit(o, { platinum: target })}>Use {target}p</button>}
                      <button className="ghost" disabled={!it || checkingId === o.id} onClick={() => { setError(undefined); check(o); }}>{checkingId === o.id ? "Checking…" : mk ? "↻" : "Check"}</button>
                    </div>
                  </td>
                  <td className="r">
                    <div className="row" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
                      {dirty(o) && <button className="primary" disabled={busy === o.id} onClick={() => save(o)}>Save</button>}
                      <button className="ghost" disabled={busy === o.id} title="Record one sale/purchase and reduce the quantity"
                        onClick={() => run(o, () => local("POST", `/local/wfm/order/${o.id}/close`, { quantity: o.perTrade ?? 1 }))}>{o.type === "sell" ? "Sold 1" : "Bought 1"}</button>
                      <button className="ghost danger" disabled={busy === o.id} aria-label="Delete order" title="Delete order"
                        onClick={() => { if (confirm(`Delete your ${o.type} order for ${itemName(o)}?`)) run(o, () => local("DELETE", `/local/wfm/order/${o.id}`)); }}>✕</button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="muted small">The switch shows or hides an order right away. Price and quantity change when you click Save.</p>
    </section>
  );
}

const TABS: [MarketTab, string][] = [["orders", "My orders"], ["prices", "Prices & listing"], ["invest", "Investments"], ["goal", "Platinum goal"]];

export default function Trade() {
  const [s, setS] = useWfm();
  const items = useAsync(getItems, []);
  const [saved, setTab] = useStored<MarketTab>("marketTab", "orders");
  const tab = TABS.some(([id]) => id === saved) ? saved : "orders"; // "account" moved to Settings
  const signedIn = !!s?.loggedIn;
  const tradeAt = s?.tradeLog[0]?.at ?? 0;
  const orders = useAsync(() => (signedIn ? local<MyOrder[]>("GET", "/local/wfm/orders") : Promise.resolve(undefined)), [signedIn, tradeAt]);
  if (!s) return <div className="page"><p className="muted">Loading…</p></div>;
  return (
    <div className="page">
      <div className="page-head">
        <h2>Market</h2>
        {s.loggedIn && (
          <span className="muted small">
            <StatusDot s={s.status} />{s.status ? STATUS_LABEL[s.status] : "Connecting…"} as <b>{s.user?.name ?? "?"}</b>{" · "}
            <a href={`https://warframe.market/profile/${s.user?.slug}`} target="_blank" rel="noreferrer">profile</a>{" · "}
            <button className="link small" onClick={() => setStored("tab", "settings")}>status &amp; settings</button>
          </span>
        )}
      </div>
      <div className="tabs">
        {TABS.map(([id, label]) => (
          <button key={id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>{label}{id === "orders" && orders.data && <span className="count">{orders.data.length}</span>}</button>
        ))}
      </div>
      {s.lastError && <p className="error">{s.lastError}</p>}
      {items.error && <p className="error">Could not load items: {items.error}</p>}
      {items.loading && !items.data && tab !== "goal" && <p className="muted">Loading item list…</p>}
      {tab === "orders" && (s.loggedIn ? items.data && <Orders items={items.data} orders={orders} onNew={() => setTab("prices")} /> : <SignIn onDone={setS} />)}
      {tab === "prices" && items.data && <Prices items={items.data} mine={orders.data ?? []} canPost={s.loggedIn} onPosted={orders.reload} />}
      {tab === "invest" && items.data && <Investments items={items.data} />}
      {tab === "goal" && <Goal />}
    </div>
  );
}
