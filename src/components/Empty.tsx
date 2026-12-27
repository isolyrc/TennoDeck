import { setStored } from "../lib/store";

/** For pages that need your inventory: what you'd see, and the way there. */
export default function NeedInventory({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card wide empty">
      <h3>{title}</h3>
      <p className="muted">{children}</p>
      <button className="primary" onClick={() => setStored("tab", "inventory")}>Add your inventory</button>
    </section>
  );
}
