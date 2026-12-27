// In-app updates. New versions are published as GitHub releases (see "publish" in package.json).
// The app only looks for them; nothing is downloaded or installed until you click Update.
// Downloads are checked against the SHA-512 in the release's latest.yml before they run.
import { app } from "electron";
import electronUpdater from "electron-updater";

const { autoUpdater } = electronUpdater;
const EVERY = 4 * 3600e3;

/** Release notes as plain text (GitHub sends them as HTML). */
export function plainNotes(notes) {
  const s = Array.isArray(notes) ? notes.map((n) => n.note ?? "").join("\n") : String(notes ?? "");
  return s.replace(/<li[^>]*>/gi, "• ").replace(/<\/(li|p|h\d|ul|ol|div)>|<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 5000);
}

const friendly = (e) => {
  const m = String(e?.message ?? e);
  if (/ENOTFOUND|EAI_AGAIN|ERR_INTERNET|ERR_NAME|ETIMEDOUT|ECONN|ERR_CONNECTION|ERR_NETWORK/i.test(m)) return "Couldn't reach the update page. Check your connection and try again.";
  if (/\b404\b|No published versions|latest\.yml/i.test(m)) return "No updates have been published yet.";
  if (/sha512|checksum/i.test(m)) return "The download was damaged, so it wasn't installed. Try again.";
  return `The update failed: ${m.split("\n")[0].slice(0, 200)}`;
};

export function setupUpdater({ bus, testFeed }) {
  const portable = !!process.env.PORTABLE_EXECUTABLE_FILE; // runs from a temporary folder, so it can't replace itself
  const s = { version: app.getVersion(), supported: app.isPackaged, portable, status: "idle", latest: null, notes: "", percent: 0, checkedAt: null, error: null };
  const set = (patch) => { Object.assign(s, patch); bus.emit("update", { ...s }); };
  const state = () => ({ ...s });
  if (!s.supported) return { state, check: async () => state(), install: async () => state() };

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = null;
  if (testFeed) autoUpdater.setFeedURL({ provider: "generic", url: testFeed });
  autoUpdater.on("error", () => {}); // reported by the calls below
  autoUpdater.on("download-progress", (p) => { const percent = Math.floor(p.percent); if (percent !== s.percent) set({ percent }); });

  let checking = null;
  const busy = () => s.status === "downloading" || s.status === "installing";
  /** quiet: a background check, which says nothing when it fails. */
  const check = (quiet = false) => (busy() ? Promise.resolve(state()) : checking ??= (async () => {
    if (!quiet) set({ status: "checking", error: null });
    try {
      const r = await autoUpdater.checkForUpdates();
      const found = r?.isUpdateAvailable;
      set({ status: found ? "available" : "idle", latest: found ? r.updateInfo.version : null, notes: found ? plainNotes(r.updateInfo.releaseNotes) : "", checkedAt: Date.now(), error: null });
    } catch (e) {
      set({ status: s.latest ? "available" : "idle", error: quiet ? s.error : friendly(e) });
    } finally { checking = null; }
    return state();
  })());

  async function install() {
    if (portable || busy() || !s.latest) return state();
    set({ status: "downloading", percent: 0, error: null });
    (async () => {
      try {
        await autoUpdater.downloadUpdate();
        set({ status: "installing", percent: 100 });
        // Give the page a moment to say so; then close, install silently and start the new version.
        setTimeout(() => autoUpdater.quitAndInstall(true, true), 1200);
      } catch (e) { set({ status: "available", error: friendly(e) }); }
    })();
    return state();
  }

  setTimeout(() => check(true), 10e3);
  setInterval(() => check(true), EVERY).unref?.();
  return { state, check, install };
}
