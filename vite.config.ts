import { defineConfig, type Connect, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// The app's local API, for `npm run dev`. Loaded only when serving: importing it starts the game and
// market watchers, which would keep `vite build` from ever finishing.
async function useApi(middlewares: Connect.Server) {
  // @ts-ignore plain JS module shared with the standalone server
  const { handle } = await import("./server/handler.mjs");
  middlewares.use(async (req, res, next) => {
    if (!(await handle(req, res))) next();
  });
}

const localApi = (): Plugin => ({
  name: "tenno-deck-api",
  configureServer: (server) => useApi(server.middlewares),
  configurePreviewServer: (server) => useApi(server.middlewares),
});

export default defineConfig({
  plugins: [react(), localApi()],
  server: { port: 5177, host: "127.0.0.1" },
});
