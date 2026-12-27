// Relic reward scanner: screenshot -> crop each reward card's name -> Windows OCR -> match.
// No game memory is read; it only looks at the screen, like WFInfo.
//
// Card layout ratios (16:9, aspect and UI-scale correction) are taken from WFHelper
// (https://github.com/WFHelper/wfhelper, services/rewardScannerImage.ts):
//   MIT License, Copyright (c) 2026 WFHelper. See THIRD_PARTY_NOTICES.md.
import { desktopCapturer, screen } from "electron";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { bestMatch } from "../server/relicMatch.mjs";

const require = createRequire(import.meta.url);
let recognize = null;
try { ({ recognize } = require("@napi-rs/system-ocr")); } catch { /* not on Windows / not installed */ }
export const ocrAvailable = () => !!recognize;

// Card x positions for 1-4 reward cards; width 0.122 of the screen (16:9 reference).
const LAYOUTS = {
  1: [0.439],
  2: [0.3755, 0.5025],
  3: [0.312, 0.439, 0.566],
  4: [0.245, 0.372, 0.499, 0.626],
};
const CARD_WIDTH = 0.122;
// The item name sits in the lower part of the card, just above the coloured bar (y ~0.431).
const TITLE_TOP = 0.35;
const TITLE_HEIGHT = 0.083;
const REFERENCE_ASPECT = 16 / 9;
const REFERENCE_UI_SCALE = 0.99;

function aspectScale(w, h) {
  const refW = h * REFERENCE_ASPECT, refH = w / REFERENCE_ASPECT;
  return { sx: refW < w ? refW / w : 1, sy: refH < h ? refH / h : 1 };
}

/** Name rectangles (as screen fractions) for an n-card row. */
export function slotRects(n, w, h, uiScale = 1) {
  const { sx, sy } = aspectScale(w, h);
  const ui = Math.min(1, Math.max(0.25, uiScale)) / REFERENCE_UI_SCALE;
  return LAYOUTS[n].map((x) => {
    let r = { x, y: TITLE_TOP, width: CARD_WIDTH, height: TITLE_HEIGHT };
    r = { x: 0.5 + (r.x - 0.5) * ui, y: 0.5 + (r.y - 0.5) * ui, width: r.width * ui, height: r.height * ui };
    return { x: 0.5 + (r.x - 0.5) * sx, y: 0.5 + (r.y - 0.5) * sy, width: r.width * sx, height: r.height * sy };
  });
}

const tmpFiles = [];
/** Windows OCR of a nativeImage: { text, lines: [{ text, boundingBox (0..1 of the image) }] }. */
export async function ocrResult(img) {
  const file = path.join(os.tmpdir(), `tenno-deck-ocr-${process.pid}-${tmpFiles.length % 8}.png`);
  if (tmpFiles.length < 8) tmpFiles.push(file);
  await fs.writeFile(file, img.toPNG());
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    return await recognize(file, null, null, ctrl.signal);
  } finally {
    clearTimeout(timer);
  }
}
const ocrImage = async (img) => (await ocrResult(img)).text || "";

async function readSlot(img, rect) {
  const { width: W, height: H } = img.getSize();
  const crop = img.crop({ x: Math.round(rect.x * W), y: Math.round(rect.y * H), width: Math.round(rect.width * W), height: Math.round(rect.height * H) });
  // Small text reads better enlarged.
  const { width: cw } = crop.getSize();
  const big = cw < 500 ? crop.resize({ width: cw * 2, quality: "best" }) : crop;
  const text = await ocrImage(big);
  return { text, match: bestMatch(text) };
}

/**
 * Finds 1-4 reward cards in a screenshot. Tries the 4-card layout first and gives up on a
 * layout as soon as its first card has no readable name, so most scans need only a few OCR calls.
 */
export async function scanImage(img, { uiScale = 1 } = {}) {
  if (!recognize) throw new Error("Windows text recognition isn't available on this PC.");
  const started = Date.now();
  const { width: W, height: H } = img.getSize();
  let best = null;
  for (const n of [4, 3, 2, 1]) {
    const rects = slotRects(n, W, H, uiScale);
    const slots = [];
    for (let i = 0; i < rects.length; i++) {
      const r = await readSlot(img, rects[i]);
      slots.push({ ...r, rect: rects[i] });
      if (i === 0 && !r.match) break;
    }
    const found = slots.filter((s) => s.match).length;
    if (found === n) return { n, slots, ms: Date.now() - started, size: { W, H } };
    if (found > 0 && (!best || found > best.found)) best = { n, slots, found };
  }
  return best ? { n: best.n, slots: best.slots, partial: true, ms: Date.now() - started, size: { W, H } } : { n: 0, slots: [], ms: Date.now() - started, size: { W, H } };
}

/** Full-resolution screenshot of a display (defaults to the primary one). */
export async function captureDisplay(displayId) {
  const display = screen.getAllDisplays().find((d) => String(d.id) === String(displayId)) ?? screen.getPrimaryDisplay();
  const size = { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) };
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
  const src = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
  if (!src) throw new Error("Could not capture the screen.");
  return { image: src.thumbnail, display };
}
