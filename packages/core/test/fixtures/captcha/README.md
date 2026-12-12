# Captcha regression corpus

98 public portal captchas with manually transcribed labels (first 12 dev, remaining 86 validation; not login-verified). 36 were fetched 2026-11-03 and 62 on 2026-12-12; two fetched images were discarded as unreadable. `pixels.rgba.gz` stores raw `310 × 60 × 4` RGBA pixels concatenated in `labels.json` order.

Known matcher misses (0/98).

```sh
node --test packages/core/test/captcha.test.js              # headless Node regression
CHROME=/path/to/chrome node packages/web/scripts/bench-captcha.mjs
```

The checked-in glyph atlas (`packages/core/src/captchaGlyphs.js`) stores rasterized Liberation Sans Bold (42px), DejaVu Sans Bold (41px), and DejaVu Sans Mono Bold (41px) at baseline 44 so device fonts do not affect matching. Regenerate via `packages/web/scripts/generate-captcha-glyphs.mjs` on a host with those fonts installed.
