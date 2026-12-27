// Renders the synthetic reward screen at a given resolution and runs the real scanner on it.
// Usage: npx electron scripts/dev/test-reward-scan.mjs
import { app, BrowserWindow } from "electron";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scanImage } from "../../electron/relicScanner.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const CASES = [
  { w: 2560, h: 1440, n: 4, items: ["Akstiletto Prime Barrel", "Forma Blueprint", "Trinity Prime Systems Blueprint", "Nikana Prime Blueprint"] },
  { w: 2560, h: 1440, n: 3, items: ["Wukong Prime Chassis Blueprint", "Braton Prime Stock", "Paris Prime Grip"] },
  { w: 2560, h: 1440, n: 2, items: ["Dual Kamas Prime Handle", "Fragor Prime Head"] },
  { w: 2560, h: 1440, n: 1, items: ["Aksomati Prime Link"] },
  { w: 1920, h: 1080, n: 4, items: ["Stradavar Prime Receiver", "Akbronco Prime Blueprint", "Forma Blueprint", "Nikana Prime Blueprint"] },
  { w: 3440, h: 1440, n: 4, items: ["Akstiletto Prime Barrel", "Forma Blueprint", "Braton Prime Stock", "Paris Prime Grip"] },
];

app.on("window-all-closed", () => { /* keep running between test windows */ });
app.whenReady().then(async () => {
  let pass = 0;
  for (const c of CASES) {
    const win = new BrowserWindow({ show: false, width: c.w, height: c.h, useContentSize: true, frame: false, webPreferences: { offscreen: true, zoomFactor: 1 } });
    const url = pathToFileURL(path.join(here, "reward-screen.html"));
    url.search = new URLSearchParams({ n: String(c.n), items: c.items.join("|") }).toString();
    await win.loadURL(url.href);
    // Lay the 1920-wide design out on the real resolution: 16:9 scales evenly; wider screens keep it centred.
    const zoom = c.h / 1080;
    await win.webContents.executeJavaScript(`document.body.style.zoom=${zoom};document.body.style.marginLeft='${(c.w - 1920 * zoom) / 2 / zoom}px';0`);
    await new Promise((r) => setTimeout(r, 300));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: c.w, height: c.h });
    fs.writeFileSync(path.join(process.env.TEMP || ".", `tenno-reward-test-${c.w}x${c.h}-${c.n}.png`), img.toPNG());
    const res = await scanImage(img);
    const got = res.slots.map((s) => s.match?.name ?? `?(${s.text.replace(/\s+/g, " ").slice(0, 30)})`);
    const ok = res.n === c.n && got.every((g, i) => g === c.items[i]);
    if (ok) pass++;
    console.log(`${ok ? "PASS" : "FAIL"} ${c.w}x${c.h} ${c.n} cards in ${res.ms}ms -> ${got.join(" | ")}`);
    win.destroy();
  }
  console.log(`${pass}/${CASES.length} passed`);
  app.quit();
});
