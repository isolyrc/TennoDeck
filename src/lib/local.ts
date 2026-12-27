// Calls to Tenno Deck's own local server (game state, warframe.market account, live events).
import { useEffect, useState } from "react";

export async function local<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: { "X-Tenno": "1", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || `Request failed (${r.status})`);
  return j as T;
}

export type Status = "online" | "ingame" | "invisible";
export interface GameState {
  running: boolean; loggedIn: boolean; name: string | null; logFound: boolean; lastPlayed: string | null;
  lastWhisper: { from: string; at: number } | null; recentChat: string[];
}
export interface WfmSession {
  loggedIn: boolean;
  user: { name: string; slug: string; avatar: string | null } | null;
  mode: "auto" | Status;
  idle: "online" | "invisible";
  wsState: "off" | "connecting" | "ready" | "error";
  status: Status | null;
  desired: Status | null;
  lastError: string | null;
  autoTrade: boolean;
  tradeLog: TradeEntry[];
  game: GameState;
}
export interface TradeEntry {
  at: number; partner: string; plat: number; error?: string;
  items: { name: string; count: number; type: "sell" | "buy"; done: number; note?: string }[];
}
export interface Whisper { from: string; at: number; test?: boolean }

// One shared EventSource for the whole app.
type Handler = (type: string, data: unknown) => void;
const handlers = new Set<Handler>();
let source: EventSource | null = null;
let lastWfm: WfmSession | null = null;

function ensureSource() {
  if (source) return;
  source = new EventSource("/local/events");
  for (const type of ["whisper", "game", "wfm", "inventory", "relic", "riven", "memory", "plat", "update"]) {
    source.addEventListener(type, (e) => {
      const data = JSON.parse((e as MessageEvent).data);
      if (type === "wfm") lastWfm = data;
      if (type === "game" && lastWfm) lastWfm = { ...lastWfm, game: data };
      handlers.forEach((h) => h(type, data));
    });
  }
}

export function onLocalEvent(h: Handler) {
  ensureSource();
  handlers.add(h);
  return () => void handlers.delete(h);
}

/** Live warframe.market session + game state. */
export function useWfm() {
  const [s, setS] = useState<WfmSession | null>(lastWfm);
  useEffect(() => {
    if (!lastWfm) local<WfmSession>("GET", "/local/wfm/session").then((x) => { lastWfm ??= x; setS(lastWfm); }).catch(() => {});
    return onLocalEvent((type) => { if (type === "wfm" || type === "game") setS(lastWfm); });
  }, []);
  return [s, (next: WfmSession) => { lastWfm = next; setS(next); }] as const;
}
