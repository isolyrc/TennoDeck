import { useEffect, useState } from "react";
import Now from "./pages/Now";
import WorldState from "./pages/WorldState";
import Rivens from "./pages/Rivens";
import Trade from "./pages/Trade";
import Inventory from "./pages/Inventory";
import Relics from "./pages/Relics";
import Notes from "./pages/Notes";
import Settings from "./pages/Settings";
import Welcome from "./pages/Welcome";
import { useWhisperAlerts } from "./lib/alerts";
import { useCascadeAlert } from "./lib/cascade";
import { useHoldingsWatcher } from "./lib/holdings";
import { UpdateButton, useUpdate, VersionLine } from "./components/Update";
import Icon, { type IconName } from "./components/Icon";
import { useWfm } from "./lib/local";
import { useRivenWatcher, WATCH_KEY, type RivenWatch } from "./lib/rivenWatch";
import { isFirstStart, setStored, useStored } from "./lib/store";
import { useApplyTheme } from "./lib/theme";
import { getJSON, useAsync } from "./lib/util";
import { getRivenAttributes, getRivenWeapons } from "./lib/market";

const TABS: { id: string; label: string; icon: IconName; el: React.ReactNode }[] = [
  { id: "now", label: "What now?", icon: "now", el: <Now /> },
  { id: "world", label: "World State", icon: "globe", el: <WorldState /> },
  { id: "trade", label: "Market", icon: "market", el: <Trade /> },
  { id: "inventory", label: "Inventory", icon: "box", el: <Inventory /> },
  { id: "rivens", label: "Rivens", icon: "riven", el: <Rivens /> },
  { id: "relics", label: "Relics", icon: "relic", el: <Relics /> },
  { id: "notes", label: "Notes", icon: "note", el: <Notes /> },
];

export default function App() {
  const [tab, setTab, ready] = useStored<string>("tab", "world");
  const [welcome] = useStored<"" | "pending" | "done">("welcome", "");
  useEffect(() => { if (ready && isFirstStart()) setStored<string>("welcome", (w) => w ?? "pending"); }, [ready]);
  useApplyTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [watches] = useStored<RivenWatch[]>(WATCH_KEY, []);
  const game = useAsync(() => getJSON<{ logFound: boolean; name: string | null }>("/local/game"), []);
  useRivenWatcher();
  useWhisperAlerts();
  useCascadeAlert();
  useHoldingsWatcher();
  const [wfm] = useWfm();
  const update = useUpdate();
  // Pick up the in-game name when the game is launched after the app.
  const reloadGame = game.reload;
  useEffect(() => {
    const t = setInterval(reloadGame, 60e3);
    return () => clearInterval(t);
  }, [reloadGame]);

  // Text size: scales the whole app (stored, so it sticks between launches).
  const [zoom] = useStored<number>("textSize", 110);
  useEffect(() => { document.documentElement.style.setProperty("zoom", String(zoom / 100)); }, [zoom]);

  // Load riven data early so the Rivens tab opens ready.
  useEffect(() => { const t = setTimeout(() => { getRivenWeapons().catch(() => {}); getRivenAttributes().catch(() => {}); }, 1500); return () => clearTimeout(t); }, []);

  const fresh = watches.reduce((n, w) => n + w.fresh.length, 0);
  const settings = tab === "settings";
  const current = TABS.find((t) => t.id === (tab === "prices" ? "trade" : tab)) ?? TABS[1];
  if (!ready) return null; // a moment, while your settings load
  if (welcome === "pending" || (!welcome && isFirstStart())) return <Welcome />;

  return (
    <div className={`app${collapsed ? " collapsed" : ""}`}>
      <nav className="nav">
        <div className="brand" onClick={() => setCollapsed(!collapsed)} title="Collapse menu">
          <svg viewBox="0 0 32 32" width="26" height="26"><path d="M16 2 29 16 16 30 3 16z" fill="var(--gold)" /><path d="M16 9 23 16 16 23 9 16z" fill="var(--bg)" /></svg>
          <span>Tenno Deck</span>
        </div>
        {TABS.map((t) => (
          <button key={t.id} title={collapsed ? t.label : undefined} className={`nav-item${!settings && t.id === current.id ? " on" : ""}`} onClick={() => setTab(t.id)}>
            <Icon name={t.icon} /><span className="lbl">{t.label}</span>
            {t.id === "rivens" && fresh > 0 && <span className="badge">{fresh}</span>}
          </button>
        ))}
        <UpdateButton u={update} />
        <button title={collapsed ? "Settings" : undefined} className={`nav-item gear${settings ? " on" : ""}`} onClick={() => setTab("settings")}><Icon name="gear" /><span className="lbl">Settings</span></button>
        <div className="nav-foot muted small">
          {game.data?.name ? <div>Tenno: <b>{game.data.name}</b></div> : game.data?.logFound === false ? <div>Game log not found</div> : null}
          {wfm?.loggedIn && (
            <div className="click" onClick={() => setTab("settings")} title="warframe.market status">
              <span className={`dot ${wfm.status === "ingame" ? "ingame" : wfm.status === "online" ? "online" : ""}`} />
              WFM: {wfm.status === "ingame" ? "in game" : wfm.status ?? "connecting"}
            </div>
          )}
          <VersionLine u={update} />
        </div>
      </nav>
      <main className="main" key={settings ? "settings" : current.id}>{settings ? <Settings update={update} /> : current.el}</main>
    </div>
  );
}
