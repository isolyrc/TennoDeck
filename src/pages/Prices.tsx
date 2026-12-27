// Market > Prices & listing: look an item up, see who sells and buys it, and post your own order.
import { useCallback, useEffect, useMemo, useState } from "react";
import ItemSearch from "../components/ItemSearch";
import Switch from "../components/Switch";
import { useInventory } from "../lib/inventory";
import { local } from "../lib/local";
import { getTopOrders, type MarketItem, type MarketOrder } from "../lib/market";
import { openOrders, orderExtras, whisper, type MyOrder, type PriceTarget } from "../lib/orders";
import { getStored, setStored, useStored } from "../lib/store";
import { copy, fmtAgo, MARKET_ASSETS, titleCase, useAsync, useNow } from "../lib/util";

interface WatchRow { slug: string; sell?: number; buy?: number; at?: number; error?: string }

const name = (i: MarketItem) => i.i18n.en.name;
const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

function Offers({ title, orders, item }: { title: string; orders: MarketOrder[]; item: string }) {
  const [copied, setCopied] = useState<string>();
  return (
    <div>
      <h4>{title}</h4>
      {orders.length === 0 && <p className="muted small">No online orders.</p>}
      <table className="table">
        <tbody>
          {orders.map((o) => (
            <tr key={o.id}>
              <td className="plat">{o.platinum}p</td>
              <td className="muted small">×{o.quantity}{o.rank != null && ` · R${o.rank}`}</td>
              <td><span className={`dot ${o.user.status}`} />{o.user.ingameName} <span className="muted small">({o.user.reputation})</span></td>
              <td className="r">
                <button className="ghost" onClick={async () => { await copy(whisper(o, item)); setCopied(o.id); setTimeout(() => setCopied(undefined), 1500); }}>
                  {copied === o.id ? "Copied!" : "Copy /w"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** How many of an item you own, from the inventory (null if unknown). */
function useOwned(item: MarketItem) {
  const { snap } = useInventory();
  return useMemo(() => {
    const d = snap?.data, ref = item.gameRef;
    if (!d || !ref) return null;
    let n = 0;
    for (const list of [d.misc, d.recipes, d.rawMods, d.consumables]) for (const [u, c] of list) if (u === ref || u.replace(/(Bronze|Silver|Gold|Platinum)$/, "") === ref) n += c;
    for (const [u] of d.mods) if (u === ref) n += 1;
    return n;
  }, [snap, item]);
}

function PostOrder({ item, rank, subtype, low, high, mine, onPosted }: {
  item: MarketItem; rank: number; subtype: string; low?: number; high?: number; mine: MyOrder[]; onPosted: () => void;
}) {
  const [type, setType] = useState<"sell" | "buy">("sell");
  const [platinum, setPlatinum] = useState<number | "">("");
  const [quantity, setQuantity] = useState(1);
  const [perTrade, setPerTrade] = useState(1);
  const [visible, setVisible] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const existing = mine.find((o) => o.type === type && (o.rank == null || o.rank === rank) && (!o.subtype || !subtype || o.subtype === subtype));
  const suggest = type === "sell" ? (low != null ? Math.max(1, low - 1) : undefined) : (high != null ? high + 1 : undefined);

  async function post() {
    if (platinum === "") return;
    setBusy(true); setMsg(undefined);
    try {
      await local("POST", "/local/wfm/order", { itemId: item.id, type, platinum, quantity, visible, ...orderExtras(item, { rank, subtype, perTrade }) });
      setMsg({ ok: true, text: `${type === "sell" ? "Sell" : "Buy"} order posted: ${quantity}× ${name(item)} for ${platinum}p.` });
      setPlatinum("");
      onPosted();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally { setBusy(false); }
  }

  return (
    <div className="post-order">
      <div className="form">
        <div className="field"><label>Your order</label>
          <div className="seg">
            <button className={type === "sell" ? "on" : ""} onClick={() => setType("sell")}>Sell</button>
            <button className={type === "buy" ? "on" : ""} onClick={() => setType("buy")}>Buy</button>
          </div></div>
        {existing ? (
          <div className="row grow">
            <span>You already {type} this for <b className="plat">{existing.platinum}p</b>{existing.visible ? "" : " (hidden)"}.</span>
            <button onClick={() => openOrders(name(item))}>Edit it in My orders</button>
          </div>
        ) : (
          <>
            <div className="field small-field"><label>Price (p)</label>
              <input type="number" min={1} value={platinum} placeholder={suggest != null ? String(suggest) : ""} onChange={(e) => setPlatinum(e.target.value === "" ? "" : Math.max(1, Number(e.target.value)))} /></div>
            <div className="field small-field"><label>Quantity</label>
              <input type="number" min={1} value={quantity} onChange={(e) => { setQuantity(Math.max(1, Number(e.target.value) || 1)); setPerTrade(1); }} /></div>
            {item.bulkTradable && <div className="field small-field"><label>Per trade</label>
              <select value={perTrade} onChange={(e) => setPerTrade(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].filter((n) => quantity % n === 0).map((n) => <option key={n}>{n}</option>)}</select></div>}
            <div className="field"><label>Visible</label><div className="field-line"><Switch on={visible} onChange={setVisible} label="Show this order to other players" /></div></div>
            <div className="actions">
              {suggest != null && platinum !== suggest && <button onClick={() => setPlatinum(suggest)}>Use {suggest}p</button>}
              <button className="primary" disabled={busy || platinum === ""} onClick={post}>{busy ? "Posting…" : `Post ${type} order`}</button>
            </div>
          </>
        )}
      </div>
      {msg && <p className={msg.ok ? "pos small" : "error"}>{msg.text}</p>}
    </div>
  );
}

function ItemPanel({ item, target, mine, canPost, onPosted, watched, onWatch }: {
  item: MarketItem; target: PriceTarget; mine: MyOrder[]; canPost: boolean; onPosted: () => void; watched: boolean; onWatch: () => void;
}) {
  const ranked = item.maxRank != null;
  const [rank, setRank] = useState(Math.min(target.rank, item.maxRank ?? 0));
  const [subtype, setSubtype] = useState(target.subtype && item.subtypes?.includes(target.subtype) ? target.subtype : item.subtypes?.[0] ?? "");
  const top = useAsync(() => getTopOrders(item.slug, ranked ? rank : null), [item.slug, rank]);
  const owned = useOwned(item);
  const bySub = (xs: MarketOrder[]) => (subtype ? xs.filter((o) => !o.subtype || o.subtype === subtype) : xs);
  const sell = bySub(top.data?.sell ?? []), buy = bySub(top.data?.buy ?? []);
  const low = sell[0]?.platinum, high = buy[0]?.platinum, typical = median(sell.slice(0, 5).map((o) => o.platinum));

  return (
    <section className="card wide">
      <header className="card-head item-head">
        <div className="row">
          {item.i18n.en.thumb && <img className="thumb" src={MARKET_ASSETS + item.i18n.en.thumb} alt="" />}
          <div>
            <h3>{name(item)}</h3>
            <div className="muted small">
              {[item.vaulted && "Vaulted", item.ducats && `${item.ducats} ducats`, owned != null && `you own ${owned}`].filter(Boolean).map((x) => <span key={String(x)}>{x} · </span>)}
              <a href={`https://warframe.market/items/${item.slug}`} target="_blank" rel="noreferrer">open on warframe.market</a>
            </div>
          </div>
        </div>
        <div className="row">
          {ranked && <label className="inline">Rank <select value={rank} onChange={(e) => setRank(Number(e.target.value))}>{Array.from({ length: item.maxRank! + 1 }, (_, i) => <option key={i} value={i}>{i}</option>)}</select></label>}
          {!!item.subtypes?.length && <label className="inline">Type <select value={subtype} onChange={(e) => setSubtype(e.target.value)}>{item.subtypes.map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}</select></label>}
          <button onClick={onWatch}>{watched ? "★ Watching" : "☆ Watch"}</button>
        </div>
      </header>
      {top.error && <p className="error">{top.error}</p>}
      <div className={`stats${top.loading ? " loading" : ""}`}>
        <div><div className="muted small">Lowest sell</div><div className="big plat">{low != null ? `${low}p` : "—"}</div></div>
        <div><div className="muted small">Typical (median of 5)</div><div className="big">{typical != null ? `${typical}p` : "—"}</div></div>
        <div><div className="muted small">Highest buy</div><div className="big">{high != null ? `${high}p` : "—"}</div></div>
        {item.ducats && typical ? <div><div className="muted small">Ducats per plat</div><div className="big">{(item.ducats / typical).toFixed(1)}</div></div> : null}
      </div>
      {canPost
        ? <PostOrder key={`${rank}${subtype}`} item={item} rank={rank} subtype={subtype} low={low} high={high} mine={mine.filter((o) => o.itemId === item.id)} onPosted={onPosted} />
        : <p className="muted small">Sign in under Settings to post your own order.</p>}
      {top.data ? (
        <div className={`two${top.loading ? " loading" : ""}`}>
          <Offers title="Buy from (sellers)" orders={sell} item={name(item)} />
          <Offers title="Sell to (buyers)" orders={buy} item={name(item)} />
        </div>
      ) : top.loading && <p className="muted">Loading orders…</p>}
      <p className="muted small">“Copy /w” copies a whisper to paste in game chat. Only online players are shown.</p>
    </section>
  );
}

export default function Prices({ items, mine, canPost, onPosted }: { items: MarketItem[]; mine: MyOrder[]; canPost: boolean; onPosted: () => void }) {
  const now = useNow(10e3);
  const bySlug = useMemo(() => new Map(items.map((i) => [i.slug, i])), [items]);
  const [target, setTarget] = useState<PriceTarget | undefined>(() => getStored<PriceTarget | null>("priceTarget") ?? undefined);
  useEffect(() => { if (getStored("priceTarget")) setStored("priceTarget", null); }, []);
  const [watch, setWatch] = useStored<string[]>("priceWatch", []);
  const [rows, setRows] = useState<Record<string, WatchRow>>({});
  const [refreshing, setRefreshing] = useState(false);
  const pick = (slug: string) => setTarget({ slug, rank: 0, subtype: null });

  const refreshWatch = useCallback(async (slugs: string[]) => {
    setRefreshing(true);
    for (const s of slugs) {
      try {
        const o = await getTopOrders(s);
        setRows((r) => ({ ...r, [s]: { slug: s, sell: o.sell[0]?.platinum, buy: o.buy[0]?.platinum, at: Date.now() } }));
      } catch (e) {
        setRows((r) => ({ ...r, [s]: { slug: s, error: (e as Error).message, at: Date.now() } }));
      }
    }
    setRefreshing(false);
  }, []);

  // Load watchlist prices once the list is known.
  const watchKey = watch.join(",");
  useEffect(() => {
    const missing = watch.filter((s) => !rows[s]);
    if (missing.length) refreshWatch(missing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchKey]);

  const item = target ? bySlug.get(target.slug) : undefined;
  const watched = !!item && watch.includes(item.slug);
  return (
    <>
      <ItemSearch
        items={items} getName={name} getKey={(i) => i.slug} onPick={(i) => pick(i.slug)} autoFocus={!target}
        placeholder="Search any tradable item to see its price, buy it or sell it…"
        renderHint={(i) => (i.ducats ? `${i.ducats} ducats` : i.tags?.includes("set") ? "set" : "")}
      />
      {item && target && (
        <ItemPanel key={`${target.slug}${target.rank}${target.subtype}`} item={item} target={target} mine={mine} canPost={canPost} onPosted={onPosted}
          watched={watched} onWatch={() => setWatch(watched ? watch.filter((s) => s !== item.slug) : [...watch, item.slug])} />
      )}
      <section className="card wide">
        <header className="card-head">
          <h3>Watchlist</h3>
          {watch.length > 0 && <button className="ghost" disabled={refreshing} onClick={() => refreshWatch(watch)}>{refreshing ? "Refreshing…" : "Refresh all"}</button>}
        </header>
        {!watch.length && <p className="muted">Click ☆ Watch on an item to keep its price here.</p>}
        <table className="table">
          <tbody>
            {watch.map((s) => {
              const r = rows[s], it = bySlug.get(s);
              return (
                <tr key={s} className="click" onClick={() => pick(s)}>
                  <td>{it ? name(it) : s}</td>
                  <td className="r"><span className="muted small">sell </span><b className="plat">{r?.sell ?? "…"}p</b></td>
                  <td className="r"><span className="muted small">buy </span>{r?.buy != null ? `${r.buy}p` : "—"}</td>
                  <td className="r muted small">{r?.error ?? (r?.at ? fmtAgo(r.at, now) : "")}</td>
                  <td className="r"><button className="ghost" aria-label="Stop watching" onClick={(e) => { e.stopPropagation(); setWatch(watch.filter((x) => x !== s)); }}>✕</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
