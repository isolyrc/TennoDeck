import { useRef, useState } from "react";
import { local } from "../lib/local";
import type { MemoryStatus, Snapshot } from "../lib/inventory";
import { fmtAgo, useNow } from "../lib/util";
import Switch from "./Switch";

/** Read the inventory straight from the running game. */
export function GameReader({ m, onSnap }: { m: MemoryStatus; onSnap: (s: Snapshot) => void }) {
  const now = useNow(5e3);
  const [error, setError] = useState<string>();
  const readNow = async () => {
    setError(undefined);
    try { onSnap(await local<Snapshot>("POST", "/local/inventory/read-game")); } catch (e) { setError((e as Error).message); }
  };
  const set = (p: { enabled?: boolean; auto?: boolean }) => { setError(undefined); local("POST", "/local/inventory/read-game-settings", p).catch((e) => setError((e as Error).message)); };
  const err = error ?? (m.status === "error" ? m.lastError : null);
  return (
    <div className="game-reader">
      <div className="row between">
        <b>Read from the game <span className="muted small">{m.enabled ? "on" : "off"}</span></b>
        <Switch on={m.enabled} label="Read my inventory from the game" onChange={(enabled) => set({ enabled })} />
      </div>
      {m.enabled ? (
        <>
          <div className="row">
            <button className="primary" disabled={m.busy} onClick={readNow}>{m.busy ? "Reading…" : "Read now"}</button>
            <label className="chk small">
              <input type="checkbox" checked={m.auto} onChange={(e) => set({ auto: e.target.checked })} />
              Automatically (after login, after missions, every 10 min while playing)
            </label>
          </div>
          <div className="muted small">
            {m.lastReadAt ? `Last read ${fmtAgo(m.lastReadAt, now)}` : "Not read yet this session. Log in to Warframe, or finish a mission or visit a relay."}
            {m.lastStats && ` · ${m.lastStats.mb.toLocaleString()} MB checked in ${(m.lastStats.ms / 1000).toFixed(1)} s`}
            {m.nextAt && m.auto && ` · next in ${Math.max(0, Math.round((m.nextAt - now) / 1000))} s`}
          </div>
        </>
      ) : <p className="small">Turn this on and Tenno Deck keeps your inventory up to date by itself while you play.</p>}
      {err && <p className="error small">{err}</p>}
      <p className="muted small">
        It finds the inventory Warframe has already downloaded in the game's memory and copies it to this PC, the same way AlecaFrame does.
        It only reads: nothing in the game is changed, and your inventory isn't sent to anyone.
        DE doesn't approve tools like this, so nobody can promise it is safe under Warframe's terms. That's why it's your choice.
      </p>
    </div>
  );
}

/** Every way to get your inventory in. Used in Inventory, Settings and the welcome screen. */
export function SourceBody({ snap, setSnap }: { snap: Snapshot; setSnap: (s: Snapshot) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const fileRef = useRef<HTMLInputElement>(null);
  const run = async (fn: () => Promise<Snapshot>) => {
    setBusy(true); setError(undefined);
    try { setSnap(await fn()); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const onFile = (f?: File) => f && run(async () => {
    const buf = new Uint8Array(await f.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return local<Snapshot>("POST", "/local/inventory/import-file", { name: f.name, data: btoa(bin) });
  });
  const newer = snap.source === "AlecaFrame cache" && snap.aleca.modified && snap.sourceModified && Date.parse(snap.aleca.modified) > Date.parse(snap.sourceModified) + 1000;

  return (
    <>
      {snap.older && (() => {
        const LABEL: Record<string, string> = { mods: "mods", rivens: "rivens", rawMods: "unranked mods", equipment: "weapons and frames", misc: "resources", recipes: "blueprints", consumables: "consumables", xp: "mastery" };
        const parts = Object.keys(snap.older).map((p) => LABEL[p] ?? p);
        const when = Math.min(...Object.values(snap.older).map((t) => Date.parse(t)));
        return <p className="muted small">The last read didn't find your {parts.join(", ")} in the game's memory, so those are from {new Date(when).toLocaleString()}. They update after your next mission or relay visit.</p>;
      })()}
      {snap.none && !snap.memory && (
        <p className="muted small">
          Tenno Deck reads your inventory from files already on your PC. It never asks DE for it.
          {snap.aleca.found ? " Your AlecaFrame cache was found, so one click imports it, and it stays in sync while you keep using AlecaFrame." : " No AlecaFrame cache was found. You can import an inventory JSON file instead."}
        </p>
      )}
      {snap.memory && <GameReader m={snap.memory} onSnap={setSnap} />}
      <div className="row">
        {snap.aleca.found && (
          <button className={snap.none ? "primary" : ""} disabled={busy} onClick={() => run(() => local("POST", "/local/inventory/import-aleca"))}>
            {busy ? "Importing…" : snap.none ? "Import from AlecaFrame" : "Re-import from AlecaFrame"}
          </button>
        )}
        <button className="ghost" disabled={busy} onClick={() => fileRef.current?.click()}>Import a file…</button>
        <input ref={fileRef} type="file" accept=".dat,.json" hidden onChange={(e) => onFile(e.target.files?.[0])} />
        {!snap.none && <button className="ghost" disabled={busy} onClick={() => confirm("Remove the imported inventory from Tenno Deck?") && run(() => local("DELETE", "/local/inventory"))}>Remove</button>}
        {newer && <span className="tag sp">AlecaFrame has newer data, importing automatically…</span>}
        {snap.source === "AlecaFrame cache" && !newer && <span className="muted small">Auto-updates when AlecaFrame refreshes its cache.</span>}
      </div>
      {error && <p className="error">{error}</p>}
    </>
  );
}

/** Inventory page: folded away once there is an inventory. */
export function SourceCard({ snap, setSnap }: { snap: Snapshot; setSnap: (s: Snapshot) => void }) {
  const now = useNow(30e3);
  return (
    <details className="card wide source" open={snap.none || snap.memory?.status === "error"}>
      <summary>
        <h3>{snap.none ? "Add your inventory" : "Inventory source"}</h3>
        {!snap.none && <span className="muted small">{snap.source?.replace(" (Tenno Deck B)", "")} · {snap.sourceModified ? `data from ${new Date(snap.sourceModified).toLocaleString()}` : `imported ${fmtAgo(Date.parse(snap.importedAt!), now)}`}</span>}
        {snap.memory && !snap.none && <span className="muted small more">Read now &amp; settings</span>}
      </summary>
      {snap.none && <p className="small">Your parts, mods, arcanes, relics and rivens show up here, with what they sell for and what to keep.{snap.memory ? " Pick one way to get them in:" : ""}</p>}
      <SourceBody snap={snap} setSnap={setSnap} />
    </details>
  );
}
