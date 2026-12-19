import type { TextContent } from "pdfjs-dist/types/src/display/api";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

// Fast zero-dep parser runs first (avoids downloading ~1.8 MB of pdfjs-dist).
// pdfjs-dist remains an un-preloaded fallback for unsupported or encrypted PDFs.
const loadFast = () => import("./pdfTextFast.ts");
const loadFallback = () => import("pdfjs-dist/legacy/build/pdf.mjs");

export function preloadPdfDecoder() {
  void loadFast().catch(() => {});
}

const fromFallback = new WeakSet<object>();

async function readPdfTextFallback(data: Uint8Array) {
  const { getDocument, GlobalWorkerOptions } = await loadFallback();
  GlobalWorkerOptions.workerSrc = workerUrl;
  const task = getDocument({ data, useSystemFonts: true });
  try {
    const pdf = await task.promise;
    const pages: { text: string; x: number; y: number; width: number }[][] = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      // getTextContent() requires ReadableStream async iteration, absent in some WebKit runtimes.
      const reader = (await pdf.getPage(index)).streamTextContent().getReader();
      const items: TextContent["items"] = [];
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          items.push(...value.items);
        }
      } finally {
        reader.releaseLock();
      }
      pages.push(items.filter((item) => "str" in item).map((item) => ({
        text: item.str, x: item.transform[4], y: item.transform[5], width: item.width,
      })));
    }
    fromFallback.add(pages);
    return pages;
  } finally {
    await task.destroy();
  }
}

/** PDF decoding only; the portal's table format and endpoints belong to core. */
export const readPdfText = Object.assign(
  async function readPdfText(data: Uint8Array) {
    try {
      const { extractPdfTextFast } = await loadFast();
      const pages = await extractPdfTextFast(data);
      if (pages.some((page) => page.length > 0)) return pages;
    } catch {
      // Fall back to pdfjs-dist for unsupported encodings, filters, or encryption.
    }
    return readPdfTextFallback(data);
  },
  {
    /** Retry with pdfjs-dist only when the initial pages came from pdfTextFast. */
    fallback(data: Uint8Array, previous?: object) {
      if (previous && fromFallback.has(previous)) return Promise.resolve(null);
      return readPdfTextFallback(data);
    },
  },
);
