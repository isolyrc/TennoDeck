import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";
import { local, onLocalEvent } from "../lib/local";

export interface UpdateState {
  version: string; supported: boolean; portable: boolean;
  status: "idle" | "checking" | "available" | "downloading" | "installing";
  latest: string | null; notes: string; percent: number; checkedAt: number | null; error: string | null;
}
const RELEASES = "https://github.com/isolyrc/TennoDeck/releases/latest";

/** null in a browser: only the desktop app can update itself. */
export function useUpdate() {
  const [u, setU] = useState<UpdateState | null>(null);
  useEffect(() => {
    local<UpdateState | null>("GET", "/local/update").then(setU, () => {});
    return onLocalEvent((type, d) => { if (type === "update") setU(d as UpdateState); });
  }, []);
  return u?.supported ? u : null;
}

/** Side menu: only there when a new version is out. */
export function UpdateButton({ u }: { u: UpdateState | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState<string>();
  useEffect(() => { if (open) ref.current?.showModal(); else ref.current?.close(); }, [open]);
  if (!u?.latest) return null;
  const working = u.status === "downloading" || u.status === "installing";
  const start = () => { setFailed(undefined); local("POST", "/local/update/install").catch((e) => setFailed((e as Error).message)); };
  const error = failed ?? u.error;
  return (
    <>
      <button className="nav-item update" title={`Update to ${u.latest}`} onClick={() => setOpen(true)}>
        <Icon name="update" /><span className="lbl">{u.status === "downloading" ? `Updating… ${u.percent}%` : u.status === "installing" ? "Restarting…" : `Update to ${u.latest}`}</span>
      </button>
      <dialog ref={ref} className="card update-box" onClose={() => setOpen(false)}>
        <h3>Tenno Deck {u.latest}</h3>
        <p className="muted small">You have {u.version}. Your settings and history stay as they are.</p>
        {u.notes && <div className="notes small">{u.notes}</div>}
        {working && <>
          <div className="bar"><div style={{ width: `${u.percent}%` }} /></div>
          <p className="small">{u.status === "downloading" ? `Downloading… ${u.percent}%` : "Installing. Tenno Deck will close and open again by itself."}</p>
        </>}
        {error && !working && <p className="error small">{error}</p>}
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button onClick={() => setOpen(false)}>{working ? "Hide" : "Later"}</button>
          {u.portable
            ? <a className="btn" href={RELEASES} target="_blank" rel="noreferrer">Open the download page</a>
            : !working && <button className="primary" onClick={start}>{error ? "Try again" : "Update and restart"}</button>}
        </div>
      </dialog>
    </>
  );
}

/** Bottom of the side menu: the version, and a check on demand. */
export function VersionLine({ u }: { u: UpdateState | null }) {
  const [asked, setAsked] = useState(false);
  if (!u) return null;
  const check = () => { setAsked(true); local("POST", "/local/update/check").catch(() => {}); };
  return (
    <div className="version">
      Version {u.version}
      {!u.latest && <button className="link small" disabled={u.status === "checking"} onClick={check}>{u.status === "checking" ? "Checking…" : "Check for updates"}</button>}
      {asked && u.status === "idle" && <div>{u.error ?? (u.latest ? "" : "You have the latest version.")}</div>}
    </div>
  );
}
