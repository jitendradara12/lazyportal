// Overlay only the debug preview. Never edit the synced release assets.
import { mkdir, readFile, writeFile } from "node:fs/promises";

const assets = new URL("../android/app/src/main/assets/", import.meta.url);
const preview = new URL("../android/app/build/previewWeb/", import.meta.url);
const config = JSON.parse(await readFile(new URL("capacitor.config.json", assets), "utf8"));
const html = await readFile(new URL("public/index.html", assets), "utf8");
if (!html.includes("<head>") || !html.includes("/__saved__/assets/")) {
  throw new Error("Run npm run cap:sync before preparing an APK preview");
}
config.server.appStartPath = "/__saved__/index.html";
await mkdir(new URL("public/", preview), { recursive: true });
await writeFile(new URL("capacitor.config.json", preview), JSON.stringify(config));
await writeFile(new URL("public/index.html", preview), html.replace("<head>", '<head><meta name="apk-preview">'));
