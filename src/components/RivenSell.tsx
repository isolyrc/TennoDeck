import { useState } from "react";
import { removeAuction, marketValue, saveAuction, sellRiven, useMyAuctions, type AuctionTerms, type MyAuction } from "../lib/auctions";
import type { RivenAttribute, RivenWeapon } from "../lib/market";
import { cachedSimilar, rivenValue, statName, type OwnedRiven } from "../lib/rivens";
import { fmtAgo, MARKET_ASSETS, titleCase, useNow } from "../lib/util";

type Price = number | "";
const toPrice = (v: string): Price => (v === "" ? "" : Math.max(1, Math.round(Number(v))));

/** Form under one of your rivens that lists it on warframe.market. */
export function SellForm({ r, onDone, onCancel }: { r: OwnedRiven; onDone: () => void; onCancel: () => void }) {
  const [values, setValues] = useState(() => r.stats.map((s) => String(marketValue(s) ?? "")));
  const [name, setName] = useState(r.name ?? "");
  const [fixed, setFixed] = useState(true);
  const [price, setPrice] = useState<Price>("");
  const [buyout, setBuyout] = useState<Price>("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const p = cachedSimilar(r), worth = rivenValue(r);
  const nums = values.map(Number);
  const ready = price !== "" && !!name.trim() && values.every((v, i) => v.trim() !== "" && Number.isFinite(nums[i]))
    && (fixed || buyout === "" || buyout >= price);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (price === "") return;
    setBusy(true); setError(undefined);
    try {
      await sellRiven(r, name, nums, { starting_price: price, buyout_price: fixed ? price : buyout === "" ? null : buyout, note });
      onDone();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <form className="sell-form" onSubmit={submit}>
      <p className="muted small">Check the stats against the card in game at rank {r.rank}, and correct any that differ. Buyers see exactly these numbers.</p>
      <div className="form">
        <div className="field"><label>Riven name</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
        {r.stats.map((s, i) => (
          <div className="field" key={s.tag + s.curse}>
            <label className={s.curse ? "neg" : "pos"}>{statName(s)}{s.attr?.unit === "percent" ? " (%)" : s.attr?.unit === "seconds" ? " (s)" : s.attr?.unit === "multiply" ? " (x)" : ""}</label>
            <input type="number" step="any" value={values[i]} onChange={(e) => setValues(values.map((v, j) => (j === i ? e.target.value : v)))} />
          </div>
        ))}
      </div>
      <div className="form">
        <div className="field"><label>Sell as</label>
          <select value={fixed ? "fixed" : "bids"} onChange={(e) => setFixed(e.target.value === "fixed")}>
            <option value="fixed">Fixed price</option><option value="bids">Auction with bids</option>
          </select></div>
        <div className="field small-field"><label>{fixed ? "Price (p)" : "Starts at (p)"}</label>
          <input type="number" min={1} value={price} onChange={(e) => setPrice(toPrice(e.target.value))} autoFocus /></div>
        {!fixed && <div className="field small-field"><label>Buyout (p)</label>
          <input type="number" min={1} value={buyout} placeholder="none" onChange={(e) => setBuyout(toPrice(e.target.value))} /></div>}
        {worth && <button type="button" className="ghost" title="The cheaper end of what sellers ask for similar rivens" onClick={() => setPrice(worth.plat)}>estimate {worth.plat}p</button>}
        {p?.low != null && <button type="button" className="ghost" onClick={() => setPrice(p.low!)}>lowest similar {p.low}p</button>}
        {p?.median != null && <button type="button" className="ghost" onClick={() => setPrice(p.median!)}>median {p.median}p</button>}
        <div className="field grow"><label>Note (optional)</label><input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></div>
        <button className="primary" disabled={busy || !ready}>{busy ? "Listing…" : "List on warframe.market"}</button>
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function fmtValue(v: number, unit?: string) {
  if (unit === "multiply") return `x${v.toFixed(2)}`;
  return `${v > 0 ? "+" : ""}${v}${unit === "percent" ? "%" : unit === "seconds" ? "s" : ""}`;
}

function Row({ a, weapon, attrs, reload }: { a: MyAuction; weapon?: RivenWeapon; attrs: Map<string, RivenAttribute>; reload: () => void }) {
  const now = useNow(30e3);
  const was = { price: a.starting_price as Price, buyout: (a.buyout_price ?? "") as Price, visible: a.visible, note: a.note_raw ?? "" };
  const [d, setD] = useState(was);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const name = `${weapon?.i18n.en.name ?? titleCase(a.item.weapon_url_name)} ${titleCase(a.item.name)}`;
  const dirty = d.price !== was.price || d.visible !== was.visible || d.note !== was.note || (!a.is_direct_sell && d.buyout !== was.buyout);
  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setError(undefined);
    try { await fn(); reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const save = () => {
    if (d.price === "") return;
    const t: AuctionTerms = { starting_price: d.price, buyout_price: a.is_direct_sell ? d.price : d.buyout === "" ? null : d.buyout, note: d.note, minimal_reputation: a.minimal_reputation };
    run(() => saveAuction(a.id, { ...t, visible: d.visible }));
  };
  return (
    <tr className={a.visible ? "" : "dim"}>
      <td>
        <div className="row" style={{ flexWrap: "nowrap" }}>
          {weapon?.i18n.en.thumb && <img className="thumb sm" src={MARKET_ASSETS + weapon.i18n.en.thumb} alt="" />}
          <div><b>{name}</b><div className="muted small">rank {a.item.mod_rank} · {a.item.re_rolls} rolls · MR {a.item.mastery_level} · updated {fmtAgo(Date.parse(a.updated), now)}</div></div>
        </div>
      </td>
      <td className="small">{a.item.attributes.map((x) => (
        <div key={x.url_name} className={x.positive ? "pos" : "neg"}>{fmtValue(x.value, attrs.get(x.url_name)?.unit)} {attrs.get(x.url_name)?.i18n.en.name ?? titleCase(x.url_name)}</div>
      ))}</td>
      <td>
        <input className="num" type="number" min={1} aria-label={a.is_direct_sell ? "Price" : "Starting price"} value={d.price} onChange={(e) => setD({ ...d, price: toPrice(e.target.value) })} />
        {!a.is_direct_sell && <div className="small muted">start · {a.top_bid ? `top bid ${a.top_bid}p` : "no bids"}<br />
          <input className="num" type="number" min={1} aria-label="Buyout" placeholder="none" value={d.buyout} onChange={(e) => setD({ ...d, buyout: toPrice(e.target.value) })} /> buyout</div>}
      </td>
      <td><input value={d.note} maxLength={500} placeholder="none" aria-label="Note" onChange={(e) => setD({ ...d, note: e.target.value })} /></td>
      <td><input type="checkbox" aria-label="Visible" checked={d.visible} onChange={(e) => setD({ ...d, visible: e.target.checked })} /></td>
      <td className="r">
        <div className="col">
          {dirty && <button className="primary" disabled={busy || d.price === ""} onClick={save}>Save</button>}
          <a className="btn ghost" href={`https://warframe.market/auction/${a.id}`} target="_blank" rel="noreferrer">Open</a>
          <button className="ghost" disabled={busy} onClick={() => { if (confirm(`Remove your ${name} listing from warframe.market?`)) run(() => removeAuction(a.id)); }}>Remove</button>
        </div>
        {error && <div className="error small">{error}</div>}
      </td>
    </tr>
  );
}

/** Rivens > Selling: everything you have listed. */
export function MyAuctions({ weapons, attrs }: { weapons: Map<string, RivenWeapon>; attrs: Map<string, RivenAttribute> }) {
  const q = useMyAuctions();
  const list = q.data;
  return (
    <section className="card wide">
      <header className="card-head">
        <h3>Rivens you're selling {list && <span className="muted small">({list.length})</span>}</h3>
        {q.signedIn && <button className="ghost" onClick={q.reload}>Reload</button>}
      </header>
      {q.known && !q.signedIn ? <p className="muted">Sign in to warframe.market in Settings to list rivens.</p> : (
        <>
          <p className="muted small">To add one, open My rivens and click Sell. When you trade the riven in game, its listing is removed for you (you can turn this off in Settings).</p>
          {q.error && <p className="error">{q.error}</p>}
          {!list && q.loading && <p className="muted">Loading…</p>}
          {list && !list.length && <p className="muted">You have no rivens listed.</p>}
          {!!list?.length && (
            <table className="table rivens">
              <thead><tr><th>Riven</th><th>Stats</th><th>Price</th><th>Note</th><th>Visible</th><th /></tr></thead>
              <tbody>{list.map((a) => <Row key={`${a.id}${a.updated}${a.visible}`} a={a} weapon={weapons.get(a.item.weapon_url_name)} attrs={attrs} reload={q.reload} />)}</tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
