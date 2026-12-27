// warframe.market account integration: sign-in (v1, the flow WFM tells third-party apps to use),
// your orders (v2 API) and automatic status over the official WebSocket.
// Your password is sent once to warframe.market and never stored; only the session token is kept.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { bus, gameState } from "./game.mjs";
import { HttpError, marketFetch, UA } from "./market.mjs";
import { wfmItems } from "./relics.mjs";
import { rivenWeapons } from "./rivenCycle.mjs";

const API = "https://api.warframe.market";
const WS_URL = "wss://ws.warframe.market/socket";

let sessionFile = "";
const S = {
  token: null,
  deviceId: null,
  user: null,
  mode: "auto",      // "auto" | "online" | "ingame" | "invisible"
  idle: "online",    // status used in auto mode while the game isn't running
  ws: null,
  wsState: "off",    // off | connecting | ready | error
  serverStatus: null,
  statusKnown: false,
  pending: null,
  lastError: null,
  autoTrade: true,   // update orders after in-game trades
  tradeLog: [],
};
let reconnectTimer = null;
let reconnectDelay = 5e3;

// Electron's main process provides OS-level encryption (Windows DPAPI) for the token.
const codec = () => globalThis.__tennoSecrets;

export const session = () => ({
  loggedIn: !!S.token,
  user: S.user,
  mode: S.mode,
  idle: S.idle,
  wsState: S.wsState,
  status: S.serverStatus,
  desired: S.token ? desired() : null,
  lastError: S.lastError,
  autoTrade: S.autoTrade,
  tradeLog: S.tradeLog,
  game: gameState(),
});
const emit = () => bus.emit("wfm", session());

async function save() {
  const token = S.token && codec() ? { enc: true, value: codec().encrypt(S.token) } : { enc: false, value: S.token };
  await fs.mkdir(path.dirname(sessionFile), { recursive: true });
  await fs.writeFile(sessionFile, JSON.stringify({ token, deviceId: S.deviceId, mode: S.mode, idle: S.idle, autoTrade: S.autoTrade, user: S.user }));
}

export async function initWfm(dataDir) {
  sessionFile = path.join(dataDir, "wfm-session.json");
  try {
    const j = JSON.parse(await fs.readFile(sessionFile, "utf8"));
    S.deviceId = j.deviceId ?? null;
    S.mode = j.mode ?? "auto";
    S.idle = j.idle ?? "online";
    S.autoTrade = j.autoTrade ?? true;
    S.user = j.user ?? null;
    if (j.token?.value) S.token = j.token.enc ? codec()?.decrypt(j.token.value) ?? null : j.token.value;
  } catch { /* no saved session */ }
  if (S.token) connect();
  bus.on("game", () => { reconcile(); emit(); });
  bus.on("trade", (t) => { onTrade(t).catch(() => {}); });
}

// ---------- REST ----------
const errText = (e) => {
  if (!e) return "Unknown error";
  if (typeof e === "string") return e;
  const parts = [...(e.request || []), ...Object.entries(e.inputs || {}).map(([k, v]) => `${k}: ${v}`)];
  return parts.length ? parts.join(", ") : JSON.stringify(e);
};

export async function api(method, p, body) {
  if (!S.token) throw new HttpError(401, "Not signed in to warframe.market");
  const r = await marketFetch(`${API}/v2/${p}`, {
    method,
    headers: { Authorization: `Bearer ${S.token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) {
    await logout("Your warframe.market session expired. Please sign in again.");
    throw new HttpError(401, S.lastError);
  }
  if (!r.ok || j.error) throw new HttpError(r.status >= 400 ? r.status : 400, errText(j.error));
  return j.data;
}

// Riven auctions only exist in the older v1 API (it takes the same token as "JWT").
async function apiV1(method, p, body) {
  if (!S.token) throw new HttpError(401, "Not signed in to warframe.market");
  const r = await marketFetch(`${API}/v1/${p}`, {
    method,
    headers: { Authorization: `JWT ${S.token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) throw new HttpError(401, "warframe.market didn't accept your session for auctions. Sign out and in again in Settings.");
  if (!r.ok || j.error) throw new HttpError(r.status >= 400 ? r.status : 400, `warframe.market refused: ${j.error ? errV1(j.error) : r.status}`);
  return j.payload;
}
// v1 errors look like {"field": ["app.form.required"]}, possibly nested.
const errV1 = (e, at = "") => {
  if (typeof e === "string") return (at ? `${at}: ` : "") + e.replace(/^app\.(form|errors?)\./, "").replace(/_/g, " ");
  if (Array.isArray(e)) return e.map((x) => errV1(x, at)).join(", ");
  return Object.entries(e ?? {}).map(([k, v]) => errV1(v, at ? `${at} ${k}` : k)).join(", ");
};

/** Your open riven auctions. */
export async function myAuctions() {
  if (!S.token || !S.user?.slug) throw new HttpError(401, "Not signed in to warframe.market");
  const p = await apiV1("GET", `profile/${encodeURIComponent(S.user.slug)}/auctions`);
  return (p?.auctions ?? []).filter((a) => !a.closed && a.item?.type === "riven");
}
const price = (v, what) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, `${what} must be a whole number of platinum`);
  return n;
};
const terms = (b) => {
  const starting = price(b.starting_price, "Price");
  const buyout = b.buyout_price == null ? null : price(b.buyout_price, "Buyout");
  if (buyout != null && buyout < starting) throw new HttpError(400, "The buyout can't be lower than the starting price");
  return { starting_price: starting, buyout_price: buyout, minimal_reputation: Math.max(0, Number(b.minimal_reputation) || 0), note: String(b.note ?? "").slice(0, 500) };
};
export const createAuction = async (b) =>
  apiV1("POST", "auctions/create", { ...terms(b), minimal_increment: 1, private: false, item: { ...b.item, type: "riven" } });
export const updateAuction = async (id, b) => apiV1("PUT", `auctions/entry/${id}`, { ...terms(b), visible: b.visible !== false });
export const closeAuction = async (id) => apiV1("PUT", `auctions/entry/${id}/close`, {});

export async function login(email, password) {
  if (!email || !password) throw new HttpError(400, "Enter your email and password");
  S.deviceId ||= `tenno-deck-${crypto.randomUUID()}`;
  const r = await marketFetch(`${API}/v1/auth/signin`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "JWT" },
    body: JSON.stringify({ auth_type: "header", email, password, device_id: S.deviceId }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const flat = JSON.stringify(j.error || j);
    if (/email|password|credential/i.test(flat)) throw new HttpError(401, "Email or password is incorrect.");
    throw new HttpError(r.status, `Sign-in failed (${r.status}): ${flat.slice(0, 200)}`);
  }
  const token = r.headers.get("authorization")?.replace(/^JWT\s+/i, "");
  if (!token) throw new HttpError(502, "warframe.market did not return a session token.");
  S.token = token;
  S.lastError = null;
  try {
    const me = await api("GET", "me");
    S.user = { name: me.ingameName, slug: me.slug, avatar: me.avatar ?? null, verified: me.verification ?? null };
  } catch {
    const u = j.payload?.user;
    S.user = u ? { name: u.ingame_name, slug: u.slug, avatar: u.avatar ?? null } : null;
  }
  await save();
  connect();
  emit();
  return session();
}

export async function logout(reason = null) {
  S.token = null;
  S.user = null;
  S.lastError = reason;
  S.serverStatus = null;
  S.statusKnown = false;
  clearTimeout(reconnectTimer);
  const ws = S.ws;
  S.ws = null;
  try { ws?.close(); } catch { /* ignore */ }
  S.wsState = "off";
  await save().catch(() => {});
  emit();
}

export async function setMode(mode, idle, autoTrade) {
  if (typeof autoTrade === "boolean") S.autoTrade = autoTrade;
  if (mode && ["auto", "online", "ingame", "invisible"].includes(mode)) S.mode = mode;
  if (idle && ["online", "invisible"].includes(idle)) S.idle = idle;
  await save();
  reconcile(true);
  emit();
  return session();
}

// ---------- after an in-game trade ----------
// Like AlecaFrame: when a trade goes through, the matching order loses what you traded
// (warframe.market removes it once nothing is left). Sells for what you gave, buys for what you got.
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Parts of a set as [slug, how many the set needs]. Sets don't change, so each is asked for once.
const setCache = new Map();
async function setParts(slug) {
  if (!setCache.has(slug)) {
    const r = await marketFetch(`${API}/v2/item/${slug}/set`);
    if (!r.ok) throw new Error(`couldn't look up the set (${r.status})`);
    const parts = ((await r.json()).data?.items ?? []).filter((i) => !i.setRoot).map((i) => [i.slug, i.quantityInSet || 1]);
    setCache.set(slug, parts);
  }
  return setCache.get(slug);
}

/** Every part of a set you have an order for: closes the set order and returns the items that are left over. */
async function closeSets(list, type, orders, byName, bySetId, rows) {
  const have = new Map(); // slug -> count still unexplained
  for (const it of list) {
    const slug = byName.get(norm(it.name))?.slug;
    if (slug) have.set(slug, (have.get(slug) ?? 0) + it.count);
  }
  const used = new Map();
  for (const o of orders.filter((x) => x.type === type && bySetId.has(x.itemId))) {
    const set = bySetId.get(o.itemId);
    const base = set.slug.replace(/_set$/, "_");
    if (![...have.keys()].some((k) => k !== set.slug && k.startsWith(base))) continue; // nothing from this set was traded
    let row;
    try {
      const parts = await setParts(set.slug);
      const n = parts.length ? Math.min(o.quantity, ...parts.map(([slug, need]) => Math.floor((have.get(slug) ?? 0) / need))) : 0;
      if (n < 1) continue; // only some of the parts
      for (const [slug, need] of parts) {
        have.set(slug, have.get(slug) - n * need);
        used.set(slug, (used.get(slug) ?? 0) + n * need);
      }
      row = { name: set.i18n?.en?.name ?? set.slug, count: n, type, done: 0 };
      rows.push(row);
      await api("POST", `order/${o.id}/close`, { quantity: n });
      row.done = n;
      o.quantity -= n;
      row.note = o.quantity > 0 ? `${o.quantity} left` : "order removed";
    } catch (e) { if (row) row.note = e.message; }
  }
  return list.map((it) => {
    const slug = byName.get(norm(it.name))?.slug;
    const take = Math.min(it.count, used.get(slug) ?? 0);
    if (take) used.set(slug, used.get(slug) - take);
    return { ...it, count: it.count - take };
  }).filter((it) => it.count > 0);
}

/**
 * Your auction for a riven you just traded away, or why there's none to remove.
 * The game only logs the weapon, the riven's name and its rank ("Akarius Fevacan (RIVEN RANK 8)").
 */
export function soldAuction(it, auctions, weapons, plat) {
  const weaponName = new Map(weapons.map((w) => [w.slug, w.i18n.en.name]));
  const weaponOf = (a) => norm(weaponName.get(a.item.weapon_url_name) ?? a.item.weapon_url_name);
  const name = norm(it.name);
  // A riven can only go up in rank after it was listed.
  let hits = auctions.filter((a) => `${weaponOf(a)} ${norm(a.item.name)}` === name && (it.rank == null || (a.item.mod_rank ?? 0) <= it.rank));
  if (!hits.length) {
    const near = auctions.filter((a) => name.startsWith(`${weaponOf(a)} `));
    // Listed under a mistyped name: the only one for this weapon, sold for exactly its price.
    if (near.length === 1 && plat > 0 && (near[0].buyout_price ?? near[0].starting_price) === plat && (it.rank == null || (near[0].item.mod_rank ?? 0) <= it.rank)) return { auction: near[0] };
    return { note: near.length ? "not removed: your listing for this weapon has another name or rank" : "not in your riven listings" };
  }
  // Two rivens for one weapon can share a name: the price tells them apart, otherwise leave both.
  if (hits.length > 1) hits = hits.filter((a) => plat > 0 && (a.buyout_price ?? a.starting_price) === plat);
  return hits.length === 1 ? { auction: hits[0] } : { note: "not removed: more than one of your listings has this name" };
}

async function onTrade(t) {
  if (!S.token || !S.autoTrade) return;
  const entry = { at: Date.now(), partner: t.partner, plat: t.platReceived - t.platGiven, items: [] };
  try {
    const items = await wfmItems();
    const byName = new Map([...items.values()].map((i) => [norm(i.i18n?.en?.name ?? i.slug), i]));
    const bySetId = new Map([...items.values()].filter((i) => i.slug.endsWith("_set")).map((i) => [i.id, i]));
    const orders = await api("GET", "orders/my");
    const isRiven = (it) => it.riven && !byName.has(norm(it.name)); // veiled rivens are ordinary orders
    const rivens = t.offered.filter(isRiven);
    const handle = async (list, type) => {
      for (const it of await closeSets(list, type, orders, byName, bySetId, entry.items)) {
        const item = byName.get(norm(it.name));
        const row = { name: it.rank != null ? `${it.name} (Rank ${it.rank})` : it.name, count: it.count, type, done: 0 };
        entry.items.push(row);
        if (!item) { row.note = "not on warframe.market"; continue; }
        const o = orders.find((x) => x.type === type && x.itemId === item.id
          && x.quantity > 0 && (it.rank == null || x.rank == null || x.rank === it.rank)
          && (!it.subtype || !x.subtype || x.subtype === it.subtype));
        if (!o) { row.note = `no ${type} order`; continue; }
        const qty = Math.min(it.count, o.quantity);
        try {
          await api("POST", `order/${o.id}/close`, { quantity: qty });
          row.done = qty;
          o.quantity -= qty;
          row.note = o.quantity > 0 ? `${o.quantity} left` : "order removed";
        } catch (e) { row.note = e.message; }
      }
    };
    await handle(t.offered.filter((it) => !isRiven(it)), "sell");
    if (rivens.length) {
      let auctions = null, weapons = [], failed = null;
      try { [auctions, weapons] = [await myAuctions(), await rivenWeapons()]; } catch (e) { failed = e.message; }
      for (const it of rivens) {
        const row = { name: `${it.name} riven${it.rank != null ? ` (Rank ${it.rank})` : ""}`, count: 1, type: "sell", done: 0 };
        entry.items.push(row);
        if (failed) { row.note = failed; continue; }
        // The platinum only says something about this riven when it was the whole trade.
        const { auction, note } = soldAuction(it, auctions, weapons, t.offered.length === 1 ? t.platReceived : 0);
        if (!auction) { row.note = note; continue; }
        try {
          await closeAuction(auction.id);
          auctions = auctions.filter((a) => a !== auction);
          row.done = 1;
          row.note = "listing removed";
        } catch (e) { row.note = e.message; }
      }
    }
    // Rivens you bought have no order to update.
    await handle(t.received.filter((it) => !isRiven(it)), "buy");
  } catch (e) {
    entry.error = e.message;
  }
  S.tradeLog = [entry, ...S.tradeLog].slice(0, 10);
  bus.emit("wfm:trade", entry);
  emit();
}

// ---------- WebSocket status ----------
function desired() {
  if (S.mode !== "auto") return S.mode;
  const g = gameState();
  return g.running && g.loggedIn ? "ingame" : S.idle;
}

function send(route, payload) {
  if (S.ws?.readyState === 1) S.ws.send(JSON.stringify({ route, id: crypto.randomUUID().slice(0, 12), ...(payload !== undefined ? { payload } : {}) }));
}

let lastWanted = null;
function reconcile(force = false) {
  if (S.wsState !== "ready" || !S.statusKnown) return;
  const want = desired();
  // Only act when what we want changes, so changes you make on the website aren't fought over.
  if (!force && want === lastWanted) return;
  lastWanted = want;
  if (want !== S.serverStatus && want !== S.pending) {
    S.pending = want;
    send("@wfm|cmd/status/set", { status: want, duration: null });
  }
}

function connect() {
  if (!S.token) return;
  clearTimeout(reconnectTimer);
  try { S.ws?.close(); } catch { /* ignore */ }
  let ws;
  try {
    ws = new WebSocket(WS_URL, { protocols: ["wfm"], headers: { "User-Agent": UA } });
  } catch {
    ws = new WebSocket(WS_URL, "wfm");
  }
  S.ws = ws;
  S.wsState = "connecting";
  S.statusKnown = false;
  lastWanted = null;
  emit();

  ws.onopen = () => send("@wfm|cmd/auth/signIn", { token: S.token, deviceId: S.deviceId });
  ws.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(String(ev.data)); } catch { return; }
    switch (m.route) {
      case "@wfm|cmd/auth/signIn:ok":
        S.wsState = "ready";
        S.lastError = null;
        reconnectDelay = 5e3;
        break;
      case "@wfm|cmd/auth/signIn:error":
        S.wsState = "error";
        S.lastError = `Status connection refused: ${m.payload}`;
        if (/unauthorized|jwt/i.test(String(m.payload))) { logout("Your warframe.market session expired. Please sign in again."); return; }
        break;
      case "@wfm|event/status/set":
      case "@wfm|cmd/status/set:ok":
        S.serverStatus = m.payload?.status ?? S.serverStatus;
        S.statusKnown = true;
        if (S.pending === S.serverStatus) S.pending = null;
        reconcile();
        break;
      case "@wfm|cmd/status/set:error":
        S.pending = null;
        S.lastError = `Could not set status: ${errText(m.payload)}`;
        break;
      case "@wfm|protect/error":
        S.pending = null;
        S.lastError = `warframe.market refused: ${m.payload}${String(m.payload).includes("NotVerified") ? " (verify your account on the website first)" : ""}`;
        break;
      default:
        return;
    }
    emit();
  };
  ws.onclose = () => {
    if (S.ws !== ws) return; // replaced or signed out
    S.wsState = "off";
    S.statusKnown = false;
    emit();
    if (S.token) {
      reconnectTimer = setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 120e3);
    }
  };
  ws.onerror = () => { /* onclose follows */ };
}
