import { Fragment, useMemo, useState } from "react";
import ItemSearch from "../components/ItemSearch";
import { MyAuctions, SellForm } from "../components/RivenSell";
import { auctionFor, cantSell, useMyAuctions } from "../lib/auctions";
import {
  auctionPrice, dispositionDots, getRivenAttributes, getRivenWeapons, searchRivens,
  type Auction, type RivenAttribute, type RivenWeapon,
} from "../lib/market";
import { getNames, useInventory } from "../lib/inventory";
import RivenCycle from "./RivenCycle";
import NeedInventory from "../components/Empty";
import { badNegative, cachedSimilar, checkSimilar, findSimilar, floorOf, fmtStat, gradeClass, matchText, overall, pricesToLoad, rivenValue, statName, useOwnedRivens, usePriceScan, type OwnedRiven, type RawRiven } from "../lib/rivens";
import { exportRivens, POLARITY, saveText, type ExportFormat } from "../lib/rivenExport";
import { useFloor } from "../lib/plat";
import { ACTIONS, actionLabel, actionOf, ownTag, setTag, suggest, TAG_KEY, type RivenAction } from "../lib/rivenTags";
import { checkWatch, CHECK_EVERY_MIN, WATCH_KEY, type RivenWatch } from "../lib/rivenWatch";
import { useStored } from "../lib/store";
import { about, copy, fmtAgo, MARKET_ASSETS, titleCase, useAsync, useNow } from "../lib/util";

const wName = (w: RivenWeapon) => w.i18n.en.name;

function Dots({ d }: { d: number }) {
  const n = dispositionDots(d);
  return <span className="dots" title={`Disposition ${d}`}>{"●".repeat(n)}<span className="off">{"●".repeat(5 - n)}</span></span>;
}

function fmtAttr(a: Auction["item"]["attributes"][number], attr?: RivenAttribute) {
  const unit = attr?.unit;
  const v = unit === "multiply" ? `x${a.value.toFixed(2)}` : `${a.value > 0 ? "+" : ""}${a.value}${unit === "percent" ? "%" : unit === "seconds" ? "s" : ""}`;
  return `${v} ${attr?.i18n.en.name ?? titleCase(a.url_name)}`;
}

function AuctionTable({ list, attrs, weapon, fresh }: { list: Auction[]; attrs: Map<string, RivenAttribute>; weapon: string; fresh?: string[] }) {
  const [copied, setCopied] = useState<string>();
  const now = useNow(30e3);
  if (!list.length) return <p className="muted">No listings match.</p>;
  return (
    <table className="table rivens">
      <thead><tr><th>Riven</th><th>Stats</th><th className="r">Price</th><th>Info</th><th>Seller</th><th /></tr></thead>
      <tbody>
        {list.map((a) => (
          <tr key={a.id} className={fresh?.includes(a.id) ? "fresh" : ""}>
            <td><b>{titleCase(weapon)} {titleCase(a.item.name)}</b>{fresh?.includes(a.id) && <span className="tag sp">new</span>}</td>
            <td className="small">
              {a.item.attributes.map((x) => (
                <div key={x.url_name} className={x.positive ? "pos" : "neg"}>{fmtAttr(x, attrs.get(x.url_name))}</div>
              ))}
            </td>
            <td className="r plat">
              {auctionPrice(a)}p
              {!a.is_direct_sell && <div className="muted small">{a.top_bid ? `bid ${a.top_bid}p` : `start ${a.starting_price}p`}</div>}
            </td>
            <td className="small muted">MR {a.item.mastery_level} · {a.item.re_rolls} rolls<br />{titleCase(a.item.polarity)} · {fmtAgo(Date.parse(a.updated), now)}</td>
            <td className="small"><span className={`dot ${a.owner.status}`} />{a.owner.ingame_name}<div className="muted">rep {a.owner.reputation}</div></td>
            <td className="r">
              <div className="col">
                <a className="btn ghost" href={`https://warframe.market/auction/${a.id}`} target="_blank" rel="noreferrer">Open</a>
                <button className="ghost" onClick={async () => {
                  await copy(`/w ${a.owner.ingame_name} Hi! I'm interested in your ${titleCase(weapon)} ${titleCase(a.item.name)} riven for ${auctionPrice(a)}p. (warframe.market)`);
                  setCopied(a.id); setTimeout(() => setCopied(undefined), 1500);
                }}>{copied === a.id ? "Copied!" : "Copy /w"}</button>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Rivens() {
  const now = useNow(15e3);
  const weapons = useAsync(getRivenWeapons, []);
  const attrsQ = useAsync(getRivenAttributes, []);
  const attrs = useMemo(() => new Map((attrsQ.data || []).map((a) => [a.slug, a])), [attrsQ.data]);
  const wBySlug = useMemo(() => new Map((weapons.data || []).map((w) => [w.slug, w])), [weapons.data]);

  const [weapon, setWeapon] = useState<string>();
  const [positive, setPositive] = useState<string[]>([]);
  const [negative, setNegative] = useState("");
  const [maxPrice, setMaxPrice] = useState<number | "">("");
  const [onlineOnly, setOnlineOnly] = useState(true);
  const [result, setResult] = useState<{ list: Auction[]; error?: string; loading: boolean }>({ list: [], loading: false });
  const [watches, setWatches] = useStored<RivenWatch[]>(WATCH_KEY, []);
  const [openWatch, setOpenWatch] = useState<string>();
  const [watchList, setWatchList] = useState<Record<string, Auction[]>>({});
  const [notif, setNotif] = useState(typeof Notification !== "undefined" ? Notification.permission : "denied");

  const [view, setView] = useStored<"mine" | "selling" | "find" | "cycle">("rivenView", "mine");
  const freshCount = watches.reduce((n, x) => n + x.fresh.length, 0);
  const shown = ["selling", "find", "cycle"].includes(view) ? view : (view as string) === "watch" ? "find" : "mine";
  const w = weapon ? wBySlug.get(weapon) : undefined;
  const allowed = (a: RivenAttribute) => !w || !a.exclusiveTo?.length || a.exclusiveTo.includes(w.rivenType);
  const posOptions = (attrsQ.data || []).filter((a) => allowed(a) && !a.negativeOnly);
  const negOptions = (attrsQ.data || []).filter((a) => allowed(a) && !a.positiveOnly);

  const filtered = result.list.filter((a) => (maxPrice === "" || auctionPrice(a) <= maxPrice) && (!onlineOnly || a.owner.status !== "offline"));

  async function search() {
    if (!weapon) return;
    setResult((r) => ({ ...r, loading: true, error: undefined }));
    try {
      setResult({ list: await searchRivens({ weapon, positive, negative }), loading: false });
    } catch (e) {
      setResult({ list: [], loading: false, error: (e as Error).message });
    }
  }

  function addWatch() {
    if (!weapon || maxPrice === "") return;
    const nw: RivenWatch = { id: crypto.randomUUID(), weapon, positive, negative, maxPrice, onlineOnly, seen: [], fresh: [] };
    setWatches([...watches, nw]);
    checkWatch(nw, false).catch(() => {});
  }

  async function toggleWatch(id: string) {
    if (openWatch === id) return setOpenWatch(undefined);
    setOpenWatch(id);
    const wt = watches.find((x) => x.id === id);
    if (!wt) return;
    try {
      const list = await checkWatch(wt, false);
      setWatchList((m) => ({ ...m, [id]: list }));
    } catch { /* error is stored on the watch */ }
  }

  return (
    <div className="page">
      <div className="page-head"><h2>Rivens</h2></div>
      {(weapons.error || attrsQ.error) && <p className="error">{weapons.error || attrsQ.error}</p>}
      <div className="tabs">
        {([["mine", "My rivens"], ["selling", "Selling"], ["find", "Find & watch"], ["cycle", "Cycling"]] as const).map(([id, label]) => (
          <button key={id} className={shown === id ? "on" : ""} onClick={() => setView(id)}>{label}{id === "find" && freshCount > 0 && <span className="count new">{freshCount} new</span>}</button>
        ))}
      </div>
      {shown === "mine" && <MyRivens />}
      {shown === "selling" && <MyAuctions weapons={wBySlug} attrs={attrs} />}
      {shown === "cycle" && <RivenCycle />}

      {shown === "find" && <section className="card wide">
        <div className="form">
          <div className="field grow">
            <label>Weapon</label>
            {w ? (
              <div className="picked">
                {w.i18n.en.thumb && <img className="thumb sm" src={MARKET_ASSETS + w.i18n.en.thumb} alt="" />}
                <b>{wName(w)}</b> <Dots d={w.disposition} /> <span className="muted small">{w.rivenType}</span>
                <button className="ghost" onClick={() => { setWeapon(undefined); setResult({ list: [], loading: false }); }}>change</button>
              </div>
            ) : (
              <ItemSearch items={weapons.data || []} getName={wName} getKey={(x) => x.slug} onPick={(x) => setWeapon(x.slug)}
                placeholder={weapons.loading ? "Loading weapons…" : "Search weapon…"} renderHint={(x) => <Dots d={x.disposition} />} autoFocus />
            )}
          </div>
          {[0, 1, 2].map((i) => (
            <div className="field" key={i}>
              <label>Positive {i + 1}</label>
              <select value={positive[i] ?? ""} onChange={(e) => {
                const p = [...positive]; p[i] = e.target.value; setPositive(p.filter(Boolean));
              }}>
                <option value="">Any</option>
                {posOptions.map((a) => <option key={a.slug} value={a.slug}>{a.i18n.en.name}</option>)}
              </select>
            </div>
          ))}
          <div className="field">
            <label>Negative</label>
            <select value={negative} onChange={(e) => setNegative(e.target.value)}>
              <option value="">Any</option>
              <option value="none">No negative</option>
              {negOptions.map((a) => <option key={a.slug} value={a.slug}>{a.i18n.en.name}</option>)}
            </select>
          </div>
          <div className="field small-field">
            <label>Max price</label>
            <input type="number" min={0} value={maxPrice} placeholder="any" onChange={(e) => setMaxPrice(e.target.value === "" ? "" : Number(e.target.value))} />
          </div>
          <label className="chk"><input type="checkbox" checked={onlineOnly} onChange={(e) => setOnlineOnly(e.target.checked)} />Online sellers only</label>
          <div className="actions">
            <button className="primary" disabled={!weapon || result.loading} onClick={search}>{result.loading ? "Searching…" : "Search"}</button>
            <button disabled={!weapon || maxPrice === ""} onClick={addWatch} title={maxPrice === "" ? "Set a max price to watch" : ""}>+ Watch this search</button>
          </div>
        </div>
        {result.error && <p className="error">{result.error}</p>}
        {weapon && result.list.length > 0 && (
          <>
            <div className="muted small">{filtered.length} of {result.list.length} listings shown (cheapest first)</div>
            <AuctionTable list={filtered} attrs={attrs} weapon={weapon} />
          </>
        )}
      </section>}

      {shown === "find" && <section className="card wide">
        <header className="card-head">
          <h3>Watched searches</h3>
          <span className="muted small">
            checked every {CHECK_EVERY_MIN} min while Tenno Deck is open ·{" "}
            {notif === "granted" ? "notifications on" : (
              <button className="ghost" onClick={async () => setNotif(await Notification.requestPermission())}>Enable desktop notifications</button>
            )}
          </span>
        </header>
        {!watches.length && <p className="muted">Search for a weapon, set a max price, then click “Watch this search”. New listings under your price get flagged here.</p>}
        {watches.map((wt) => (
          <div key={wt.id} className="watch">
            <div className="watch-row click" onClick={() => toggleWatch(wt.id)}>
              <b>{wBySlug.get(wt.weapon) ? wName(wBySlug.get(wt.weapon)!) : titleCase(wt.weapon)}</b>
              <span className="small">
                {wt.positive.map((p) => attrs.get(p)?.i18n.en.name ?? p).join(" + ") || "any stats"}
                {wt.negative && ` · neg: ${wt.negative === "none" ? "none" : attrs.get(wt.negative)?.i18n.en.name ?? wt.negative}`}
              </span>
              <span className="plat">≤ {wt.maxPrice}p</span>
              {wt.fresh.length > 0 && <span className="tag sp">{wt.fresh.length} new</span>}
              <span className="muted small grow r">{wt.lastError ? <span className="error">{wt.lastError}</span> : wt.lastCheck ? `checked ${fmtAgo(wt.lastCheck, now)}` : "checking…"}</span>
              <button className="ghost" onClick={(e) => { e.stopPropagation(); setWatches(watches.filter((x) => x.id !== wt.id)); }}>✕</button>
            </div>
            {openWatch === wt.id && (
              <div className="watch-body">
                {watchList[wt.id]
                  ? <AuctionTable list={watchList[wt.id]} attrs={attrs} weapon={wt.weapon} fresh={wt.fresh} />
                  : <p className="muted">Loading…</p>}
                {wt.fresh.length > 0 && <button className="ghost" onClick={() => setWatches(watches.map((x) => (x.id === wt.id ? { ...x, fresh: [] } : x)))}>Mark all seen</button>}
              </div>
            )}
          </div>
        ))}
      </section>}
    </div>
  );
}

// ---------------- your own rivens (from the inventory) ----------------
type MySort = "grade" | "weapon" | "price";

/** Copies or saves the rivens shown, as a table for chat, a spreadsheet or JSON. */
function ExportMenu({ list }: { list: OwnedRiven[] }) {
  const [note, setNote] = useState<string>();
  const done = (t: string) => { setNote(t); setTimeout(() => setNote(undefined), 2500); };
  const run = async (f: ExportFormat, save: boolean) => {
    const text = exportRivens(list, f);
    if (save) return saveText(`rivens-${new Date().toISOString().slice(0, 10)}.${f}`, text, f === "csv" ? "text/csv" : f === "json" ? "application/json" : "text/markdown");
    done((await copy(text)) ? `Copied ${list.length} rivens` : "Couldn't copy");
  };
  return (
    <>
      <select value="" disabled={!list.length} title="Exports the rivens shown in the list" onChange={(e) => { const [f, how] = e.target.value.split(":"); run(f as ExportFormat, how === "save"); }}>
        <option value="" disabled>{note ?? `Export ${list.length}…`}</option>
        <option value="md:copy">Copy as table (Markdown)</option>
        <option value="csv:copy">Copy as CSV</option>
        <option value="json:copy">Copy as JSON</option>
        <option value="csv:save">Save CSV file</option>
        <option value="json:save">Save JSON file</option>
      </select>
    </>
  );
}

function MyRivens() {
  const { snap } = useInventory();
  const names = useAsync(getNames, []);
  const raw = snap?.data?.rivens as RawRiven[] | undefined;
  const { list, error } = useOwnedRivens(raw, names.data);
  const attrsQ = useAsync(getRivenAttributes, []);
  const attrs = useMemo(() => new Map((attrsQ.data || []).map((a) => [a.slug, a])), [attrsQ.data]);
  const now = useNow(30e3);
  useStored("myRivenPrices", {}); useStored("rivenFloors", {}); useStored(TAG_KEY, {}); // re-render as prices arrive
  const [q, setQ] = useState("");
  const [sort, setSort] = useStored<MySort>("myRivenSort", "grade");
  const min = useFloor().plat;
  const [only, setOnly] = useState<RivenAction | "none">();
  const [open, setOpen] = useState<string>();
  const [listings, setListings] = useState<Record<string, Auction[] | string>>({});
  const [busy, setBusy] = useState<string>();
  const scan = usePriceScan();
  const auctions = useMyAuctions();
  const [selling, setSelling] = useState<string>();

  if (!snap) return null;
  if (!raw) return (
    <NeedInventory title="Your rivens, graded and priced">See how good every roll is, what similar rivens ask, and whether to sell, reroll, keep or transmute each one. You can search other players' rivens under Find &amp; watch without it.</NeedInventory>
  );

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const act = new Map((list ?? []).map((r) => [r.key, actionOf(r, min)]));
  const matching = (list ?? []).filter((r) => words.every((w) => `${r.weaponName} ${r.stats.map(statName).join(" ")}`.toLowerCase().includes(w)));
  const groups = [...ACTIONS, { id: "none" as const, label: "No tag yet", tip: "Load riven prices to get a suggestion" }]
    .map((a) => { const l = matching.filter((r) => (act.get(r.key) ?? "none") === a.id); return { ...a, count: l.length, plat: l.reduce((n, r) => n + (rivenValue(r)?.plat ?? 0), 0) }; });
  const view = matching.filter((r) => !only || (act.get(r.key) ?? "none") === only)
    .sort((a, b) => {
      if (sort === "weapon") return a.weaponName.localeCompare(b.weaponName);
      if (sort === "price") return (rivenValue(b)?.plat ?? -1) - (rivenValue(a)?.plat ?? -1);
      return (overall(b)?.dev ?? -99) - (overall(a)?.dev ?? -99);
    });

  async function check(r: OwnedRiven, show: boolean) {
    setBusy(r.key);
    try {
      await checkSimilar(r);
      if (show) {
        try {
          const { list: l } = await findSimilar(r);
          setListings((m) => ({ ...m, [r.key]: l }));
        } catch (e) { setListings((m) => ({ ...m, [r.key]: (e as Error).message })); }
      }
    } finally { setBusy(undefined); }
  }

  const toLoad = pricesToLoad(list ?? []).length;
  const total = (list ?? []).reduce((n, r) => n + (rivenValue(r)?.plat ?? 0), 0);
  /** Prices the whole stash, then puts the most valuable first. */
  async function loadAll() {
    if (await scan.start(list ?? [])) setSort("price");
  }

  return (
    <section className="card wide">
      <header className="card-head">
        <h3>My rivens <span className="muted small">({raw.length}){total > 0 && ` · about ${total.toLocaleString()}p${toLoad ? " so far" : ""}`}</span></h3>
        <span className="row">
          <input placeholder="Filter by weapon or stat…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={sort} onChange={(e) => setSort(e.target.value as MySort)}>
            <option value="grade">Best grade first</option>
            <option value="price">Highest price first</option>
            <option value="weapon">Weapon A–Z</option>
          </select>
          {scan.progress
            ? <button className="ghost" onClick={scan.stop}>{scan.progress.paused ? "Waiting a minute · stop" : "Stop"} ({scan.progress.done}/{scan.progress.total})</button>
            : toLoad > 0 && <button className="primary" onClick={loadAll} title="For each riven, looks up similar listings and the weapon's cheapest unrolled riven on warframe.market. It goes slowly because warframe.market limits riven searches. You can use other pages meanwhile. Kept for a day.">
              Load prices ({toLoad}, {about((toLoad / 11) * 60)})
            </button>}
          <ExportMenu list={view} />
        </span>
      </header>
      {error && <p className="error">{error}</p>}
      {scan.error && <p className="error">{scan.error}</p>}
      {auctions.error && <p className="error">Your listings: {auctions.error}</p>}
      {auctions.known && !auctions.signedIn && <p className="muted small">Sign in to warframe.market in Settings to sell rivens from here.</p>}
      <details className="muted small help"><summary>How grades and similar prices work</summary>
        Grades use the usual scale (S, A+ … F): each stat rolls between −10% and +10% of its average, and the game stores exactly where it landed.
        For a negative stat, smaller is better. Every riven has the same disposition (1.2) since DE retired per-weapon dispositions in October 2026. The newest stats don't have a published base yet, so they show a grade only. "Similar" means the same weapon with the same positive and negative stats (any rolls); if fewer than 3 are listed, the same positives with any negative, and then two of the three positives (critical chance, critical damage, multishot and fire rate first).
        The ≈ value is the cheaper end (25th percentile) of what sellers ask for similar rivens, lower if online sellers ask less, or the lowest price when fewer than 5 are listed. Rivens with a ruinous negative (damage, multishot, critical damage, or attack speed on melee), and those with nothing similar listed, get the weapon's cheapest unrolled price. These are still asking prices.
        <br />"What to do" is a suggestion until you pick a tag yourself. <b>Sell as is</b>: worth at least {min}p and at least half again as much as an unrolled one. <b>Kuva target</b>: unrolled ones for the weapon sell for 20p or more, but these stats don't. <b>Hold</b>: looks valuable, but fewer than 3 similar ones are listed. <b>Transmute</b>: worth little on a weapon few people want; transmuting uses up four rivens for a random new one, so keep any you play with. The {min}p comes from "Hide under" in Inventory. Your own tags go away when you reroll the riven, except Kuva target.
      </details>
      {list && <div className="riven-acts small">
        <button className={only ? "" : "on"} onClick={() => setOnly(undefined)}>All {matching.length}</button>
        {groups.filter((g) => g.count || g.id === only).map((g) => (
          <button key={g.id} className={`act-${g.id}${only === g.id ? " on" : ""}`} title={g.tip} onClick={() => setOnly(only === g.id ? undefined : g.id)}>{g.label} {g.count}{g.id === "sell" && g.plat > 0 && <span className="muted"> · {g.plat.toLocaleString()}p</span>}</button>
        ))}
      </div>}
      {!list ? <p className="muted">Loading…</p> : (
        <table className="table myrivens">
          <thead><tr><th>Riven</th><th>What to do</th><th>Stats</th><th>Grade</th><th className="r">Similar on warframe.market</th><th /></tr></thead>
          <tbody>
            {view.map((r) => {
              const o = overall(r), p = cachedSimilar(r), l = listings[r.key];
              const worth = rivenValue(r), mine = auctionFor(r, auctions.data), blocked = cantSell(r), sug = suggest(r, min), own = ownTag(r);
              return (
                <Fragment key={r.key}>
                  <tr>
                    <td>
                      <div className="row" style={{ flexWrap: "nowrap" }}>
                        {r.weapon?.i18n.en.thumb ? <img className="thumb sm" src={MARKET_ASSETS + r.weapon.i18n.en.thumb} alt="" loading="lazy" /> : <div className="thumb sm" />}
                        <div>
                          <b>{r.weaponName} {r.name ?? "Riven"}</b> {r.weapon && <Dots d={r.weapon.disposition} />}
                          {mine && <span className="tag sp">Listed · {mine.buyout_price ?? mine.starting_price}p{mine.visible ? "" : " · hidden"}</span>}
                          <div className="muted small">
                            {[r.veiled ? "veiled" : `rank ${r.rank}`, `${r.rerolls} rolls`, r.mr != null && `MR ${r.mr}`, r.polarity && (POLARITY[r.polarity] ?? r.polarity)].filter(Boolean).join(" · ")}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="riven-act">
                      {!r.veiled && <select className={`act-${own ?? sug?.action ?? "none"}`} aria-label={`What to do with ${r.weaponName} ${r.name ?? "Riven"}`} value={own ?? ""} onChange={(e) => setTag(r, (e.target.value || undefined) as RivenAction | undefined)}>
                        <option value="">{sug ? actionLabel(sug.action) : own ? "Suggest" : "No tag yet"}{own && sug ? " (suggested)" : ""}</option>
                        {ACTIONS.filter((a) => own || a.id !== sug?.action).map((a) => <option key={a.id} value={a.id}>{a.label}{own === a.id ? " (yours)" : ""}</option>)}
                      </select>}
                      <div className="muted small">{own && !sug ? "your tag" : sug ? `${own ? (own === sug.action ? "" : `Suggested: ${actionLabel(sug.action)!.toLowerCase()}. `) : ""}${sug.why}` : r.veiled ? "" : "load its price for a suggestion"}</div>
                    </td>
                    <td>
                      <div className="riven-stats">
                        {r.stats.map((s) => (
                          <Fragment key={s.tag + s.curse}>
                            <span className={s.curse ? "neg" : "pos"}>
                              {fmtStat(s) ?? (s.curse ? "−" : "+")} {statName(s)}
                            </span>
                            <span className={`grade ${gradeClass(s.grade)}`} title={`Roll ${s.dev >= 0 ? "+" : ""}${s.dev.toFixed(1)}% from average`}>{s.grade}</span>
                          </Fragment>
                        ))}
                      </div>
                    </td>
                    <td>{o && <span className={`grade big-grade ${gradeClass(o.grade)}`} title={`Average roll ${o.dev >= 0 ? "+" : ""}${o.dev.toFixed(1)}%`}>{o.grade}</span>}</td>
                    <td className="r">
                      {worth && <div title={worth.from === "similar" ? "The cheaper end of what sellers ask for similar rivens" : "The weapon's cheapest unrolled riven"}>
                        <b className="plat">≈ {worth.plat.toLocaleString()}p</b>
                        {worth.from === "brick" && <div className="muted small">bad negative ({statName(badNegative(r)!)}), so unrolled price</div>}
                      </div>}
                      {p ? (p.error ? <span className="error small">{p.error}</span> : p.count ? (
                        <><div className="muted small">{p.low}p lowest · {p.median}p median · {p.count} listed</div>
                          {p.level > 0 && <div className="muted small" title="Fewer than 3 listings match more closely">{matchText(p)}</div>}
                          {p.exact && <div className="small">{p.exact.count} with the same stats, from {p.exact.low}p</div>}
                          <div className="muted small">{fmtAgo(p.at, now)}</div></>
                      ) : <span className="muted small">none listed · {fmtAgo(p.at, now)}</span>) : <span className="muted small">{r.weapon ? "not checked" : ""}</span>}
                      {floorOf(r.weapon?.slug) != null && <div className="muted small" title={`Cheapest unrolled ${r.weaponName} riven listed`}>unrolled from {floorOf(r.weapon?.slug)}p</div>}
                    </td>
                    <td className="r">
                      {r.weapon && (
                        <div className="col">
                          {auctions.data && !mine && (
                            <button disabled={!!blocked} title={blocked ?? "List this riven on warframe.market"} onClick={() => setSelling(selling === r.key ? undefined : r.key)}>Sell</button>
                          )}
                          <button className="ghost" disabled={busy === r.key} onClick={() => check(r, false)}>{busy === r.key ? "Checking…" : "Check price"}</button>
                          <button className="ghost" onClick={() => {
                            if (open === r.key) return setOpen(undefined);
                            setOpen(r.key);
                            if (!l) check(r, true);
                          }}>{open === r.key ? "Hide listings" : "Show listings"}</button>
                        </div>
                      )}
                    </td>
                  </tr>
                  {selling === r.key && !mine && (
                    <tr className="sub"><td colSpan={6}>
                      <SellForm r={r} onCancel={() => setSelling(undefined)} onDone={() => { setSelling(undefined); auctions.reload(); }} />
                    </td></tr>
                  )}
                  {open === r.key && (
                    <tr className="sub"><td colSpan={6}>
                      {typeof l === "string" ? <p className="error">{l}</p>
                        : !l || busy === r.key ? <p className="muted">Loading…</p>
                        : <AuctionTable list={l} attrs={attrs} weapon={r.weapon!.slug} />}
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      {view.length === 0 && list && <p className="muted">No rivens match.</p>}
    </section>
  );
}
