// Worker thread that finds the inventory Warframe downloaded, in the game's memory.
//
// READ-ONLY by design, the same approach AlecaFrame uses:
//   - the process is opened with query + read rights only (no write, no code injection),
//   - nothing is ever written to the game, and nothing is sent to DE.
// It looks for the inventory JSON the game keeps after login / missions / relays, copies it,
// and returns the newest copy (inventory XP only goes up, so the highest total is the newest).
import { parentPort, workerData } from "node:worker_threads";
import koffi from "koffi";

const kernel32 = koffi.load("kernel32.dll");
const MBI = koffi.struct("MEMORY_BASIC_INFORMATION", {
  BaseAddress: "uint64",
  AllocationBase: "uint64",
  AllocationProtect: "uint32",
  PartitionId: "uint16",
  RegionSize: "uint64",
  State: "uint32",
  Protect: "uint32",
  Type: "uint32",
});
// Win32 BOOL is 4 bytes: always int32.
const OpenProcess = kernel32.func("OpenProcess", "void *", ["uint32", "int32", "uint32"]);
const CloseHandle = kernel32.func("CloseHandle", "int32", ["void *"]);
const VirtualQueryEx = kernel32.func("VirtualQueryEx", "size_t", ["void *", "uintptr", koffi.out(koffi.pointer(MBI)), "size_t"]);
const ReadProcessMemory = kernel32.func("ReadProcessMemory", "int32", ["void *", "uintptr", "void *", "size_t", "void *"]);
const GetLastError = kernel32.func("GetLastError", "uint32", []);

const PROCESS_QUERY_INFORMATION = 0x0400;
const PROCESS_VM_READ = 0x0010;
const MEM_COMMIT = 0x1000;
const MEM_PRIVATE = 0x20000;
const PAGE_NOACCESS = 0x01;
const PAGE_GUARD = 0x100;
const READABLE = 0x02 | 0x04 | 0x08 | 0x20 | 0x40 | 0x80; // READONLY, READWRITE, WRITECOPY, EXECUTE_READ(WRITE), EXECUTE_WRITECOPY
const MAX_ADDRESS = 0x7fffffffffffn;
const CHUNK = 16 * 1024 * 1024;
const OVERLAP = 64;
const MAX_JSON_BYTES = 96 * 1024 * 1024;

// The game doesn't keep the inventory as one tidy object (its start is split up in memory), so each
// section is collected on its own: every top-level array we use, plus a few numbers.
const { pid } = workerData;
const SECTIONS = new Set(["XPInfo", "MiscItems", "Recipes", "Consumables", "LevelKeys", "FusionTreasures", "RawUpgrades", "Upgrades",
  "Suits", "LongGuns", "Pistols", "Melee", "SpaceSuits", "SpaceGuns", "SpaceMelee", "Sentinels", "SentinelWeapons",
  "KubrowPets", "MoaPets", "MechSuits", "OperatorAmps", "Hoverboards"]);
const ARRAY_START = Buffer.from('":[{"'); // every non-empty section is an array of objects
const SCALARS = ["PlayerLevel", "PremiumCredits", "RegularCredits", "FusionPoints"].map((k) => [k, Buffer.from(`"${k}":`)]);

const chunk = Buffer.alloc(CHUNK);
const hProc = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid);
if (!hProc) {
  const gle = GetLastError();
  parentPort.postMessage({ type: "error", message: gle === 5 ? "access-denied" : `OpenProcess failed (${gle})` });
  process.exit(0);
}

function read(addr, buf, len) {
  return ReadProcessMemory(hProc, addr, buf, len, null) !== 0;
}

const PAGE = 4096n;
const BIG_BLOCK = 256 * 1024;
const scratch = Buffer.alloc(BIG_BLOCK);

/** Reads as much as possible from `addr`: a big block, or up to the next page boundary(s) near a region's end. */
function readSome(addr) {
  if (read(addr, scratch, BIG_BLOCK)) return scratch.subarray(0, BIG_BLOCK);
  const toPage = Number(PAGE - (addr % PAGE));
  if (read(addr, scratch, toPage)) return scratch.subarray(0, toPage);
  return null;
}

/** Copies one complete JSON value (object or array) starting at `addr` (bracket matching, string-aware). */
function extractJson(addr, wide = false) {
  const unit = wide ? 2 : 1;
  const parts = [];
  let depth = 0, inStr = false, esc = false, total = 0;
  while (total < MAX_JSON_BYTES) {
    const block = readSome(addr + BigInt(total));
    if (!block || block.length < unit) return null;
    for (let i = 0; i + unit - 1 < block.length; i += unit) {
      const c = wide ? block.readUInt16LE(i) : block[i];
      if (c === 0) return null; // ran into freed / unrelated memory
      if (inStr) {
        if (esc) esc = false;
        else if (c === 92) esc = true; // backslash
        else if (c === 34) inStr = false; // quote
      } else if (c === 34) inStr = true;
      else if (c === 123 || c === 91) depth++; // { [
      else if ((c === 125 || c === 93) && --depth === 0) { // } ]
        parts.push(block.subarray(0, i + unit));
        const buf = Buffer.concat(parts.map((p) => Buffer.from(p)));
        return wide ? buf.toString("utf16le") : buf.toString("utf8");
      }
    }
    parts.push(Buffer.from(block));
    total += block.length;
  }
  return null;
}

/** extractJson on a buffer already copied out of the game (no further reads). */
function extractFromBuffer(buf, start) {
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < buf.length; i++) {
    const c = buf[i];
    if (c === 0) return null;
    if (inStr) {
      if (esc) esc = false;
      else if (c === 92) esc = true;
      else if (c === 34) inStr = false;
    } else if (c === 34) inStr = true;
    else if (c === 123 || c === 91) depth++;
    else if ((c === 125 || c === 93) && --depth === 0) return buf.toString("utf8", start, i + 1);
  }
  return null;
}

const xpSum = (arr) => arr.reduce((n, e) => n + (Number(e?.XP) || 0), 0);

const started = Date.now();
const MAX_MS = 60e3; // give up by ourselves, so the game's handle is always closed
let tooLong = false;
let regions = 0, bytes = 0, hits = 0, windows = 0, firstWindowMs = null;
const found = new Map(); // section -> [{ at, value }]
const scalars = new Map(); // name -> [numbers]
const seenAt = new Set();

function addSection(key, at, text) {
  if (!text) return;
  try {
    const value = JSON.parse(text);
    if (!Array.isArray(value) || typeof value[0]?.ItemType !== "string") return;
    const list = found.get(key) ?? [];
    list.push({ at, value });
    found.set(key, list);
  } catch { /* partial or overwritten copy */ }
}

/** Every section start ("Key":[{") in a buffer that was copied from `base`; extract(i) copies the array at i. */
function scanSections(view, base, extract) {
  for (let i = view.indexOf(ARRAY_START); i >= 0; i = view.indexOf(ARRAY_START, i + 1)) {
    const q = view.lastIndexOf(34, i - 1); // opening quote of the key
    if (q < 0 || i - q > 24) continue;
    const key = view.toString("latin1", q + 1, i);
    if (!SECTIONS.has(key)) continue;
    const at = base + BigInt(i + 2); // the "["
    if (seenAt.has(at)) continue;
    seenAt.add(at);
    hits++;
    addSection(key, at, extract(i + 2));
  }
}

/** Offset of the first section start in a buffer, or -1. */
function firstSection(view) {
  for (let i = view.indexOf(ARRAY_START); i >= 0; i = view.indexOf(ARRAY_START, i + 1)) {
    const q = view.lastIndexOf(34, i - 1);
    if (q >= 0 && i - q <= 24 && SECTIONS.has(view.toString("latin1", q + 1, i))) return i;
  }
  return -1;
}

function scanScalars(view) {
  for (const [name, m] of SCALARS) {
    for (let i = view.indexOf(m); i >= 0; i = view.indexOf(m, i + 1)) {
      const num = /^\d{1,12}/.exec(view.toString("latin1", i + m.length, i + m.length + 13));
      if (!num) continue;
      // Platinum also shows up in trade and wallet data; the inventory copy is followed by PrimeTokens.
      if (name === "PremiumCredits" && !view.toString("latin1", i + m.length + num[0].length, i + m.length + num[0].length + 14).startsWith(',"PrimeTokens"')) continue;
      const l = scalars.get(name) ?? [];
      l.push(Number(num[0]));
      scalars.set(name, l);
    }
  }
}

// The downloaded inventory text sits in a row of small (64-256 KB) heap blocks, which the game starts
// reusing within seconds. So: look at small blocks first, and as soon as one holds a section, copy the
// whole neighbourhood in one go and take every section from that copy.
const WINDOW = 4 * 1024 * 1024;
const windowsDone = []; // [from, to) address ranges already copied
const inWindow = (a) => windowsDone.some(([f, t]) => a >= f && a < t);
function grabWindow(center, list) {
  const from = center - BigInt(WINDOW / 2), to = center + BigInt(WINDOW / 2);
  const parts = list.filter((r) => r.base < to && r.base + r.size > from).sort((a, b) => (a.base < b.base ? -1 : 1));
  if (!parts.length) return;
  if (!windows) firstWindowMs = Date.now() - started;
  windows++;
  const lo = parts[0].base > from ? parts[0].base : from;
  const hiEnd = parts[parts.length - 1].base + parts[parts.length - 1].size;
  const hi = hiEnd < to ? hiEnd : to;
  const buf = Buffer.alloc(Number(hi - lo)); // gaps stay zero, which ends any JSON running into them
  for (const r of parts) {
    const s = r.base > lo ? r.base : lo, e = (r.base + r.size < hi ? r.base + r.size : hi);
    if (e > s) read(s, buf.subarray(Number(s - lo), Number(e - lo)), Number(e - s));
  }
  windowsDone.push([lo, hi]);
  bytes += buf.length;
  scanSections(buf, lo, (i) => extractFromBuffer(buf, i));
  scanScalars(buf);
}

try {
  // Every readable private block, smallest first (where the inventory text lives), then by address.
  const list = [];
  const mbi = {};
  let addr = 0n;
  while (addr < MAX_ADDRESS && !tooLong) {
    tooLong = Date.now() - started > MAX_MS;
    if (!VirtualQueryEx(hProc, addr, mbi, koffi.sizeof(MBI))) break;
    const base = BigInt(mbi.BaseAddress);
    const size = BigInt(mbi.RegionSize);
    if (mbi.State === MEM_COMMIT && mbi.Type === MEM_PRIVATE && (mbi.Protect & READABLE) && !(mbi.Protect & (PAGE_GUARD | PAGE_NOACCESS))) list.push({ base, size });
    const next = base + size;
    if (next <= addr) break;
    addr = next;
  }
  const SMALL = 1024n * 1024n;
  const order = [...list.filter((r) => r.size <= SMALL), ...list.filter((r) => r.size > SMALL)];
  for (const r of order) {
    if (tooLong) break;
    regions++;
    for (let off = 0n; off < r.size && !tooLong; off += BigInt(CHUNK - OVERLAP)) {
      tooLong = Date.now() - started > MAX_MS;
      if (inWindow(r.base + off) && inWindow(r.base + off + BigInt(Math.min(CHUNK, Number(r.size - off))) - 1n)) continue;
      const len = Number(r.size - off < BigInt(CHUNK) ? r.size - off : BigInt(CHUNK));
      if (!read(r.base + off, chunk, len)) continue;
      bytes += len;
      const view = chunk.subarray(0, len);
      const sec = r.size <= SMALL ? firstSection(view) : -1;
      if (sec >= 0) {
        // A section in a small block: copy its whole neighbourhood now, before the game reuses it.
        grabWindow(r.base + off + BigInt(sec), list);
        continue;
      }
      scanSections(view, r.base + off, (i) => extractJson(r.base + off + BigInt(i)));
      scanScalars(view);
    }
  }
} finally {
  CloseHandle(hProc);
}

// Newest XP list = highest total (XP only goes up). Other sections: the biggest copy stored near it
// (the same download). Smaller lists with the same name exist elsewhere, e.g. "Upgrades" in a trade.
const xpCopies = found.get("XPInfo") ?? [];
const anchor = xpCopies.reduce((b, c) => (!b || xpSum(c.value) > xpSum(b.value) ? c : b), null);
let text = null;
if (anchor) {
  const inv = { XPInfo: anchor.value };
  const NEAR = 256n << 20n;
  const dist = (c) => (c.at > anchor.at ? c.at - anchor.at : anchor.at - c.at);
  const better = (b, c) => !b || c.value.length > b.value.length || (c.value.length === b.value.length && dist(c) < dist(b));
  for (const [key, list] of found) {
    if (key === "XPInfo") continue;
    const near = list.filter((c) => dist(c) <= NEAR);
    inv[key] = (near.length ? near : list).reduce((b, c) => (better(b, c) ? c : b), null).value;
  }
  for (const [name, l] of scalars) inv[name] = Math.max(...l);
  text = JSON.stringify(inv);
}

if (tooLong) parentPort.postMessage({ type: "error", message: "Reading took too long and was stopped." });
else parentPort.postMessage({
  type: "done",
  text,
  stats: { ms: Date.now() - started, regions, mb: Math.round(bytes / 1048576), hits, windows, firstWindowMs, candidates: xpCopies.length, sections: found.size },
});
