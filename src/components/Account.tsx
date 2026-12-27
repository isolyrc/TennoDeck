// warframe.market sign-in and status, and whisper alerts (Settings, and the welcome screen).
import { useState } from "react";
import { ALERT_DEFAULTS, isDesktopApp, playTone, type AlertPrefs } from "../lib/alerts";
import { local, type Status, type WfmSession } from "../lib/local";
import { useStored } from "../lib/store";
import { fmtAgo } from "../lib/util";

export const STATUS_LABEL: Record<Status, string> = { ingame: "Online in game", online: "Online", invisible: "Invisible" };

export function StatusDot({ s }: { s: Status | null }) {
  return <span className={`dot ${s === "ingame" ? "ingame" : s === "online" ? "online" : ""}`} />;
}

// ---------------- sign-in ----------------
export function SignIn({ onDone }: { onDone: (s: WfmSession) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(undefined);
    try {
      onDone(await local<WfmSession>("POST", "/local/wfm/login", { email, password }));
      setPassword("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card wide">
      <header className="card-head"><h3>Sign in to warframe.market</h3></header>
      <p className="muted small">
        Your email and password go straight to warframe.market, once. Tenno Deck keeps only the session token they send back
        {isDesktopApp ? ", encrypted by Windows" : ""}. Your password is never saved.
        This is the sign-in method warframe.market tells third-party tools to use.
      </p>
      <form className="row" onSubmit={submit} autoComplete="on">
        <input className="grow" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
        <input className="grow" type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        <button className="primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

// ---------------- status ----------------
export function StatusCard({ s, setS }: { s: WfmSession; setS: (s: WfmSession) => void }) {
  const set = async (body: Partial<Pick<WfmSession, "mode" | "idle" | "autoTrade">>) => setS(await local<WfmSession>("POST", "/local/wfm/status", body));
  const g = s.game;
  return (
    <section className="card">
      <header className="card-head">
        <h3>Your status</h3>
        <span className="muted small">{s.wsState === "ready" ? "connected" : s.wsState === "connecting" ? "connecting…" : "disconnected"}
          <button className="ghost" onClick={async () => setS(await local<WfmSession>("POST", "/local/wfm/logout"))}>Sign out</button></span>
      </header>
      <div className="big"><StatusDot s={s.status} />{s.status ? STATUS_LABEL[s.status] : "—"}</div>
      <div className="muted small" style={{ margin: "4px 0 12px" }}>
        Game: {g.running ? (g.loggedIn ? "running, logged in" : "running, not logged in yet") : "not running"}
      </div>
      <div className="seg">
        {(["auto", "ingame", "online", "invisible"] as const).map((m) => (
          <button key={m} className={s.mode === m ? "on" : ""} onClick={() => set({ mode: m })}>
            {m === "auto" ? "Automatic" : m === "ingame" ? "In game" : STATUS_LABEL[m]}
          </button>
        ))}
      </div>
      {s.mode === "auto" && (
        <div className="row small" style={{ marginTop: 10 }}>
          <span className="muted">In game when Warframe is running. Otherwise:</span>
          <select value={s.idle} onChange={(e) => set({ idle: e.target.value as "online" | "invisible" })}>
            <option value="online">Online</option>
            <option value="invisible">Invisible</option>
          </select>
        </div>
      )}
      <p className="muted small">When Tenno Deck closes, warframe.market shows you offline.</p>
      <label className="chk" style={{ marginTop: 6 }}>
        <input type="checkbox" checked={s.autoTrade} onChange={(e) => set({ autoTrade: e.target.checked })} />
        Update my orders and riven listings after in-game trades
      </label>
      <p className="muted small">
        When a trade goes through, the matching sell order (what you gave) or buy order (what you got) goes down by
        the amount traded, and warframe.market removes it when none are left. Trading every part of a set counts as the set. A riven you trade away loses its listing. Read from the game&apos;s log.
      </p>
      {s.tradeLog.length > 0 && (
        <div className="trade-log">
          <h4>Recent trades</h4>
          {s.tradeLog.map((t) => (
            <div key={t.at} className="small">
              <b>{t.partner}</b> <span className="muted">· {new Date(t.at).toLocaleTimeString()}{t.plat ? ` · ${t.plat > 0 ? "+" : ""}${t.plat}p` : ""}</span>
              {t.error && <div className="error">{t.error}</div>}
              {t.items.map((i, n) => (
                <div key={n} className={i.done ? "pos" : "muted"}>
                  {i.done ? (i.type === "sell" ? "Sold" : "Bought") : i.type === "sell" ? "Gave" : "Got"} {i.count}× {i.name}{i.note ? ` (${i.note})` : ""}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------------- alerts ----------------
export function AlertsCard({ s }: { s: WfmSession | null }) {
  const [prefs, setPrefs] = useStored<AlertPrefs>("alerts", ALERT_DEFAULTS);
  const p = { ...ALERT_DEFAULTS, ...prefs };
  const [showLog, setShowLog] = useState(false);
  const [perm, setPerm] = useState(typeof Notification !== "undefined" ? Notification.permission : "denied");
  const g = s?.game;
  return (
    <section className="card">
      <header className="card-head"><h3>Whisper alerts</h3></header>
      <label className="chk"><input type="checkbox" checked={p.whisper} onChange={(e) => setPrefs({ ...p, whisper: e.target.checked })} />Alert me when someone whispers me in game</label>
      <label className="chk"><input type="checkbox" checked={p.sound} onChange={(e) => setPrefs({ ...p, sound: e.target.checked })} />Play a sound</label>
      <div className="row small" style={{ margin: "8px 0" }}>
        <select value={p.tone} onChange={(e) => setPrefs({ ...p, tone: e.target.value as AlertPrefs["tone"] })}>
          <option value="chime">Chime</option><option value="alarm">Alarm (loud)</option><option value="soft">Soft</option>
        </select>
        <input type="range" min={0.05} max={1} step={0.05} value={p.volume} onChange={(e) => setPrefs({ ...p, volume: Number(e.target.value) })} />
        <button className="ghost" onClick={() => playTone(p.tone, p.volume)}>Preview</button>
        <button className="ghost" onClick={() => local("POST", "/local/test-whisper")}>Send test alert</button>
      </div>
      {!isDesktopApp && perm !== "granted" && (
        <button className="ghost" onClick={async () => setPerm(await Notification.requestPermission())}>Enable desktop notifications</button>
      )}
      <p className="muted small">
        Uses the game's own log file, so the game window doesn't need focus.
        {g?.lastWhisper ? ` Last whisper: ${g.lastWhisper.from}, ${fmtAgo(g.lastWhisper.at)}.` : ""}
      </p>
      <button className="ghost" onClick={() => setShowLog(!showLog)}>{showLog ? "Hide" : "Show"} recent chat log lines</button>
      {showLog && (
        <pre className="log">{g?.recentChat.length ? g.recentChat.join("\n") : "Nothing yet. Lines appear here once you're in game and chat activity is logged."}</pre>
      )}
    </section>
  );
}
