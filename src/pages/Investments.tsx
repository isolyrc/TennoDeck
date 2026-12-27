import { useState } from "react";
import ItemSearch from "../components/ItemSearch";
import { addHolding, checkHolding, defaultTarget, gain, HOLD_KEY, patchHolding, profit, reached, recentBuys, removeHolding, sellHolding, SOLD_KEY, totals, type Holding, type Sold } from "../lib/holdings";
import { getNames, useInventory } from "../lib/inventory";
import type { MarketItem } from "../lib/market";
import { usePlat } from "../lib/plat";
import { useOwnedRivens, type OwnedRiven, type RawRiven } from "../lib/rivens";
import { useStored } from "../lib/store";
import { fmtAgo, titleCase, useAsync, useNow } from "../lib/util";

const n = (x: number) => x.toLocaleString(undefined, { maximumFractionDigits: 1 });
const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${n(Math.abs(x))}`;
const pct = (x: number | null) => (x == null ? "" : `${signed(Math.round(x))}%`);
const tone = (x: number | null) => (x == null || x === 0 ? "" : x > 0 ? "pos" : "neg");
const rankText = (r: number | string | undefined) => (r == null ? "" : typeof r === "number" ? `rank ${r}` : titleCase(r));

/** A number that is saved when you leave the box or press Enter. */
function Num({ value, onSave, label, min = 0, empty }: { value: number | null; onSave: (v: number | null) => void; label: string; min?: number; empty?: string }) {
  const [draft, setDraft] = useState<string>();
  const save = () => {
    if (draft === undefined) return;
    const v = Number(draft);
    if (draft.trim() === "") { if (empty) onSave(null); } else if (Number.isFinite(v) && v >= min) onSave(v);
    setDraft(undefined);
  };
  return <input className="num" type="number" min={min} step="any" aria-label={label} placeholder={empty} value={draft ?? value ?? ""} onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); }} />;
}

interface Pick { item?: MarketItem; riven?: OwnedRiven; rank?: number | string; qty?: number; buy?: number }
const rivenLabel = (r: OwnedRiven) => `${r.weaponName} ${r.name ?? "Riven"}`;

function AddForm({ items, rivens, pick, setPick }: { items: MarketItem[]; rivens: OwnedRiven[]; pick: Pick | undefined; setPick: (p: Pick | undefined) => void }) {
  const [kind, setKind] = useState<"item" | "riven">("item");
  const [target, setTarget] = useState<string>(); // undefined: follows the price paid
  const it = pick?.item, rv = pick?.riven, buy = pick?.buy, qty = rv ? 1 : pick?.qty ?? 1;
  const goal = target ?? (buy != null && buy > 0 ? String(defaultTarget(buy)) : "");
  const clear = () => { setPick(undefined); setTarget(undefined); };
  const ready = (it || rv) && buy != null && buy >= 0 && qty >= 1;
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    addHolding({
      name: it ? it.i18n.en.name : rivenLabel(rv!), qty, buy: buy!, target: goal.trim() === "" ? null : Number(goal),
      ...(it ? { slug: it.slug, ...(pick!.rank != null && { rank: pick!.rank }) } : { riven: rv!.key }),
    });
    clear();
  }
  const choose = (item: MarketItem) => setPick({ item, rank: item.maxRank != null ? 0 : item.subtypes?.[0] });
  return (
    <form className="form" onSubmit={submit}>
      <div className="field grow">
        <label>What you bought</label>
        {it || rv ? (
          <div className="picked"><b>{it ? it.i18n.en.name : rivenLabel(rv!)}</b><button type="button" className="ghost" onClick={clear}>change</button></div>
        ) : (
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <span className="seg small"><button type="button" className={kind === "item" ? "on" : ""} onClick={() => setKind("item")}>Item</button><button type="button" className={kind === "riven" ? "on" : ""} onClick={() => setKind("riven")}>Riven</button></span>
            <div style={{ flex: 1 }}>
              {kind === "item"
                ? <ItemSearch key="i" items={items} getName={(x) => x.i18n.en.name} getKey={(x) => x.id} onPick={choose} placeholder="Search item…" />
                : <ItemSearch key="r" items={rivens} getName={rivenLabel} getKey={(x) => x.key} onPick={(riven) => setPick({ riven })} placeholder={rivens.length ? "Search your rivens…" : "Read your inventory first"} renderHint={(x) => `${x.rerolls} rolls`} />}
            </div>
          </div>
        )}
      </div>
      {it?.maxRank != null && <div className="field small-field"><label>Rank</label>
        <select value={pick!.rank} onChange={(e) => setPick({ ...pick, rank: Number(e.target.value) })}>{Array.from({ length: it.maxRank + 1 }, (_, i) => <option key={i} value={i}>{i}</option>)}</select></div>}
      {it && it.maxRank == null && !!it.subtypes?.length && <div className="field small-field"><label>Type</label>
        <select value={pick!.rank} onChange={(e) => setPick({ ...pick, rank: e.target.value })}>{it.subtypes.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</select></div>}
      {it && <div className="field small-field"><label>Quantity</label><input type="number" min={1} value={pick!.qty ?? 1} onChange={(e) => setPick({ ...pick, qty: Math.max(1, Math.round(Number(e.target.value)) || 1) })} /></div>}
      {(it || rv) && <>
        <div className="field small-field"><label>Paid each (p)</label><input type="number" min={0} step="any" autoFocus value={buy ?? ""} onChange={(e) => setPick({ ...pick, buy: e.target.value === "" ? undefined : Number(e.target.value) })} /></div>
        <div className="field small-field"><label title="Starts at 60% profit. Leave empty for no alert.">Alert at (p)</label><input type="number" min={0} step="any" placeholder="none" value={goal} onChange={(e) => setTarget(e.target.value)} /></div>
        <button className="primary" disabled={!ready}>Add</button>
      </>}
    </form>
  );
}

function Row({ h, now }: { h: Holding; now: number }) {
  const [selling, setSelling] = useState<{ qty: string; price: string }>();
  const [busy, setBusy] = useState(false);
  const p = profit(h), hit = reached(h);
  const save = (x: Partial<Holding>) => patchHolding(h.id, { ...x, alerted: false });
  const q = Math.round(Number(selling?.qty)), price = Number(selling?.price), ok = !!selling && selling.price.trim() !== "" && q >= 1 && q <= h.qty && price >= 0;
  return (
    <>
      <tr className={hit ? "hit" : ""}>
        <td><b>{h.name}</b>{" "}{h.rank != null && <span className="tag">{rankText(h.rank)}</span>}{h.riven && <span className="tag">riven</span>}{hit && <span className="tag hit">reached your price</span>}
          <div className="muted small">added {new Date(h.at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</div></td>
        <td>{h.riven ? 1 : <Num label="Quantity" min={1} value={h.qty} onSave={(v) => patchHolding(h.id, { qty: Math.round(v!) })} />}</td>
        <td><Num label="Paid each" value={h.buy} onSave={(v) => patchHolding(h.id, { buy: v! })} /></td>
        <td className="r">
          {h.price != null ? <b className="plat">{n(h.price)}p</b> : <span className="muted small">{h.checked ? (h.riven ? "nothing similar listed" : "none sold this week") : "checking…"}</span>}
          {h.error ? <div className="error small">{h.error}</div> : h.checked && <div className="muted small">{!!h.sold7 && <div>{h.sold7} sold this week</div>}{fmtAgo(h.checked, now)}</div>}
        </td>
        <td className={`r ${tone(p)}`}>{p != null && <><b>{signed(p)}p</b><div className="small">{pct(gain(h))}</div></>}</td>
        <td><Num label="Alert at" empty="none" value={h.target} onSave={(v) => save({ target: v })} /></td>
        <td className="r"><div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
          <button className="ghost" disabled={busy} aria-label="Check price now" title="Check the price now" onClick={async () => { setBusy(true); await checkHolding(h.id); setBusy(false); }}>↻</button>
          <button className="ghost" onClick={() => setSelling(selling ? undefined : { qty: String(h.qty), price: h.price != null ? String(Math.round(h.price)) : "" })}>Sold</button>
          <button className="ghost danger" aria-label="Remove" title="Remove without recording a sale" onClick={() => { if (confirm(`Remove ${h.name} from your investments?`)) removeHolding(h.id); }}>✕</button>
        </div></td>
      </tr>
      {selling && <tr className="sub"><td colSpan={7}>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (ok) sellHolding(h, q, price); setSelling(undefined); }}>
          <label className="inline">Sold <input className="num" type="number" min={1} max={h.qty} value={selling.qty} onChange={(e) => setSelling({ ...selling, qty: e.target.value })} /></label>
          <label className="inline">for <input className="num" type="number" min={0} step="any" autoFocus value={selling.price} onChange={(e) => setSelling({ ...selling, price: e.target.value })} /> p each</label>
          {ok && <span className={tone(price - h.buy)}>{signed((price - h.buy) * q)}p</span>}
          <button className="primary" disabled={!ok}>Save sale</button>
          <button type="button" className="ghost" onClick={() => setSelling(undefined)}>Cancel</button>
        </form>
      </td></tr>}
    </>
  );
}

/** Market > Investments. */
export default function Investments({ items }: { items: MarketItem[] }) {
  const now = useNow(30e3);
  const [list] = useStored<Holding[]>(HOLD_KEY, []);
  const [sold, setSold] = useStored<Sold[]>(SOLD_KEY, []);
  const [pick, setPick] = useState<Pick>();
  const trades = usePlat();
  const { snap } = useInventory();
  const names = useAsync(getNames, []);
  const { list: rivens } = useOwnedRivens(snap?.data?.rivens as RawRiven[] | undefined, names.data);

  const t = totals(list), made = sold.reduce((s, x) => s + (x.sold - x.buy) * x.qty, 0);
  const view = [...list].sort((a, b) => Number(reached(b)) - Number(reached(a)) || (gain(b) ?? -1e9) - (gain(a) ?? -1e9));
  const byName = new Map(items.map((i) => [i.i18n.en.name.toLowerCase(), i]));
  const buys = recentBuys(trades ?? [], now).flatMap((b) => { const item = byName.get(b.name.toLowerCase()); return item && !list.some((h) => h.slug === item.slug) ? [{ ...b, item }] : []; }).slice(0, 5);

  return (
    <>
      <section className="card wide">
        <header className="card-head"><h3>Investments</h3></header>
        {list.length + sold.length > 0 && <div className="stats">
          <div><div className="muted small">Paid</div><div className="big">{n(t.paid)}p</div></div>
          <div><div className="muted small">Worth now</div><div className="big">{n(t.worth)}p</div></div>
          <div><div className="muted small">Profit if sold now</div><div className={`big ${tone(t.profit)}`}>{signed(t.profit)}p {t.pct != null && <span className="small">{pct(t.pct)}</span>}</div></div>
          {sold.length > 0 && <div><div className="muted small">Already made</div><div className={`big ${tone(made)}`}>{signed(made)}p</div></div>}
        </div>}
        {t.unpriced > 0 && <p className="muted small">{t.unpriced} without a price {t.unpriced > 1 ? "are" : "is"} left out of these totals.</p>}
        <AddForm items={items} rivens={(rivens ?? []).filter((r) => !r.veiled && r.weapon && !list.some((h) => h.riven === r.key))} pick={pick} setPick={setPick} />
        {!pick && buys.length > 0 && <p className="small row"><span className="muted">Bought lately:</span>{buys.map((b) => (
          <button key={b.at} className="ghost" title={`${new Date(b.at).toLocaleDateString()}: click to fill in the form`}
            onClick={() => setPick({ item: b.item, rank: b.item.maxRank != null ? b.rank ?? 0 : b.item.subtypes?.[0], qty: b.qty, buy: b.buy })}>{b.qty > 1 ? `${b.qty}× ` : ""}{b.name} · {n(b.buy)}p</button>))}</p>}
        <details className="muted small help"><summary>How prices and alerts work</summary>
          "Now" is what copies really sold for on warframe.market in the last two days, or the last week when few sold, so it is usually below the asking prices you see there. For a riven it is the ≈ value from My rivens.
          Items are checked every 6 hours and rivens once a day, while Tenno Deck is open or in the tray. You get one notification when something reaches your price, and another only if it drops below and climbs back.
          Baro's items cost ducats and credits: enter the platinum the ducats would have sold for, or 0.
        </details>
      </section>

      {view.length > 0 ? (
        <section className="card wide flush" style={{ overflowX: "auto" }}><table className="table invest">
          <thead><tr><th>Item</th><th>Quantity</th><th>Paid each</th><th className="r">Now each</th><th className="r">Profit</th><th>Alert at</th><th /></tr></thead>
          <tbody>{view.map((h) => <Row key={h.id} h={h} now={now} />)}</tbody>
        </table></section>
      ) : <p className="muted">Nothing here yet. Add something you bought to sell later, like a Primed mod from Baro or a set about to be vaulted.</p>}

      {sold.length > 0 && <section className="card wide flush"><table className="table">
        <thead><tr><th>Sold</th><th>When</th><th className="r">Quantity</th><th className="r">Paid each</th><th className="r">Sold for</th><th className="r">Profit</th><th /></tr></thead>
        <tbody>{[...sold].reverse().map((x) => (
          <tr key={x.id}><td>{x.name}{x.rank != null && <span className="tag">{rankText(x.rank)}</span>}</td><td className="small muted">{new Date(x.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</td>
            <td className="r">{x.qty}</td><td className="r">{n(x.buy)}p</td><td className="r">{n(x.sold)}p</td><td className={`r ${tone(x.sold - x.buy)}`}>{signed((x.sold - x.buy) * x.qty)}p</td>
            <td className="r"><button className="ghost danger" aria-label="Remove this sale" title="Remove this sale" onClick={() => { if (confirm(`Remove this sale of ${x.name}?`)) setSold((l) => l.filter((y) => y.id !== x.id)); }}>✕</button></td></tr>))}</tbody>
      </table></section>}
    </>
  );
}
