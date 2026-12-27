// Tenno Deck desktop shell: runs the local server in-process and shows it in a native window.
import { app, BrowserWindow, Menu, Notification, Tray, globalShortcut, nativeImage, nativeTheme, safeStorage, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Set only when building a throwaway copy to test updating: { dir, feed }. It keeps its own data,
// leaves the game alone and stays hidden. Never present in a real build.
const TEST = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).tennoTest ?? null;
if (TEST) process.env.TENNO_NO_GAME = "1";
else process.env.TENNO_MEMORY = "1"; // the desktop app can read the inventory from the running game
const APP_TITLE = "Tenno Deck";
// TENNO_USER_DIR lets a test copy run next to your installed one (separate data and instance lock).
// There used to be a second version, "Tenno Deck B". This app is its successor, so it keeps B's data folder and app ID.
const APP_ID = TEST ? "com.tennodeck.updatetest" : "com.tennodeck.app.b";
if (process.env.TENNO_USER_DIR) app.setPath("userData", process.env.TENNO_USER_DIR);
else if (app.isPackaged) app.setPath("userData", path.join(app.getPath("appData"), TEST ? TEST.dir : "tenno-deck-b"));
const USER_DIR = app.getPath("userData");
process.env.TENNO_DATA_DIR = USER_DIR; // must be set before the server module loads
const ICON = path.join(ROOT, "build", "icon.png");
const PREFS_FILE = path.join(USER_DIR, "window.json");

const readPrefs = () => {
  try { return JSON.parse(fs.readFileSync(PREFS_FILE, "utf8")); } catch { return {}; }
};
const writePrefs = (p) => {
  try { fs.mkdirSync(USER_DIR, { recursive: true }); fs.writeFileSync(PREFS_FILE, JSON.stringify(p)); } catch { /* ignore */ }
};
let prefs = { closeToTray: true, alwaysOnTop: false, ...readPrefs() };

// The look chosen in Settings: the title bar and the empty window match it before the page has loaded.
const WINDOW_COLOR = { classic: "#0c1016", midnight: "#060708", light: "#f3f1ec" };
const savedTheme = () => {
  try { const t = JSON.parse(fs.readFileSync(path.join(USER_DIR, "store.json"), "utf8")).theme; return t in WINDOW_COLOR ? t : "classic"; } catch { return "classic"; }
};

// First run: carry over settings from the old standard version, if it was used.
function migrateStore() {
  if (fs.existsSync(path.join(USER_DIR, "store.json"))) return;
  const fromDir = path.join(app.getPath("appData"), "tenno-deck");
  const files = ["store.json", "inventory.json"];
  fs.mkdirSync(USER_DIR, { recursive: true });
  for (const f of files) {
    const src = path.join(fromDir, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(USER_DIR, f));
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;
  let tray = null;
  let quitting = false;

  const show = () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };

  app.on("second-instance", show);
  app.on("before-quit", () => { quitting = true; });

  app.whenReady().then(async () => {
    app.setAppUserModelId(APP_ID); // needed for Windows notifications
    if (!TEST) migrateStore();
    // Encrypt the warframe.market session token with Windows' per-user encryption (DPAPI).
    if (safeStorage.isEncryptionAvailable()) {
      globalThis.__tennoSecrets = {
        encrypt: (s) => safeStorage.encryptString(s).toString("base64"),
        decrypt: (b) => safeStorage.decryptString(Buffer.from(b, "base64")),
      };
    }
    const { startServer } = await import("../server/index.mjs");
    const game = await import("../server/game.mjs");
    const { bus } = game;
    const relics = await import("../server/relics.mjs");
    const { setupUpdater } = await import("./updater.mjs");
    globalThis.__tennoUpdate = setupUpdater({ bus, testFeed: TEST?.feed });
    const port = await startServer(TEST ? 5197 : 0);
    const appUrl = `http://127.0.0.1:${port}/`;
    const icon = nativeImage.createFromPath(ICON);
    const { setupRelicOverlay } = await import("./relicOverlay.mjs");
    const rivens = await import("../server/rivenCycle.mjs");
    const relicOverlay = setupRelicOverlay({ appUrl, userDir: USER_DIR, bus, relics, rivens, game });
    globalThis.__tennoRelicHotkey = relicOverlay.hotkeyActive;
    globalThis.__tennoRivenHotkey = relicOverlay.rivenHotkeyActive;
    app.on("will-quit", () => globalShortcut.unregisterAll());

    Menu.setApplicationMenu(null);
    const theme = savedTheme();
    nativeTheme.themeSource = theme === "light" ? "light" : "dark";
    const b = prefs.bounds || {};
    win = new BrowserWindow({
      width: b.width || 1280, height: b.height || 860, x: b.x, y: b.y,
      minWidth: 720, minHeight: 500,
      backgroundColor: WINDOW_COLOR[theme],
      title: APP_TITLE,
      icon,
      alwaysOnTop: prefs.alwaysOnTop,
      show: false,
      // backgroundThrottling off so alert sounds and watchers keep working while hidden in the tray.
      webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });

    // Native Windows notification for in-game whispers (the page plays the sound).
    bus.on("whisper", (w) => {
      let prefs = {};
      try { prefs = JSON.parse(fs.readFileSync(path.join(USER_DIR, "store.json"), "utf8")).alerts ?? {}; } catch { /* defaults */ }
      if (prefs.whisper === false) return;
      if (Notification.isSupported()) {
        const n = new Notification({
          title: `Whisper from ${w.from}`,
          body: w.test ? "This is a test alert from Tenno Deck." : "Someone messaged you in Warframe.",
          icon,
          silent: true, // Tenno Deck plays its own, louder sound
        });
        n.on("click", show);
        n.show();
      }
      if (win && !win.isFocused()) win.flashFrame(true);
    });
    // Orders updated after an in-game trade.
    bus.on("wfm:trade", (t) => {
      const done = t.items.filter((i) => i.done);
      if (!done.length || !Notification.isSupported()) return;
      const n = new Notification({
        title: "warframe.market updated",
        body: done.map((i) => `${i.type === "sell" ? "Sold" : "Bought"} ${i.done}× ${i.name} (${i.note})`).join("\n"),
        icon,
        silent: true,
      });
      n.on("click", show);
      n.show();
    });
    // Notifications the page asks for (Steel Path Cascade).
    bus.on("notify", ({ title, body }) => {
      if (!title || !Notification.isSupported()) return;
      const n = new Notification({ title, body, icon, silent: true }); // the page plays the sound
      n.on("click", show);
      n.show();
    });
    if (prefs.maximized) win.maximize();
    win.once("ready-to-show", () => { if (!TEST) win.show(); });
    win.on("page-title-updated", (e) => e.preventDefault());
    win.loadURL(`${appUrl}?theme=${theme}`);

    // Links to other sites open in your normal browser.
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
      return { action: "deny" };
    });
    win.webContents.on("will-navigate", (e, url) => {
      if (!url.startsWith(appUrl)) { e.preventDefault(); shell.openExternal(url); }
    });
    // Ctrl+Shift+I opens dev tools, F5 reloads.
    win.webContents.on("before-input-event", (e, input) => {
      if (input.type !== "keyDown") return;
      if (input.control && input.shift && input.key.toLowerCase() === "i") win.webContents.toggleDevTools();
      if (input.key === "F5") win.webContents.reload();
    });

    const saveBounds = () => {
      if (!win || win.isMinimized()) return;
      prefs = { ...prefs, maximized: win.isMaximized(), bounds: win.isMaximized() ? prefs.bounds : win.getBounds() };
      writePrefs(prefs);
    };
    win.on("resize", saveBounds);
    win.on("move", saveBounds);
    win.on("close", (e) => {
      saveBounds();
      if (prefs.closeToTray && !quitting) {
        e.preventDefault();
        win.hide();
      }
    });
    win.on("closed", () => { win = null; });

    const buildMenu = () => Menu.buildFromTemplate([
      { label: `Open ${APP_TITLE}`, click: show },
      { type: "separator" },
      {
        label: "Always on top", type: "checkbox", checked: prefs.alwaysOnTop,
        click: (m) => { prefs.alwaysOnTop = m.checked; win?.setAlwaysOnTop(m.checked); writePrefs(prefs); },
      },
      {
        label: "Keep running in tray when closed", type: "checkbox", checked: prefs.closeToTray,
        click: (m) => { prefs.closeToTray = m.checked; writePrefs(prefs); },
      },
      {
        label: "Start with Windows", type: "checkbox", checked: app.getLoginItemSettings().openAtLogin,
        enabled: app.isPackaged,
        click: (m) => app.setLoginItemSettings({ openAtLogin: m.checked }),
      },
      { type: "separator" },
      { label: "Quit", click: () => { quitting = true; app.quit(); } },
    ]);

    // The same switches as in the tray menu, for the Settings page.
    globalThis.__tennoApp = {
      get: () => ({ openAtLogin: app.getLoginItemSettings().openAtLogin, canOpenAtLogin: app.isPackaged && !TEST, closeToTray: prefs.closeToTray, alwaysOnTop: prefs.alwaysOnTop }),
      set: (p) => {
        if (typeof p.openAtLogin === "boolean" && app.isPackaged && !TEST) app.setLoginItemSettings({ openAtLogin: p.openAtLogin });
        if (typeof p.closeToTray === "boolean") prefs.closeToTray = p.closeToTray;
        if (typeof p.alwaysOnTop === "boolean") { prefs.alwaysOnTop = p.alwaysOnTop; win?.setAlwaysOnTop(p.alwaysOnTop); }
        if (p.theme in WINDOW_COLOR) { nativeTheme.themeSource = p.theme === "light" ? "light" : "dark"; win?.setBackgroundColor(WINDOW_COLOR[p.theme]); }
        writePrefs(prefs);
        tray?.setContextMenu(buildMenu());
        return globalThis.__tennoApp.get();
      },
    };

    if (TEST) return;
    tray = new Tray(icon.resize({ width: 16, height: 16 }));
    tray.setToolTip(APP_TITLE);
    tray.setContextMenu(buildMenu());
    tray.on("click", show);
  });

  app.on("window-all-closed", () => app.quit());
}
