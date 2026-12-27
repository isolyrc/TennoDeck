// Riven card reader: screenshot -> find the riven cards (stat lines) -> read each card again, enlarged.
// Only looks at the screen, like the relic scanner.
import { nativeImage } from "electron";
import { ocrAvailable, ocrResult } from "./relicScanner.mjs";
import { locateCards, parseCard } from "../server/rivenParse.mjs";

/** Enlarged, inverted greyscale copy of part of the screen: small light-on-dark game text reads much better. */
function prepare(img, rect, scale = 3) {
  const { width: W, height: H } = img.getSize();
  const crop = img.crop({ x: Math.round(rect.x * W), y: Math.round(rect.y * H), width: Math.max(1, Math.round(rect.width * W)), height: Math.max(1, Math.round(rect.height * H)) });
  const { width: cw, height: ch } = crop.getSize();
  const big = crop.resize({ width: cw * scale, height: ch * scale, quality: "best" });
  const size = big.getSize();
  const px = Buffer.from(big.toBitmap()); // BGRA
  for (let i = 0; i < px.length; i += 4) {
    const g = 255 - Math.round(0.114 * px[i] + 0.587 * px[i + 1] + 0.299 * px[i + 2]);
    px[i] = px[i + 1] = px[i + 2] = g;
    px[i + 3] = 255;
  }
  return nativeImage.createFromBitmap(px, { width: size.width, height: size.height });
}

const inside = (b, r) => {
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
};

/** Every riven card on screen: { rect, title, stats, mr, rerolls }. */
export async function scanRivenImage(img) {
  if (!ocrAvailable()) throw new Error("Windows text recognition isn't available on this PC.");
  const started = Date.now();
  const first = await ocrResult(img);
  const found = locateCards(first.lines || []);
  const cards = [];
  for (const c of found) {
    const rough = parseCard((first.lines || []).filter((l) => inside(l.boundingBox, c.rect)));
    let close = null;
    try {
      const r = await ocrResult(prepare(img, c.rect));
      close = parseCard(r.lines || []);
    } catch { /* keep the rough read */ }
    const card = close && close.stats.length >= rough.stats.length ? close : rough;
    // A number the close read got without its decimal point: take the rough read's, if it has one.
    if (card === close) {
      for (const s of card.stats) {
        if (s.hasDecimal) continue;
        const alt = rough.stats.find((x) => x.hasDecimal && x.name.toLowerCase().replace(/[^a-z]/g, "") === s.name.toLowerCase().replace(/[^a-z]/g, ""));
        if (alt) Object.assign(s, { num: alt.num, hasDecimal: true });
      }
    }
    cards.push({ rect: c.rect, title: close?.title ?? rough.title, stats: card.stats, mr: close?.mr ?? rough.mr, rerolls: close?.rerolls ?? rough.rerolls });
  }
  // Left to right, like on screen.
  cards.sort((a, b) => a.rect.x - b.rect.x);
  return { cards, ms: Date.now() - started };
}
