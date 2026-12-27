import { useState } from "react";
import { SignIn } from "../components/Account";
import { SourceBody } from "../components/InventorySource";
import Switch from "../components/Switch";
import ThemePicker from "../components/ThemePicker";
import { ALERT_DEFAULTS, type AlertPrefs } from "../lib/alerts";
import CascadeSwitch from "../components/CascadeSwitch";
import { useInventory } from "../lib/inventory";
import { useWfm } from "../lib/local";
import { setStored, useStored } from "../lib/store";
import { Setting, TextSize, useAppPrefs } from "./Settings";

const STEPS = 4;

/** Shown on the very first start, and from Settings. Every step can be skipped. */
export default function Welcome() {
  const [step, setStep] = useState(0);
  const { snap, setSnap } = useInventory();
  const [wfm, setWfm] = useWfm();
  const [alerts, setAlerts] = useStored<AlertPrefs>("alerts", ALERT_DEFAULTS);
  const [app, setApp] = useAppPrefs();
  const finish = () => { setStored("tab", "world"); setStored("welcome", "done"); };
  const last = step === STEPS - 1;

  return (
    <main className="welcome"><div className="welcome-box">
      <div className="brand">
        <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><path d="M16 2 29 16 16 30 3 16z" fill="var(--gold)" /><path d="M16 9 23 16 16 23 9 16z" fill="var(--bg)" /></svg>
        <span>Tenno Deck</span>
      </div>
      <div className="steps" role="img" aria-label={`Step ${step + 1} of ${STEPS}`}>{Array.from({ length: STEPS }, (_, i) => <i key={i} className={i <= step ? "on" : ""} />)}</div>
      <section className="card" key={step}>
        {step === 0 && <>
          <h2>Welcome, Tenno</h2>
          <p className="muted">World state, market prices, rivens and relics in one place. First, pick a look. You can change everything later in Settings.</p>
          <ThemePicker />
          <Setting title="Text size"><TextSize /></Setting>
        </>}
        {step === 1 && <>
          <h2>Your inventory</h2>
          <p className="muted">Optional. With it, Tenno Deck can price your parts, mods and relics, grade your rivens and tell you what's safe to sell.</p>
          {snap?.data ? <p className="pos">Your inventory is in. You can go on.</p> : null}
          {snap ? <SourceBody snap={snap} setSnap={setSnap} /> : <p className="muted">Loading…</p>}
        </>}
        {step === 2 && <>
          <h2>Selling on warframe.market</h2>
          <p className="muted">Optional. Sign in to list items and rivens, change your orders, and have them updated after you trade in game. Looking up prices works without it.</p>
          {wfm?.loggedIn ? <p className="pos">Signed in as {wfm.user?.name}.</p> : <SignIn onDone={setWfm} />}
        </>}
        {last && <>
          <h2>What should it tell you?</h2>
          <p className="muted">Notifications work while Tenno Deck is open or in the tray.</p>
          <Setting title="Whispers" about="When someone messages you in game"><Switch on={{ ...ALERT_DEFAULTS, ...alerts }.whisper} label="Whisper alerts" onChange={(whisper) => setAlerts({ ...ALERT_DEFAULTS, ...alerts, whisper })} /></Setting>
          <Setting title="Steel Path Void Cascade" about="When an Omnia fissure starts there"><CascadeSwitch /></Setting>
          {app && <Setting title="Keep running in the tray" about="Closing the window leaves alerts on"><Switch on={app.closeToTray} label="Keep running in the tray when closed" onChange={(closeToTray) => setApp({ closeToTray })} /></Setting>}
          {app?.canOpenAtLogin && <Setting title="Start with Windows"><Switch on={app.openAtLogin} label="Start with Windows" onChange={(openAtLogin) => setApp({ openAtLogin })} /></Setting>}
        </>}
        <div className="foot">
          {step > 0 && <button onClick={() => setStep(step - 1)}>Back</button>}
          <span className="grow" />
          {!last && <button className="ghost" onClick={finish}>Skip setup</button>}
          <button className="primary" onClick={() => (last ? finish() : setStep(step + 1))}>{last ? "Open Tenno Deck" : "Next"}</button>
        </div>
      </section>
    </div></main>
  );
}
