// Standalone server: serves the built app (dist/) plus the API handler.
// Used by the desktop app (electron/main.mjs) and by `npm start` / the .bat launcher.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { handle } from "./handler.mjs";

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".webp": "image/webp",
};

/** Starts the server on 127.0.0.1. Pass port 0 for a random free port. Resolves to the port used. */
export function startServer(port = 5177) {
  const server = http.createServer(async (req, res) => {
    if (await handle(req, res)) return;
    const rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(DIST, rel);
    if (!file.startsWith(DIST)) return res.writeHead(403).end();
    try {
      if ((await fs.stat(file)).isDirectory()) file = path.join(file, "index.html");
    } catch {
      file = path.join(DIST, "index.html"); // SPA fallback
    }
    try {
      const body = await fs.readFile(file);
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" }).end(body);
    } catch {
      res.writeHead(404).end("Build the app first: npm run build");
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server.address().port));
  });
}

// Run directly: node server/index.mjs
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const port = await startServer(Number(process.env.PORT) || 5177);
  console.log(`Tenno Deck running at http://localhost:${port}`);
}
