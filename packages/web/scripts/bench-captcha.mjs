// Offline benchmark against public, manually labeled images + negative & alphabet guardrails.
// No portal requests.
// CHROME=/path/to/chrome node packages/web/scripts/bench-captcha.mjs
import { chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import assert from "node:assert/strict";

const fixtures = new URL("../../core/test/fixtures/captcha/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("labels.json", fixtures), "utf8"));
const pixels = gunzipSync(await readFile(new URL("pixels.rgba.gz", fixtures)));

const ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage();
  await page.route("http://captcha.test/**", async (route) => {
    const name = new URL(route.request().url()).pathname;
    if (name === "/") {
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Captcha benchmark</title>" });
    }
    if (!["/captcha.js", "/captchaGlyphs.js"].includes(name)) return route.abort();
    await route.fulfill({
      contentType: "text/javascript",
      body: await readFile(new URL(`../../core/src${name}`, import.meta.url), "utf8"),
    });
  });
  await page.goto("http://captcha.test/");

  const result = await page.evaluate(async ({ manifest, pixels, ALPHABET }) => {
    const { solveCaptcha } = await import("/captcha.js");

    function makeRng(seed) {
      let a = seed >>> 0;
      return () => {
        a |= 0; a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    const canvas = document.createElement("canvas");
    canvas.width = manifest.width;
    canvas.height = manifest.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    function drawPortalBg(c, w, h, leftGray = 64, rightGray = 246, yDelta = 7) {
      const grad = c.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, `rgb(${leftGray},${leftGray},${leftGray})`);
      grad.addColorStop(1, `rgb(${rightGray},${rightGray},${rightGray})`);
      c.fillStyle = grad;
      c.fillRect(0, 0, w, h);
      const vgrad = c.createLinearGradient(0, 0, 0, h);
      vgrad.addColorStop(0, "rgba(0,0,0,0)");
      vgrad.addColorStop(1, `rgba(255,255,255,${(yDelta / 255).toFixed(3)})`);
      c.fillStyle = vgrad;
      c.fillRect(0, 0, w, h);
    }

    const evalCanvas = new OffscreenCanvas(310, 60);
    const evalCtx = evalCanvas.getContext("2d", { willReadFrequently: true });
    async function runSample(suite, id, expected, imageDataUrl, width = 310, height = 60) {
      const startTotal = performance.now();
      const actual = await solveCaptcha({ imageDataUrl });
      const totalMs = performance.now() - startTotal;

      const imgEl = new Image();
      imgEl.src = imageDataUrl;
      await imgEl.decode();
      evalCanvas.width = width;
      evalCanvas.height = height;
      evalCtx.clearRect(0, 0, width, height);
      evalCtx.drawImage(imgEl, 0, 0);
      const snap = evalCtx.getImageData(0, 0, width, height).data;
      const startPure = performance.now();
      await solveCaptcha({}, {
        createCanvas: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: snap }) }) }),
        createImage: async () => ({ width, height }),
      });
      const pureMs = performance.now() - startPure;

      return { suite, id, expected, actual, totalMs, pureMs };
    }

    const rows = [];

    // 1. Real portal corpus (98 samples: 12 dev + 86 validation)
    const bytes = manifest.width * manifest.height * 4;
    const decoded = Uint8ClampedArray.from(atob(pixels), (c) => c.charCodeAt(0));
    for (const [i, sample] of manifest.samples.entries()) {
      canvas.width = manifest.width;
      canvas.height = manifest.height;
      ctx.putImageData(
        new ImageData(decoded.slice(i * bytes, (i + 1) * bytes), manifest.width, manifest.height),
        0,
        0,
      );
      rows.push(await runSample(`real-${sample.set}`, sample.id, sample.expected, canvas.toDataURL("image/png")));
    }

    // 2. Alphabet guardrail: 25 clean 5-char strings covering all 31 characters (including 9jqstuvz).
    const mCanvas = new OffscreenCanvas(90, 60);
    const mCtx = mCanvas.getContext("2d", { willReadFrequently: true });
    const guardRng = makeRng(0x31a1fa01);
    const pool = [...ALPHABET, ...ALPHABET, ...ALPHABET, ...ALPHABET];
    while (pool.length % 5 !== 0) pool.push(ALPHABET[pool.length % ALPHABET.length]);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(guardRng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    for (let i = 0; i < pool.length / 5; i++) {
      const text = pool.slice(i * 5, i * 5 + 5).join("");
      canvas.width = 310;
      canvas.height = 60;
      drawPortalBg(ctx, 310, 60);
      const font = i % 2 === 0 ? 'bold 41px "DejaVu Sans"' : 'bold 42px "Liberation Sans"';
      let curX = 19;
      for (const ch of text) {
        mCtx.clearRect(0, 0, 90, 60);
        mCtx.font = font;
        mCtx.textBaseline = "alphabetic";
        mCtx.fillStyle = "#000";
        mCtx.fillText(ch, 10, 44);
        const { data } = mCtx.getImageData(0, 0, 90, 60);
        let l = 90, r = 0;
        for (let x = 0; x < 90; x++) {
          for (let y = 0; y < 60; y++) {
            if (data[(y * 90 + x) * 4 + 3] > 96) { if (x < l) l = x; if (x > r) r = x; }
          }
        }
        ctx.font = font;
        ctx.textBaseline = "alphabetic";
        ctx.fillStyle = "#000";
        ctx.fillText(ch, curX - (l - 10), 45);
        curX += (r - l + 1) + 1;
      }
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 3.6;
      ctx.beginPath();
      ctx.moveTo(18, 14 + (i % 7) * 5);
      ctx.quadraticCurveTo(150, 42 - (i % 5) * 6, 278, 16 + ((i * 3) % 7) * 5);
      ctx.stroke();
      rows.push(await runSample("guard-31", i, text, canvas.toDataURL("image/png")));
    }

    // 3. Negative controls (10 samples: must all return "")
    const negSpecs = [
      { id: "blank-white", draw: () => { canvas.width = 310; canvas.height = 60; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 310, 60); }, w: 310, h: 60 },
      { id: "blank-black", draw: () => { canvas.width = 310; canvas.height = 60; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, 310, 60); }, w: 310, h: 60 },
      { id: "transparent", draw: () => { canvas.width = 310; canvas.height = 60; ctx.clearRect(0, 0, 310, 60); }, w: 310, h: 60 },
      { id: "gradient-only", draw: () => { canvas.width = 310; canvas.height = 60; drawPortalBg(ctx, 310, 60); }, w: 310, h: 60 },
      {
        id: "arc-only-1",
        draw: () => {
          canvas.width = 310; canvas.height = 60; drawPortalBg(ctx, 310, 60);
          ctx.strokeStyle = "#000"; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(18, 20); ctx.quadraticCurveTo(150, 35, 280, 28); ctx.stroke();
        },
        w: 310, h: 60,
      },
      {
        id: "arc-only-2",
        draw: () => {
          canvas.width = 310; canvas.height = 60; drawPortalBg(ctx, 310, 60);
          ctx.strokeStyle = "#000"; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(18, 45); ctx.quadraticCurveTo(130, 12, 280, 48); ctx.stroke();
        },
        w: 310, h: 60,
      },
      {
        id: "two-chars-only",
        draw: () => {
          canvas.width = 310; canvas.height = 60; drawPortalBg(ctx, 310, 60);
          ctx.font = 'bold 41px "DejaVu Sans"'; ctx.fillStyle = "#000"; ctx.fillText("ab", 20, 44);
        },
        w: 310, h: 60,
      },
      {
        id: "random-noise",
        draw: () => {
          canvas.width = 310; canvas.height = 60; drawPortalBg(ctx, 310, 60);
          const nrng = makeRng(999);
          ctx.fillStyle = "#000";
          for (let k = 0; k < 250; k++) ctx.fillRect(Math.floor(nrng() * 310), Math.floor(nrng() * 60), 2, 2);
        },
        w: 310, h: 60,
      },
      {
        id: "resized-half",
        draw: () => {
          canvas.width = 155; canvas.height = 30; drawPortalBg(ctx, 155, 30);
          ctx.font = 'bold 20px "DejaVu Sans"'; ctx.fillStyle = "#000"; ctx.fillText("23456", 10, 22);
        },
        w: 155, h: 30,
      },
      {
        id: "wrong-height",
        draw: () => {
          canvas.width = 310; canvas.height = 30; drawPortalBg(ctx, 310, 30);
          ctx.font = 'bold 24px "DejaVu Sans"'; ctx.fillStyle = "#000"; ctx.fillText("abcde", 20, 24);
        },
        w: 310, h: 30,
      },
    ];
    for (const spec of negSpecs) {
      spec.draw();
      rows.push(await runSample("negative", spec.id, "", canvas.toDataURL("image/png"), spec.w, spec.h));
    }

    return rows;
  }, { manifest, pixels: pixels.toString("base64"), ALPHABET });

  function pct(n, d) {
    return d ? `${((n / d) * 100).toFixed(1)}%` : "0.0%";
  }
  function quantile(sorted, q) {
    return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : 0;
  }

  function summarize(name, list) {
    const exact = list.filter((r) => r.actual === r.expected).length;
    const abstain = list.filter((r) => r.actual === "").length;
    const wrong = list.length - exact - abstain;
    let charRight = 0;
    const charTotal = list.length * 5;
    for (const r of list) {
      for (let i = 0; i < 5; i++) if (r.actual[i] === r.expected[i]) charRight++;
    }
    const pureSorted = list.map((r) => r.pureMs).sort((a, b) => a - b);
    const totalSorted = list.map((r) => r.totalMs).sort((a, b) => a - b);
    return {
      name,
      n: list.length,
      exact,
      wrong,
      abstain,
      charRight,
      charTotal,
      pureMed: quantile(pureSorted, 0.5),
      pureP95: quantile(pureSorted, 0.95),
      totalMed: quantile(totalSorted, 0.5),
    };
  }

  const realDev = result.filter((r) => r.suite === "real-development");
  const realVal = result.filter((r) => r.suite === "real-validation");
  const realOrig = result.filter((r) => r.suite.startsWith("real-") && r.id < 36);
  const realNew = result.filter((r) => r.suite.startsWith("real-") && r.id >= 36);
  const realAll = [...realDev, ...realVal];
  const guard31 = result.filter((r) => r.suite === "guard-31");
  const negatives = result.filter((r) => r.suite === "negative");

  const summaries = [
    summarize("real-dev", realDev),
    summarize("real-val", realVal),
    summarize("real-orig36", realOrig),
    summarize("real-new62", realNew),
    summarize("real-all", realAll),
    summarize("guard-31", guard31),
  ];

  console.log("Suite       | Exact            | Char Acc         | Wrong | Manual | Pure Med / P95  | Browser Med");
  console.log("------------+------------------+------------------+-------+--------+-----------------+------------");
  for (const s of summaries) {
    console.log(
      `${s.name.padEnd(11)} | ${`${s.exact}/${s.n} (${pct(s.exact, s.n)})`.padEnd(16)} | ` +
      `${`${s.charRight}/${s.charTotal} (${pct(s.charRight, s.charTotal)})`.padEnd(16)} | ` +
      `${String(s.wrong).padStart(5)} | ${String(s.abstain).padStart(6)} | ` +
      `${`${s.pureMed.toFixed(1)}ms / ${s.pureP95.toFixed(1)}ms`.padEnd(15)} | ${s.totalMed.toFixed(1)}ms`,
    );
  }

  const negFails = negatives.filter((r) => r.actual !== "");
  console.log(`negatives   | ${negatives.length - negFails.length}/${negatives.length} rejected (${negFails.length} false positives${negFails.length ? `: ${negFails.map((r) => `${r.id}->${r.actual}`).join(", ")}` : ""})`);

  const confusions = new Map();
  for (const r of realAll) {
    for (let i = 0; i < 5; i++) {
      if (r.actual && r.actual[i] !== r.expected[i]) {
        const key = `${r.expected[i]}→${r.actual[i]}`;
        confusions.set(key, (confusions.get(key) ?? 0) + 1);
      }
    }
  }
  const topConf = [...confusions.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  if (topConf.length) {
    console.log("Real confusions:", topConf.map(([k, v]) => `${k}(${v})`).join(", "));
  }

  console.log("Real misses:");
  const realMisses = realAll.filter((r) => r.actual !== r.expected);
  if (realMisses.length === 0) console.log("  (none)");
  for (const r of realMisses) console.log(`  #${r.id} [${r.suite}] ${r.expected} → ${r.actual || "manual"}`);

  const realExact = realAll.filter((r) => r.actual === r.expected).length;
  const valExact = realVal.filter((r) => r.actual === r.expected).length;
  const guardExact = guard31.filter((r) => r.actual === r.expected).length;
  assert.ok(realExact >= 98 && valExact >= 86, "Captcha recognition regressed on real corpus");
  assert.equal(guardExact, guard31.length, "Alphabet guardrail regressed");
  assert.equal(negFails.length, 0, "Negative controls produced false-positive captcha guesses");
} finally {
  await browser.close();
}
