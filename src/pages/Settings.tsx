import { useEffect, useState } from "react";
import { AlertsCard, SignIn, StatusCard } from "../components/Account";
import { SourceBody } from "../components/InventorySource";
import Switch from "../components/Switch";
import ThemePicker from "../components/ThemePicker";
import { VersionLine, type UpdateState } from "../components/Update";
import CascadeSwitch from "../components/CascadeSwitch";
import GameContact from "../components/GameContact";
import { useInventory } from "../lib/inventory";
import { local, useWfm } from "../lib/local";
import { setStored, useStored } from "../lib/store";

export interface AppPrefs { openAtLogin: boolean; canOpenAtLogin: boolean; closeToTray: boolean; alwaysOnTop: boolean }

/** null in a browser: only the desktop app has a window to set up. */
export function useAppPrefs() {
  const [p, setP] = useState<AppPrefs | null>(null);
  useEffect(() => { local<AppPrefs | null>("GET", "/local/app").then(setP, () => {}); }, []);
  return [p, (patch: Partial<AppPrefs>) => { local<AppPrefs | null>("POST", "/local/app", patch).then(setP, () => {}); }] as const;
}

export function Setting({ title, about, children }: { title: string; about?: string; children: React.ReactNode }) {
  return <div className="setting"><div><div>{title}</div>{about && <div className="muted small">{about}</div>}</div>{children}</div>;
}

export function TextSize() {
  const [zoom, setZoom] = useStored<number>("textSize", 110);
  const step = (d: number) => setZoom(Math.min(160, Math.max(80, zoom + d)));
  return (
    <span className="stepper">
      <button className="ghost" onClick={() => step(-10)} aria-label="Smaller text">A−</button>
      <button className="ghost" title="Back to 110%" onClick={() => setZoom(110)}>{zoom}%</button>
      <button className="ghost" onClick={() => step(10)} aria-label="Larger text">A+</button>
    </span>
  );
}

const goTo = (tab: string, key: string, view: string) => { setStored(key, view); setStored("tab", tab); };

export default function Settings({ update }: { update: UpdateState | null }) {
  const [s, setS] = useWfm();
  const { snap, setSnap } = useInventory();
  const [app, setApp] = useAppPrefs();
  return (
    <div className="page">
      <div className="page-head"><h2>Settings</h2></div>
      <div className="settings">
        <section className="card">
          <header className="card-head"><h3>Look</h3></header>
          <ThemePicker />
          <Setting title="Text size"><TextSize /></Setting>
        </section>

        <section className="card">
          <header className="card-head"><h3>Inventory</h3></header>
          {snap ? <SourceBody snap={snap} setSnap={setSnap} /> : <p className="muted">Loading…</p>}
        </section>

        {snap?.memory && <GameContact m={snap.memory} />}

        {s && (s.loggedIn ? <StatusCard s={s} setS={setS} /> : <SignIn onDone={setS} />)}
        <AlertsCard s={s} />

        <section className="card">
          <header className="card-head"><h3>More alerts and overlays</h3></header>
          <Setting title="Steel Path Void Cascade" about="A notification when one starts"><CascadeSwitch /></Setting>
          <Setting title="Relic rewards" about="Prices over the reward screen, hotkey"><button className="ghost" onClick={() => goTo("relics", "relicTab", "screen")}>Open</button></Setting>
          <Setting title="Riven cycling" about="Grades over the cycle screen, hotkey"><button className="ghost" onClick={() => goTo("rivens", "rivenView", "cycle")}>Open</button></Setting>
          <Setting title="World State" about="Choose and order its sections"><button className="ghost" onClick={() => goTo("world", "worldArrange", "on")}>Arrange</button></Setting>
        </section>

        {app && (
          <section className="card">
            <header className="card-head"><h3>Window</h3></header>
            <Setting title="Start with Windows" about={app.canOpenAtLogin ? undefined : "Only in the installed app"}><Switch on={app.openAtLogin} disabled={!app.canOpenAtLogin} label="Start with Windows" onChange={(openAtLogin) => setApp({ openAtLogin })} /></Setting>
            <Setting title="Keep running in the tray" about="Alerts keep working after you close the window"><Switch on={app.closeToTray} label="Keep running in the tray when closed" onChange={(closeToTray) => setApp({ closeToTray })} /></Setting>
            <Setting title="Always on top"><Switch on={app.alwaysOnTop} label="Always on top" onChange={(alwaysOnTop) => setApp({ alwaysOnTop })} /></Setting>
          </section>
        )}

        <section className="card">
          <header className="card-head"><h3>About</h3></header>
          <VersionLine u={update} />
          <p>Made by <b>isolyrc</b>, with help from Claude by Anthropic.</p>
          <p className="muted small">
            Tenno Deck reads the game's log for your name, whispers and trades, and your screen only for the reward and riven overlays. Your settings, inventory, notes and history stay on this PC.
            It gets world state from warframestat.us (or DE's public world state file when that is down) and browse.wf, prices and pictures from warframe.market, and updates from GitHub.
          </p>
          <p className="muted small">A fan-made app, not made or endorsed by Digital Extremes. Warframe is their trademark.</p>
          <button className="ghost" onClick={() => setStored("welcome", "pending")}>Show the welcome screen</button>
        </section>
      </div>
    </div>
  );
}
