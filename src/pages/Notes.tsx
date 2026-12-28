import { useEffect, useRef, useState } from "react";
import { exportNotes, findNotes, MAX_NOTE, newNote, noteFile, noteName, NOTES_KEY, type Note, type NoteFormat } from "../lib/notes";
import { saveText } from "../lib/rivenExport";
import { useStored } from "../lib/store";
import { copy, fmtAgo, useNow } from "../lib/util";

const save = (list: Note[], f: NoteFormat) => saveText(noteFile(list, f), exportNotes(list, f), f === "md" ? "text/markdown" : "text/plain");

function Editor({ note, onChange, onDelete }: { note: Note; onChange: (p: Partial<Note>) => void; onDelete: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [part, setPart] = useState(""); // the text selected in the box
  const [copied, setCopied] = useState<"yes" | "no">();
  useEffect(() => { if (!note.title && !note.text) box.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(undefined), 1800); return () => clearTimeout(t); }, [copied]);
  const select = () => { const b = box.current; setPart(b ? b.value.slice(b.selectionStart, b.selectionEnd) : ""); };
  const blank = !note.title.trim() && !note.text.trim();
  return (
    <section className="card note-edit">
      <input className="note-title" value={note.title} maxLength={120} placeholder="Title (optional)" aria-label="Title" onChange={(e) => onChange({ title: e.target.value })} />
      <textarea ref={box} value={note.text} maxLength={MAX_NOTE} aria-label="Note" placeholder={"WTB Primed Flow 40p\nWTS Arcane Energize r0 25p"} spellCheck={false}
        onChange={(e) => { onChange({ text: e.target.value }); setPart(""); }} onSelect={select} />
      <div className="row between">
        <div className="row">
          <button className="primary" disabled={!note.text.trim()} title="Select a line first to copy just that" onClick={async () => setCopied(await copy(part.trim() ? part : note.text) ? "yes" : "no")}>
            {copied === "yes" ? "Copied" : copied === "no" ? "Couldn't copy" : part.trim() ? "Copy selection" : "Copy text"}
          </button>
          <button disabled={blank} onClick={() => save([note], "txt")}>Save as .txt</button>
          <button disabled={blank} onClick={() => save([note], "md")}>Save as .md</button>
        </div>
        <button className="ghost danger" onClick={onDelete}>Delete</button>
      </div>
      {note.text.length >= MAX_NOTE && <p className="small muted">This note is full. Start a new one to write more.</p>}
    </section>
  );
}

export default function Notes() {
  const [notes, setNotes] = useStored<Note[]>(NOTES_KEY, []);
  const [openId, setOpen] = useStored<string>("noteOpen", "");
  const [q, setQ] = useState("");
  const [gone, setGone] = useState<{ note: Note; at: number }>();
  const now = useNow(30e3);
  const open = notes.find((n) => n.id === openId) ?? notes[0];
  const shown = findNotes(notes, q);

  function add() {
    setQ("");
    const blank = notes.find((n) => !n.title.trim() && !n.text.trim()); // use an empty one again
    if (blank) return setOpen(blank.id);
    const n = newNote();
    setNotes((l) => [n, ...l]);
    setOpen(n.id);
  }
  function remove(note: Note) {
    const at = notes.indexOf(note);
    setNotes((l) => l.filter((n) => n.id !== note.id));
    setOpen((notes[at + 1] ?? notes[at - 1])?.id ?? "");
    setGone(note.title.trim() || note.text.trim() ? { note, at } : undefined);
  }
  function undo() {
    if (!gone) return;
    setNotes((l) => [...l.slice(0, gone.at), gone.note, ...l.slice(gone.at)]);
    setOpen(gone.note.id);
    setGone(undefined);
  }

  return (
    <div className="page">
      <header className="page-head">
        <h2>Notes</h2>
        {notes.length > 0 && (
          <div className="row">
            {notes.length > 1 && <><span className="muted small">Save all notes</span><button onClick={() => save(notes, "txt")}>.txt</button><button onClick={() => save(notes, "md")}>.md</button></>}
            <button className="primary" onClick={add}>New note</button>
          </div>
        )}
      </header>
      {gone && <div className="card row between" role="status"><span>Deleted "{noteName(gone.note)}".</span><button onClick={undo}>Undo</button></div>}
      {!open ? (
        <section className="card wide empty">
          <h3>Keep your trade messages here</h3>
          <p className="muted">Save the WTB and WTS lines you paste into trade chat, a shopping list, builds to try, or anything else. Notes stay on this PC, and you can save them as .txt or .md files.</p>
          <button className="primary" onClick={add}>Write a note</button>
        </section>
      ) : (
        <div className="notes">
          <div className="note-list">
            {notes.length > 5 && <input type="search" value={q} placeholder="Search notes…" aria-label="Search notes" onChange={(e) => setQ(e.target.value)} />}
            {shown.map((n) => (
              <button key={n.id} className={`note-item${n.id === open.id ? " on" : ""}`} aria-current={n.id === open.id} onClick={() => setOpen(n.id)}>
                <b>{noteName(n)}</b><span className="muted small">{fmtAgo(n.at, Math.max(now, n.at))}</span>
              </button>
            ))}
            {!shown.length && <p className="muted small">No notes match "{q}".</p>}
          </div>
          <Editor key={open.id} note={open} onDelete={() => remove(open)} onChange={(p) => setNotes((l) => l.map((n) => (n.id === open.id ? { ...n, ...p, at: Date.now() } : n)))} />
        </div>
      )}
    </div>
  );
}
