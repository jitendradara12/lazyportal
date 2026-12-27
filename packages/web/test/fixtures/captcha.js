import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import sharp from "sharp";

const pixels = gunzipSync(readFileSync(new URL("../../../core/test/fixtures/captcha/pixels.rgba.gz", import.meta.url)));
const imageBytes = 310 * 60 * 4;
export const images = await Promise.all([0, 1].map(async i => (await sharp(pixels.subarray(i * imageBytes, (i + 1) * imageBytes), {
  raw: { width: 310, height: 60, channels: 4 },
}).png().toBuffer()).toString("base64")));
