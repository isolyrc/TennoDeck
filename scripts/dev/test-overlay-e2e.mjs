// End-to-end check on the real screen: shows the synthetic reward screen full screen, runs the
// real capture -> OCR -> price -> overlay path, then screenshots the result.
// Usage: npm run build && npx electron scripts/dev/test-overlay-e2e.mjs
import { app, BrowserWindow, screen } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmpUser = fs.mkdtempSync(path.join(os.tmpdir(), "tenno-e2e-"));
process.env.TENNO_DATA_DIR = tmpUser;
app.setPath("userData", tmpUser);
app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const { startServer } = await import("../../server/index.mjs");
  const game = await import("../../server/game.mjs");
  const relics = await import("../../server/relics.mjs");
  const { setupRelicOverlay } = await import("../../electron/relicOverlay.mjs");
  const { captureDisplay } = await import("../../electron/relicScanner.mjs");
  const port = await startServer(0);
  setupRelicOverlay({ appUrl: `http://127.0.0.1:${port}/`, userDir: tmpUser, bus: game.bus, relics, game });

  const d = screen.getPrimaryDisplay();
  const items = ["Akstiletto Prime Barrel", "Forma Blueprint", "Trinity Prime Systems Blueprint", "Nikana Prime Blueprint"];
  const fake = new BrowserWindow({ ...d.bounds, frame: false, show: false, alwaysOnTop: true, skipTaskbar: true });
  const url = pathToFileURL(path.join(here, "reward-screen.html"));
  url.search = new URLSearchParams({ n: "4", items: items.join("|") }).toString();
  await fake.loadURL(url.href);
  const zoom = d.size.height / 1080;
  await fake.webContents.executeJavaScript(`document.body.style.zoom=${zoom};document.body.style.marginLeft='${(d.size.width - 1920 * zoom) / 2 / zoom}px';0`);
  fake.setFullScreen(true);
  fake.show();
  await new Promise((r) => setTimeout(r, 1500));

  const t0 = Date.now();
  const result = await relics.runScan({ reason: "e2e" });
  console.log(`scan+prices took ${Date.now() - t0} ms; display ${d.size.width}x${d.size.height} @${d.scaleFactor}x`);
  for (const s of result.slots) console.log(`  ${s.name ?? "?"} -> ${s.plat ?? "-"}p, ${s.ducats ?? "-"} ducats`);
  await new Promise((r) => setTimeout(r, 1500));
  const shot = await captureDisplay(d.id);
  const out = path.join(os.tmpdir(), "tenno-overlay-e2e.png");
  fs.writeFileSync(out, shot.image.resize({ width: 1600 }).toPNG());
  console.log("overlay screenshot:", out);
  app.exit(0);
});
