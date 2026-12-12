import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

// One module graph per test file. SSR needs neither a client dependency
// scan nor a filesystem watcher. Close it when the suite finishes.
const server = await createServer({
  root: fileURLToPath(new URL("../..", import.meta.url)),
  appType: "custom",
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
after(() => server.close());

export const load = path => server.ssrLoadModule(path);
