import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// A separate origin keeps demo records out of normal development storage.
// This server has no upstream proxy, including when a developer sets VITE_API_BASE.
export default defineConfig({
  cacheDir: "node_modules/.vite-demo",
  resolve: { alias: { "@vercel/analytics/react": fileURLToPath(new URL("./analytics.js", import.meta.url)) } },
  server: {
    host: "127.0.0.1",
    port: 5199,
    strictPort: true,
    headers: {
      "Content-Security-Policy": "default-src 'self'; connect-src 'self' ws://127.0.0.1:5199; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:",
    },
  },
  define: { "import.meta.env.VITE_API_BASE": JSON.stringify("/api") },
  plugins: [react(), {
    name: "offline-demo",
    apply: "serve",
    transformIndexHtml: {
      order: "pre",
      handler: html => html.replace('/src/main.tsx', '/demo/start.js'),
    },
    configureServer(server) {
      server.middlewares.use("/api", (_req, res) => {
        res.writeHead(503, { "Content-Type": "text/plain" });
        res.end("Offline demo — only saved sample records are available.");
      });
    },
  }],
});
