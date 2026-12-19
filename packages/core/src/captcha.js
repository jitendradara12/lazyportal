const WIDTH = 310;
const HEIGHT = 60;
const EDGE_ROWS = [0, 1, 2, 3, 56, 57, 58, 59];
const EMPTY_TAIL = new Uint32Array(0);

// Load glyph bitmaps and build shifted tables + 16-bit popcount LUT lazily so
// signed-in users never download or allocate captcha data on cold startup.
let matcherPromise = null;
function loadMatcher() {
  if (!matcherPromise) {
    matcherPromise = import("./captchaGlyphs.js").then(({ captchaExtraGlyphs, captchaGlyphs }) => {
      const pop16 = new Uint8Array(65536);
      for (let i = 1; i < 65536; i++) pop16[i] = pop16[i >>> 1] + (i & 1);
      const popcount = (v) => pop16[v & 0xffff] + pop16[v >>> 16];
      const glyphs = [...captchaExtraGlyphs, ...captchaGlyphs].flatMap(([char, columns]) =>
        [0, 1, 2, 3].map((shift) => ({
          char,
          width: columns.length / 2,
          columns: Uint32Array.from(columns, (value, i) => i % 2 === 0
            ? value << shift
            : (value << shift) | (shift ? columns[i - 1] >>> (32 - shift) : 0)),
        })),
      );
      return { glyphs, popcount };
    }).catch((err) => {
      matcherPromise = null;
      throw err;
    });
  }
  return matcherPromise;
}

function waitWithAbort(promise, signal, onAbort) {
  if (!signal) return Promise.resolve(promise);
  if (signal.aborted) {
    try {
      onAbort?.();
    } catch {}
    return Promise.reject(new DOMException("The operation was aborted", "AbortError"));
  }

  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", handleAbort);
    const handleAbort = () => {
      cleanup();
      try {
        onAbort?.();
      } catch {}
      reject(new DOMException("The operation was aborted", "AbortError"));
    };
    signal.addEventListener("abort", handleAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error) => {
        cleanup();
        reject(error);
      },
    );
  });
}

/** Read the portal's five glyphs locally; an empty result requests manual entry. */
export async function solveCaptcha(captcha, options = {}) {
  const { createCanvas, createImage, signal } = options;
  if (!captcha) return "";
  signal?.throwIfAborted();

  const getCanvas =
    createCanvas ??
    (typeof OffscreenCanvas !== "undefined"
      ? (w, h) => new OffscreenCanvas(w, h)
      : typeof document !== "undefined"
      ? (w, h) => {
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          return c;
        }
      : null);

  if (!getCanvas) {
    throw new Error("Canvas API not available in this environment");
  }

  const matcher = loadMatcher();
  // Prevent unhandled rejections if image loading, abort, or size checks exit early.
  matcher.catch(() => {});
  let img;
  if (createImage) {
    img = await waitWithAbort(
      Promise.resolve().then(() => createImage(captcha)),
      signal,
    );
  } else if (typeof Image !== "undefined") {
    img = new Image();
    const imageUrl = captcha.imageDataUrl || `data:image/png;base64,${captcha.image}`;
    if (img.decode) {
      img.src = imageUrl;
      await waitWithAbort(img.decode(), signal, () => {
        img.src = "";
      });
    } else {
      const imageLoaded = new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
      });
      img.src = imageUrl;
      await waitWithAbort(imageLoaded, signal, () => {
        img.src = "";
      });
    }
  } else {
    throw new Error("Image API not available in this environment");
  }
  signal?.throwIfAborted();

  // This matcher is calibrated for the portal's native image dimensions.
  if (img.width !== WIDTH || img.height !== HEIGHT) return "";

  const imgCanvas = getCanvas(WIDTH, HEIGHT);
  const iCtx = imgCanvas.getContext("2d", { willReadFrequently: true });
  iCtx.drawImage(img, 0, 0);
  const imgData = iCtx.getImageData(0, 0, WIDTH, HEIGHT).data;

  const darkGrid = binarizeImage(imgData);
  const { lineY, arcHalf } = trackStrikeThrough(darkGrid);

  // Find start of first character
  let startX = 18;
  for (let x = 12; x < 28; x++) {
    let count = 0;
    for (let y = 15; y < 50; y++) {
      if (darkGrid[y * WIDTH + x] && (lineY[x] === -1 || Math.abs(y - lineY[x]) > arcHalf)) count++;
    }
    if (count >= 5) {
      startX = x - 1;
      break;
    }
  }

  const { glyphs, popcount } = await waitWithAbort(matcher, signal);
  signal?.throwIfAborted();
  return matchCharacters(darkGrid, lineY, arcHalf, startX, glyphs, popcount, options);
}

function binarizeImage(imgData) {
  const bgCol = new Float32Array(WIDTH);
  const colSample = new Uint8Array(EDGE_ROWS.length);
  for (let x = 0; x < WIDTH; x++) {
    for (let k = 0; k < EDGE_ROWS.length; k++) {
      const idx = (EDGE_ROWS[k] * WIDTH + x) * 4;
      colSample[k] = imgData[idx + 3] < 128
        ? 0
        : Math.round((imgData[idx] + imgData[idx + 1] + imgData[idx + 2]) / 3);
    }
    colSample.sort();
    // 75th percentile of edge rows ignores strike-through arcs grazing y=0..3 or y=56..59.
    bgCol[x] = colSample[5];
  }

  const darkGrid = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    const rowOff = y * WIDTH;
    for (let x = 0; x < WIDTH; x++) {
      const idx = (rowOff + x) * 4;
      if (imgData[idx + 3] < 128) continue;
      const gray = (imgData[idx] + imgData[idx + 1] + imgData[idx + 2]) / 3;
      const bg = bgCol[x];
      const diff = bg - gray;
      // Normalized contrast keeps stroke thickness uniform across the left-to-right gradient.
      if (diff >= 18 && diff >= bg * 0.45) darkGrid[rowOff + x] = 1;
    }
  }
  return darkGrid;
}

function fitQuadratic(pts) {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, sy0 = 0, sy1 = 0, sy2 = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x, y, w] = pts[i];
    const t = (x - 150) / 100;
    const t2 = t * t;
    s0 += w; s1 += w * t; s2 += w * t2; s3 += w * t * t2; s4 += w * t2 * t2;
    sy0 += w * y; sy1 += w * t * y; sy2 += w * t2 * y;
  }
  const A = [[s0, s1, s2, sy0], [s1, s2, s3, sy1], [s2, s3, s4, sy2]];
  for (let r = 0; r < 3; r++) {
    let piv = r;
    for (let r2 = r + 1; r2 < 3; r2++) {
      if (Math.abs(A[r2][r]) > Math.abs(A[piv][r])) piv = r2;
    }
    [A[r], A[piv]] = [A[piv], A[r]];
    if (Math.abs(A[r][r]) < 1e-9) return null;
    for (let r2 = r + 1; r2 < 3; r2++) {
      const f = A[r2][r] / A[r][r];
      for (let c = r; c < 4; c++) A[r2][c] -= f * A[r][c];
    }
  }
  const c2 = A[2][3] / A[2][2];
  const c1 = (A[1][3] - A[1][2] * c2) / A[1][1];
  const c0 = (A[0][3] - A[0][1] * c1 - A[0][2] * c2) / A[0][0];
  return (x) => {
    const t = (x - 150) / 100;
    return c0 + c1 * t + c2 * t * t;
  };
}

function trackStrikeThrough(darkGrid) {
  const purePts = [];
  const rightPts = [];
  const runHeights = [];
  for (let x = 15; x <= 278; x++) {
    let cnt = 0, yMin = 99, yMax = -1, runs = 0, inRun = false;
    for (let y = 1; y < 59; y++) {
      if (darkGrid[y * WIDTH + x]) {
        cnt++;
        if (y < yMin) yMin = y;
        if (y > yMax) yMax = y;
        if (!inRun) { inRun = true; runs++; }
      } else {
        inRun = false;
      }
    }
    if (runs === 1 && cnt <= 7 && yMax - yMin + 1 <= 7) {
      const cy = (yMin + yMax) / 2;
      purePts.push([x, cy]);
      if (x >= 170) {
        rightPts.push([x, cy, 1]);
        runHeights.push(yMax - yMin + 1);
      }
    }
  }

  let pred = rightPts.length >= 10 ? fitQuadratic(rightPts) : null;
  let inlierCount = 0;
  if (pred) {
    for (let iter = 0; iter < 3; iter++) {
      const tol = iter === 0 ? 10 : iter === 1 ? 5 : 2.5;
      const inliers = [];
      for (const [x, y] of purePts) {
        if (Math.abs(y - pred(x)) <= tol) inliers.push([x, y, x >= 170 ? 1 : 2]);
      }
      inlierCount = inliers.length;
      if (inliers.length >= 12) pred = fitQuadratic(inliers) ?? pred;
    }
  }

  const lineY = new Float32Array(WIDTH).fill(-1);
  if (pred && inlierCount >= 20) {
    for (let x = 10; x <= 275; x++) lineY[x] = pred(x);
    for (const [x, y] of purePts) {
      if (Math.abs(y - lineY[x]) <= 2.5) lineY[x] = y;
    }
  }

  runHeights.sort((a, b) => a - b);
  const arcHalf = runHeights.length
    ? Math.max(1.5, Math.min(2.6, runHeights[Math.floor(runHeights.length * 0.65)] / 2 + 0.3))
    : 1.5;
  return { lineY, arcHalf };
}

function matchCharacters(darkGrid, lineY, arcHalf, startX, glyphs, popcount, { signal, debug }) {
  const dark = new Uint32Array(620);
  const valid = new Uint32Array(620);
  const darkPrefix = new Int16Array(WIDTH + 1);
  let totalDark = 0;
  for (let x = 0; x < WIDTH; x++) {
    const ly = lineY[x];
    let colDark = 0;
    for (let y = 10; y < 55; y++) {
      if (ly !== -1 && Math.abs(y - ly) <= arcHalf) continue;
      const index = x * 2 + (y >>> 5);
      valid[index] |= 1 << (y & 31);
      if (darkGrid[y * WIDTH + x]) {
        dark[index] |= 1 << (y & 31);
        colDark++;
      }
    }
    totalDark += colDark;
    darkPrefix[x + 1] = totalDark;
  }
  if (totalDark < 100 || totalDark > 5000) return "";

  const cache = new Map();
  function candidates(x) {
    let list = cache.get(x);
    if (list) return list;
    const byChar = new Map();
    for (let g = 0; g < glyphs.length; g++) {
      const glyph = glyphs[g];
      const gw = glyph.width;
      if (x + gw >= WIDTH) continue;
      const prefix = new Int16Array(gw + 5);
      const gCols = glyph.columns;
      let acc = 0;
      for (let dx = 0; dx < gw; dx++) {
        const cx = x + dx;
        const a = gCols[dx * 2] & valid[cx * 2];
        const b = gCols[dx * 2 + 1] & valid[cx * 2 + 1];
        acc += 2 * (popcount(a & dark[cx * 2]) + popcount(b & dark[cx * 2 + 1])) - popcount(a) - popcount(b);
        prefix[dx + 1] = acc;
      }
      prefix.fill(acc, gw + 1);
      const item = { glyph, prefix, fullScore: acc };
      let arr = byChar.get(glyph.char);
      if (!arr) {
        arr = [item];
        byChar.set(glyph.char, arr);
      } else {
        arr.push(item);
      }
    }
    list = [];
    for (const arr of byChar.values()) {
      arr.sort((a, b) => b.fullScore - a.fullScore);
      const top = arr[0].fullScore;
      const lim = Math.min(arr.length, 3);
      for (let k = 0; k < lim; k++) {
        if (arr[k].fullScore >= top - 45) list.push(arr[k]);
      }
    }
    cache.set(x, list);
    return list;
  }

  const overlap = new Int16Array(45);
  let states = Array.from({ length: 7 }, (_, i) => ({
    x: startX - 3 + i, score: 0, delta: 0, tail: EMPTY_TAIL, parent: null, char: "",
  }));
  let best = null;
  // Score five glyphs as one image. Retain overlap pixels so a following
  // letter cannot be mistaken for a third leg of the current letter.
  for (let position = 0; position < 5; position++) {
    signal?.throwIfAborted();
    const buckets = new Map();
    for (let si = 0; si < states.length; si++) {
      const state = states[si];
      const sx = state.x;
      const sTail = state.tail;
      const sTailCols = sTail.length >>> 1;
      const cands = candidates(sx);
      for (let ci = 0; ci < cands.length; ci++) {
        const { glyph, prefix } = cands[ci];
        const gw = glyph.width;
        const gCols = glyph.columns;
        for (let dx = 0; dx < sTailCols; dx++) {
          const cx = sx + dx;
          const a = (dx < gw ? gCols[dx * 2] : 0) & valid[cx * 2];
          const b = (dx < gw ? gCols[dx * 2 + 1] : 0) & valid[cx * 2 + 1];
          const remA = sTail[dx * 2] & ~a;
          const remB = sTail[dx * 2 + 1] & ~b;
          overlap[dx + 1] = (remA | remB)
            ? overlap[dx] + 2 * (popcount(remA & dark[cx * 2]) + popcount(remB & dark[cx * 2 + 1])) - popcount(remA) - popcount(remB)
            : overlap[dx];
        }
        if (position === 4) {
          const delta = prefix[gw] + overlap[sTailCols];
          const score = state.score + delta;
          if (!best || score > best.score) best = { score, delta, char: glyph.char, parent: state };
          continue;
        }
        const minAdv = Math.max(7, gw - 8);
        const maxAdv = gw + 4;
        for (let advance = minAdv; advance <= maxAdv; advance++) {
          const x = sx + advance;
          if (x > 210) continue;
          const delta = prefix[advance] + overlap[advance < sTailCols ? advance : sTailCols];
          const score = state.score + delta;
          const bucket = buckets.get(x);
          // ponytail: three paths per x; widen the beam if a larger corpus exposes pruning errors.
          if (bucket && bucket.length === 3 && score <= bucket[2].score) continue;
          const tailCols = Math.max(gw, sTailCols) - advance;
          let tail = EMPTY_TAIL;
          if (tailCols > 0) {
            tail = new Uint32Array(tailCols * 2);
            for (let dx = 0; dx < tailCols; dx++) {
              const sdx = advance + dx;
              const cx = sx + sdx;
              const ga = sdx < gw ? (gCols[sdx * 2] & valid[cx * 2]) : 0;
              const gb = sdx < gw ? (gCols[sdx * 2 + 1] & valid[cx * 2 + 1]) : 0;
              const ta = sdx < sTailCols ? sTail[sdx * 2] : 0;
              const tb = sdx < sTailCols ? sTail[sdx * 2 + 1] : 0;
              tail[dx * 2] = ga | ta;
              tail[dx * 2 + 1] = gb | tb;
            }
          }
          const next = { x, score, delta, tail, parent: state, char: glyph.char };
          if (!bucket) {
            buckets.set(x, [next]);
          } else {
            const index = bucket.findIndex((s) => score > s.score);
            bucket.splice(index === -1 ? bucket.length : index, 0, next);
            if (bucket.length > 3) bucket.pop();
          }
        }
      }
    }
    const all = [...buckets.values()].flat();
    if (all.length === 0) {
      states = [];
      break;
    }
    // Prune states far behind the best Hamming residual across all x positions.
    let bestAdj = -1e9;
    for (let i = 0; i < all.length; i++) {
      const adj = all[i].score - darkPrefix[all[i].x];
      if (adj > bestAdj) bestAdj = adj;
    }
    states = all.filter((s) => s.score - darkPrefix[s.x] >= bestAdj - 240);
  }
  const confidence = best ? best.score / totalDark : 0;
  const characters = [];
  let minDelta = Infinity;
  for (let state = best; state?.char; state = state.parent) {
    characters.push(state.char);
    if (state.delta < minDelta) minDelta = state.delta;
  }
  const text = characters.reverse().join("");
  debug?.push({ text, confidence, totalDark, minDelta });
  return confidence >= 0.45 && minDelta >= 50 && text.length === 5 ? text : "";
}
