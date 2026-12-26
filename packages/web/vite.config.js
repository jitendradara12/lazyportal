import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { offlinePage } from "./scripts/offline-page.mjs";
import { offlineShell } from "./scripts/offline-shell.mjs";
import { preloadLogin } from "./scripts/preload-login.mjs";
import https from "node:https";
import { portalTlsOptions } from "../../shared/portal-tls.js";

// Dev proxy: browser talks same-origin to /api, Vite forwards server-side.
// Direct browser -> studentportal.juet.ac.in is blocked by CORS:
// preflight OPTIONS returns 403 and ACAO allowlists only the portal origin.
// Same-origin via proxy => no preflight, no ACAO check.
export default defineConfig({
  plugins: [react(), offlinePage(), preloadLogin(), offlineShell()],
  build: { minify: "terser" },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "https://studentportal.juet.ac.in/StudentPortalAPI",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ""),
        secure: true,
        agent: new https.Agent({ ...portalTlsOptions(), keepAlive: true, maxFreeSockets: 8, timeout: 5_000 }),
        proxyTimeout: 55_000,
        configure(proxy) {
          proxy.on("proxyReq", (upstream, _req, res) => {
            const disconnect = () => { if (!res.writableFinished) upstream.destroy(); };
            res.once("close", disconnect);
            upstream.once("close", () => res.removeListener("close", disconnect));
          });
        },
        // Upstream 403s non-portal Origin/Referer (browser sends localhost).
        // Same-origin from the browser's view; spoof portal origin upstream.
        headers: {
          Origin: "https://studentportal.juet.ac.in",
          Referer: "https://studentportal.juet.ac.in/studentportal/",
        },
      },
    },
  },
});
