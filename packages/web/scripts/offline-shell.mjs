import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { crc32 } from "node:zlib";

// Use Vite's actual output names. The decoder and worker are only needed
// after a successful online report read, never to display saved marks.
export function shellManifest(bundle, html) {
  const files = Object.values(bundle).filter(file =>
    file.type === "chunk" ? file.name !== "pdf" && file.name !== "pdfTextFast" : file.fileName.endsWith(".css")
  ).map(file => "/" + file.fileName).sort();
  const required = files.filter(path => html.includes(path));
  if (!required.some(path => path.endsWith(".js")) || !required.some(path => path.endsWith(".css"))) {
    throw new Error("Missing Vite entry script or stylesheet in the offline shell");
  }
  return {
    version: crc32(html + JSON.stringify(files)).toString(16),
    required,
    optional: files.filter(path => !required.includes(path)),
  };
}

export function offlineShell() {
  return {
    name: "offline-shell",
    apply: "build",
    async writeBundle({ dir }, bundle) {
      const path = resolve(dir, "sw.js");
      const source = await readFile(path, "utf8");
      const html = await readFile(resolve(dir, "index.html"), "utf8");
      const manifest = shellManifest(bundle, html);
      await writeFile(path, `self.shell = ${JSON.stringify(manifest)};\n${source}`);
    },
  };
}
