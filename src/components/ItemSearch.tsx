import { useMemo, useState } from "react";

interface Props<T> {
  items: T[];
  getName: (t: T) => string;
  getKey: (t: T) => string;
  onPick: (t: T) => void;
  placeholder?: string;
  renderHint?: (t: T) => React.ReactNode;
  autoFocus?: boolean;
}

/** Fuzzy-ish search box: every word must appear in the name. Enter picks the first result. */
export default function ItemSearch<T>({ items, getName, getKey, onPick, placeholder, renderHint, autoFocus }: Props<T>) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);

  const results = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return items
      .filter((t) => { const n = getName(t).toLowerCase(); return words.every((w) => n.includes(w)); })
      .sort((a, b) => {
        const an = getName(a).toLowerCase(), bn = getName(b).toLowerCase(), q0 = q.toLowerCase();
        return Number(!an.startsWith(q0)) - Number(!bn.startsWith(q0)) || an.length - bn.length;
      })
      .slice(0, 12);
  }, [q, items, getName]);

  const pick = (t: T) => { onPick(t); setQ(""); setOpen(false); setSel(0); };

  return (
    <div className="search">
      <input
        value={q}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setSel(0); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { setSel((s) => Math.min(s + 1, results.length - 1)); e.preventDefault(); }
          if (e.key === "ArrowUp") { setSel((s) => Math.max(s - 1, 0)); e.preventDefault(); }
          if (e.key === "Enter" && results[sel]) pick(results[sel]);
          if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && results.length > 0 && (
        <ul className="suggest">
          {results.map((t, i) => (
            <li key={getKey(t)} className={i === sel ? "on" : ""} onMouseDown={() => pick(t)} onMouseEnter={() => setSel(i)}>
              <span>{getName(t)}</span>
              {renderHint && <span className="muted small">{renderHint(t)}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
