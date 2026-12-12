// Requires Liberation Sans Bold, DejaVu Sans Bold, and DejaVu Sans Mono Bold on the generator machine.
// Runtime needs no font.
// CHROME=/path/to/chrome node packages/web/scripts/generate-captcha-glyphs.mjs
import { chromium } from "@playwright/test";
import { writeFile } from "node:fs/promises";

const ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage();
  const atlases = await page.evaluate((alphabet) => {
    const canvas = new OffscreenCanvas(310, 60);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const rasterize = (font, size) => {
      ctx.font = `bold ${size}px '${font}'`;
      ctx.textBaseline = "alphabetic";
      return [...alphabet].map((char) => {
        ctx.clearRect(0, 0, 310, 60);
        ctx.fillText(char, 50, 44);
        const { data } = ctx.getImageData(0, 0, 310, 60);
        let left = 310, right = 0;
        for (let x = 0; x < 310; x++) {
          for (let y = 10; y < 55; y++) {
            if (data[(y * 310 + x) * 4 + 3] > 128) {
              left = Math.min(left, x);
              right = Math.max(right, x);
            }
          }
        }
        const columns = Array((right - left + 1) * 2).fill(0);
        for (let x = left; x <= right; x++) {
          for (let y = 10; y < 55; y++) {
            if (data[(y * 310 + x) * 4 + 3] > 128) {
              const i = (x - left) * 2 + (y >>> 5);
              columns[i] = (columns[i] | (1 << (y & 31))) >>> 0;
            }
          }
        }
        return [char, columns];
      });
    };
    return {
      liberation: rasterize("Liberation Sans", 42),
      extra: [...rasterize("DejaVu Sans", 41), ...rasterize("DejaVu Sans Mono", 41)],
    };
  }, ALPHABET);

  const formatRows = (rows) =>
    rows.map(([char, columns]) => `  ["${char}", [${columns.map((v) => `0x${v.toString(16)}`).join(",")}]],`).join("\n");

  const source =
    "// Fixed raster glyphs keep recognition independent of the device's installed fonts.\n" +
    "// Columns store rows 0..31 and 32..59 (baseline 44).\n" +
    "// Liberation Sans Bold, 42px.\n" +
    "export const captchaGlyphs = [\n" + formatRows(atlases.liberation) + "\n];\n\n" +
    "// Portal captchas also use DejaVu Sans Bold (41px) and DejaVu Sans Mono Bold (41px).\n" +
    "export const captchaExtraGlyphs = [\n" + formatRows(atlases.extra) + "\n];\n";

  await writeFile(new URL("../../core/src/captchaGlyphs.js", import.meta.url), source);
} finally {
  await browser.close();
}
