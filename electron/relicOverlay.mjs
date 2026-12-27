// Desktop side of the relic reward overlay: hotkey, screen capture, and a transparent
// click-through window drawn over the game.
import { BrowserWindow, globalShortcut, screen } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { captureDisplay, ocrAvailable, scanImage } from "./relicScanner.mjs";
import { scanRivenImage } from "./rivenScanner.mjs";

export function setupRelicOverlay({ appUrl, userDir, bus, relics, rivens, game }) {
  const storeFile = path.join(userDir, "store.json");
  const DEFAULTS = { auto: true, instant: true, hotkey: "CommandOrControl+Shift+R", uiScale: 100, displayId: null, seconds: 15, saveScreenshot: false };
  const prefs = () => {
    try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(storeFile, "utf8")).relics }; } catch { return DEFAULTS; }
  };
  // Riven cycling: its own switch, hotkey and how long the grades stay up (you may take a while to pick).
  const RIVEN_DEFAULTS = { auto: true, hotkey: "CommandOrControl+Shift+K", seconds: 60 };
  const rivenPrefs = () => {
    try { return { ...RIVEN_DEFAULTS, ...JSON.parse(fs.readFileSync(storeFile, "utf8")).rivenCycle }; } catch { return RIVEN_DEFAULTS; }
  };

  let lastDisplay = null;
  relics.setScanner(async () => {
    const p = prefs();
    const { image, display } = await captureDisplay(p.displayId);
    lastDisplay = display;
    if (p.saveScreenshot) fs.writeFile(path.join(os.tmpdir(), "tenno-deck-last-reward-scan.png"), image.toPNG(), () => {});
    const res = await scanImage(image, { uiScale: p.uiScale / 100 });
    return { ...res, display: { id: display.id, bounds: display.bounds } };
  });

  rivens.setRivenScanner(async () => {
    const { image, display } = await captureDisplay(prefs().displayId);
    lastDisplay = display;
    if (prefs().saveScreenshot) fs.writeFile(path.join(os.tmpdir(), "tenno-deck-last-riven-scan.png"), image.toPNG(), () => {});
    const res = await scanRivenImage(image);
    return { ...res, display: { id: display.id, bounds: display.bounds } };
  });

  // ---------- overlay window ----------
  let overlay = null;
  let hideTimer = null;
  const ensureOverlay = () => {
    if (overlay && !overlay.isDestroyed()) return overlay;
    overlay = new BrowserWindow({
      show: false, frame: false, transparent: true, resizable: false, movable: false, focusable: false,
      skipTaskbar: true, hasShadow: false, alwaysOnTop: true, backgroundColor: "#00000000",
      webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.setIgnoreMouseEvents(true);
    overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    overlay.loadURL(`${appUrl}#overlay`);
    // Windows is reluctant to raise a window that has never been shown above a focused game,
    // so show it once (empty and off-screen) right after it loads.
    overlay.once("ready-to-show", () => {
      if (overlay.isVisible()) return;
      overlay.setBounds({ x: -10000, y: -10000, width: 10, height: 10 });
      overlay.showInactive();
      setTimeout(() => { if (!shown && !overlay.isDestroyed()) overlay.hide(); }, 300);
    });
    return overlay;
  };
  let shown = false; // "relic" | "riven" | false
  let raiseTimer = null;
  // Keep it above the game: borderless games can put themselves back on top.
  const raise = () => {
    if (!overlay || overlay.isDestroyed() || !shown) return;
    overlay.setAlwaysOnTop(true, "screen-saver", 1);
    overlay.moveTop();
  };
  const hide = () => {
    clearTimeout(hideTimer);
    clearInterval(raiseTimer);
    shown = false;
    if (overlay && !overlay.isDestroyed()) overlay.hide();
  };

  const show = (kind, result, seconds) => {
    const w = ensureOverlay();
    const display = screen.getAllDisplays().find((d) => d.id === result.display?.id) ?? lastDisplay ?? screen.getPrimaryDisplay();
    w.setBounds(display.bounds);
    shown = kind;
    w.showInactive();
    raise();
    clearInterval(raiseTimer);
    raiseTimer = setInterval(raise, 500);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, seconds * 1000);
  };
  bus.on("relic", (ev) => {
    if (ev.type === "hide") return shown === "relic" && hide();
    if (ev.type !== "result" || !ev.result.n) return;
    show("relic", ev.result, prefs().seconds);
  });
  bus.on("riven", (ev) => {
    if (ev.type === "hide") return shown === "riven" && hide();
    if (ev.type !== "result" || !ev.result.cards?.length) return;
    show("riven", ev.result, rivenPrefs().seconds);
  });
  // Make sure the overlay page is loaded before the first result arrives.
  if (ocrAvailable()) ensureOverlay();

  // ---------- settings that need the main process ----------
  let hotkey = null, rivenHotkey = null;
  const bind = (current, wanted, fn) => {
    if (current === wanted) return current;
    if (current) globalShortcut.unregister(current);
    try { if (wanted && globalShortcut.register(wanted, fn)) return wanted; } catch { /* invalid accelerator */ }
    return null;
  };
  const apply = () => {
    const p = prefs();
    relics.setAutoScan(p.auto);
    game.setInstantDetection(p.instant);
    hotkey = bind(hotkey, p.hotkey, () => relics.runScan({ reason: "hotkey" }).catch(() => {}));
    const rp = rivenPrefs();
    rivens.setRivenAuto(rp.auto);
    // The same key can't do both; the relic hotkey keeps it.
    rivenHotkey = bind(rivenHotkey, rp.hotkey && rp.hotkey !== hotkey ? rp.hotkey : null, () => rivens.runRivenScan({ reason: "hotkey" }).catch(() => {}));
  };
  apply();
  bus.on("relic:prefs", apply);
  return { hotkeyActive: () => hotkey, rivenHotkeyActive: () => rivenHotkey, ocr: ocrAvailable() };
}
