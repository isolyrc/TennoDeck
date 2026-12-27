// Persistent personal data, saved by the local server to data/store.json.
import { useEffect, useState } from "react";

type Store = Record<string, unknown>;
let data: Store | null = null;
let loading: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function load() {
  // Keeps trying until it has really been read: starting from nothing would save over your settings.
  loading ??= (async () => {
    for (let wait = 300; !data; wait = Math.min(wait * 2, 5000)) {
      try {
        const r = await fetch("/local/store");
        if (!r.ok) throw new Error(`${r.status}`);
        const d = (await r.json()) as Store;
        fresh = !Object.keys(d).length;
        data = d;
      } catch { await new Promise((r) => setTimeout(r, wait)); }
    }
    early.splice(0).forEach((f) => f());
    listeners.forEach((l) => l());
  })();
  return loading;
}
let fresh = false;
/** Changes made before the saved data arrived; applied on top of it. */
const early: (() => void)[] = [];
/** True when nothing had been saved yet: the very first start. */
export const isFirstStart = () => fresh;

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch("/local/store", { method: "PUT", headers: { "Content-Type": "application/json", "X-Tenno": "1" }, body: JSON.stringify(data) })
      .catch((e) => console.error("Saving settings failed", e));
  }, 300);
}

export function setStored<T>(key: string, value: T | ((prev: T | undefined) => T)) {
  if (!data) { early.push(() => setStored(key, value)); void load(); return; }
  const prev = data[key] as T | undefined;
  data = { ...data, [key]: typeof value === "function" ? (value as (p: T | undefined) => T)(prev) : value };
  listeners.forEach((l) => l());
  save();
}

export function getStored<T>(key: string): T | undefined {
  return data?.[key] as T | undefined;
}

/** Like useState, but persisted. `ready` is false until the saved data has loaded. */
export function useStored<T>(key: string, fallback: T) {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    load();
    return () => void listeners.delete(l);
  }, []);
  const value = (data?.[key] as T | undefined) ?? fallback;
  return [value, (v: T | ((prev: T) => T)) =>
    setStored<T>(key, (p) => (typeof v === "function" ? (v as (p: T) => T)(p ?? fallback) : v)),
    data !== null] as const;
}

export const storeReady = () => load();
