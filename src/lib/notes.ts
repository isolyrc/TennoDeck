// Your own notes, saved with your settings on this PC, and exporting them as text or Markdown.
export interface Note { id: string; title: string; text: string; at: number }
export type NoteFormat = "txt" | "md";
export const NOTES_KEY = "notes";
export const MAX_NOTE = 20_000; // characters

export const newNote = (): Note => ({ id: crypto.randomUUID(), title: "", text: "", at: Date.now() });

const firstLine = (s: string) => s.split("\n").find((l) => l.trim())?.trim() ?? "";
/** The title, or else the first line, for the list and the file name. */
export const noteName = (n: Note) => n.title.trim() || firstLine(n.text).slice(0, 80) || "New note";

/** Notes that hold every word of the search. */
export function findNotes(list: Note[], q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((n) => { const s = `${n.title}\n${n.text}`.toLowerCase(); return words.every((w) => s.includes(w)); });
}

/** Markdown joins lines that follow each other, so plain lines get two spaces at the end to stay apart. */
export function keepLines(text: string) {
  const block = /^\s*([-*+>|#]|\d+[.)]\s|```|~~~)/;
  let code = false;
  return text.split("\n").map((l, i, all) => {
    if (/^\s*(```|~~~)/.test(l)) { code = !code; return l; }
    const next = all[i + 1];
    return code || !l.trim() || !next?.trim() || block.test(l) || block.test(next) ? l : `${l.trimEnd()}  `;
  }).join("\n");
}

function one(n: Note, format: NoteFormat, level: string, untitled: string) {
  const title = n.title.trim() || untitled, text = n.text.replace(/\r\n?/g, "\n").replace(/^\n+/, "").trimEnd();
  const head = !title ? "" : format === "md" ? `${level} ${title}` : `${title}\n${"-".repeat(Math.min(title.length, 60))}`;
  return [head, format === "md" ? keepLines(text) : text].filter(Boolean).join(format === "md" ? "\n\n" : "\n");
}

export function exportNotes(list: Note[], format: NoteFormat): string {
  const out = list.length === 1
    ? one(list[0], format, "#", "")
    : [...(format === "md" ? ["# Tenno Deck notes"] : []), ...list.map((n) => one(n, format, "##", "Untitled note"))].join(format === "md" ? "\n\n" : "\n\n\n");
  return format === "txt" ? `${out}\n`.replace(/\n/g, "\r\n") : `${out}\n`;
}

/** A file name Windows accepts. */
export function noteFile(list: Note[], format: NoteFormat) {
  const base = list.length === 1 ? noteName(list[0]) : "Tenno Deck notes";
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[. ]+$/, "").replace(/^\.+/, "");
  return `${!clean || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? "Note" : clean}.${format}`;
}
