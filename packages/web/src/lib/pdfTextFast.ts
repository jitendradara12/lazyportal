/**
 * Lightweight zero-dependency PDF text extractor for event-wise marks reports.
 * Handles PDF 1.0-1.7 (classic xref + PDF 1.5 XRef/ObjStm), Flate/ASCII85/
 * ASCIIHex/RunLength streams, PNG/TIFF predictors, WinAnsi/MacRoman/Standard/
 * Differences/ToUnicode/Identity-H fonts, Form XObjects, and full text state.
 * Throws on unsupported features (e.g. encryption, LZW) so callers can fall back.
 */

export interface PdfTextItem {
  text: string;
  x: number;
  y: number;
  width: number;
}

type PdfName = { $n: string };
type PdfRef = { $r: number; g: number };
type PdfDict = Map<string, PdfVal>;
type PdfStream = { dict: PdfDict; data: Uint8Array };
type PdfVal = null | boolean | number | Uint8Array | PdfName | PdfRef | PdfVal[] | PdfDict | PdfStream;
type Matrix = [number, number, number, number, number, number];

const isName = (v: PdfVal): v is PdfName => v !== null && typeof v === "object" && "$n" in v;
const isRef = (v: PdfVal): v is PdfRef => v !== null && typeof v === "object" && "$r" in v;
const isDict = (v: PdfVal): v is PdfDict => v instanceof Map;
const isStream = (v: PdfVal): v is PdfStream => v !== null && typeof v === "object" && "dict" in v && "data" in v;
const isBytes = (v: PdfVal): v is Uint8Array => v instanceof Uint8Array;
const isWs = (b: number) => b === 0 || b === 9 || b === 10 || b === 12 || b === 13 || b === 32;
const isDelim = (b: number) =>
  b === 40 || b === 41 || b === 60 || b === 62 || b === 91 || b === 93 || b === 123 || b === 125 || b === 47 || b === 37;
const isDigit = (b: number) => b >= 48 && b <= 57;

const latin1Decoder = new TextDecoder("latin1");
const utf16beDecoder = new TextDecoder("utf-16be");
const toLatin1 = (b: Uint8Array) => latin1Decoder.decode(b);
const ascii = (s: string) => new TextEncoder().encode(s);

function concatBytes(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0];
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

function indexOfBytes(hay: Uint8Array, needle: Uint8Array, from = 0): number {
  const limit = hay.length - needle.length;
  outer: for (let i = Math.max(0, from); i <= limit; i++) {
    if (hay[i] !== needle[0]) continue;
    for (let j = 1; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

function lastIndexOfBytes(hay: Uint8Array, needle: Uint8Array, from = hay.length - needle.length): number {
  outer: for (let i = Math.min(from, hay.length - needle.length); i >= 0; i--) {
    if (hay[i] !== needle[0]) continue;
    for (let j = 1; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

const NEEDLE_STREAM = ascii("stream");
const NEEDLE_ENDSTREAM = ascii("endstream");
const NEEDLE_STARTXREF = ascii("startxref");
const NEEDLE_TRAILER = ascii("trailer");
const NEEDLE_XREF = ascii("xref");
const NEEDLE_OBJ = ascii("obj");

class Cursor {
  readonly buf: Uint8Array;
  pos: number;
  constructor(buf: Uint8Array, pos = 0) { this.buf = buf; this.pos = pos; }

  skipWs(): void {
    const b = this.buf;
    const len = b.length;
    while (this.pos < len) {
      const c = b[this.pos];
      if (isWs(c)) { this.pos++; continue; }
      if (c === 37) {
        this.pos++;
        while (this.pos < len && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
        continue;
      }
      break;
    }
  }

  readWord(): string {
    this.skipWs();
    const start = this.pos;
    const b = this.buf;
    while (this.pos < b.length && !isWs(b[this.pos]) && !isDelim(b[this.pos])) this.pos++;
    return toLatin1(b.subarray(start, this.pos));
  }

  readName(): PdfName {
    this.pos++; // skip '/'
    const b = this.buf;
    let out = "";
    while (this.pos < b.length && !isWs(b[this.pos]) && !isDelim(b[this.pos])) {
      const c = b[this.pos++];
      if (c === 35 && this.pos + 1 < b.length) {
        const hex = String.fromCharCode(b[this.pos], b[this.pos + 1]);
        const v = parseInt(hex, 16);
        if (Number.isFinite(v)) { out += String.fromCharCode(v); this.pos += 2; continue; }
      }
      out += String.fromCharCode(c);
    }
    return { $n: out };
  }

  readLiteralString(): Uint8Array {
    this.pos++; // skip '('
    const b = this.buf;
    const out: number[] = [];
    let depth = 1;
    while (this.pos < b.length && depth > 0) {
      const c = b[this.pos++];
      if (c === 92) { // '\'
        const n = b[this.pos++];
        if (n === 110) out.push(10);
        else if (n === 114) out.push(13);
        else if (n === 116) out.push(9);
        else if (n === 98) out.push(8);
        else if (n === 102) out.push(12);
        else if (n === 10) { /* line continuation */ }
        else if (n === 13) { if (b[this.pos] === 10) this.pos++; }
        else if (n >= 48 && n <= 55) {
          let oct = n - 48;
          for (let k = 0; k < 2 && this.pos < b.length; k++) {
            const d = b[this.pos];
            if (d >= 48 && d <= 55) { oct = oct * 8 + (d - 48); this.pos++; } else break;
          }
          out.push(oct & 0xff);
        } else if (n !== undefined) out.push(n);
      } else if (c === 40) {
        depth++;
        out.push(c);
      } else if (c === 41) {
        depth--;
        if (depth > 0) out.push(c);
      } else if (c === 13) {
        if (b[this.pos] === 10) this.pos++;
        out.push(10);
      } else {
        out.push(c);
      }
    }
    return Uint8Array.from(out);
  }

  readHexString(): Uint8Array {
    this.pos++; // skip '<'
    const b = this.buf;
    const out: number[] = [];
    let hi = -1;
    while (this.pos < b.length) {
      const c = b[this.pos++];
      if (c === 62) break;
      if (isWs(c)) continue;
      const v = c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;
      if (v < 0) continue;
      if (hi < 0) hi = v;
      else { out.push((hi << 4) | v); hi = -1; }
    }
    if (hi >= 0) out.push(hi << 4);
    return Uint8Array.from(out);
  }

  readValue(allowRef = true): PdfVal {
    this.skipWs();
    if (this.pos >= this.buf.length) return null;
    const b = this.buf;
    const c = b[this.pos];
    if (c === 47) return this.readName();
    if (c === 40) return this.readLiteralString();
    if (c === 60) {
      if (b[this.pos + 1] === 60) return this.readDict();
      return this.readHexString();
    }
    if (c === 91) {
      this.pos++;
      const arr: PdfVal[] = [];
      while (this.pos < b.length) {
        this.skipWs();
        if (b[this.pos] === 93) { this.pos++; break; }
        const before = this.pos;
        arr.push(this.readValue(allowRef));
        if (this.pos === before) { this.pos++; break; }
      }
      return arr;
    }
    const word = this.readWord();
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null" || !word) return null;
    const num = Number(word);
    if (Number.isFinite(num)) {
      if (allowRef && Number.isInteger(num) && num >= 0 && !word.includes(".") && !word.includes("e") && !word.includes("E")) {
        const saved = this.pos;
        const w2 = this.readWord();
        if (w2 && /^\d+$/.test(w2)) {
          const w3 = this.readWord();
          if (w3 === "R") return { $r: num, g: Number(w2) };
        }
        this.pos = saved;
      }
      return num;
    }
    return { $n: word };
  }

  readDict(): PdfDict {
    this.pos += 2; // skip '<<'
    const dict: PdfDict = new Map();
    const b = this.buf;
    while (this.pos < b.length) {
      this.skipWs();
      if (b[this.pos] === 62 && b[this.pos + 1] === 62) { this.pos += 2; break; }
      if (b[this.pos] !== 47) { this.pos++; continue; }
      const key = this.readName().$n;
      const val = this.readValue(true);
      dict.set(key, val);
    }
    return dict;
  }
}

function decodeAscii85(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  const len = input.length;
  while (i < len) {
    while (i < len && isWs(input[i])) i++;
    if (i >= len) break;
    const c = input[i];
    if (c === 126 && input[i + 1] === 62) break; // ~>
    if (c === 122) { out.push(0, 0, 0, 0); i++; continue; } // z
    let n = 0;
    let grp = 0;
    while (grp < 5 && i < len) {
      const ch = input[i];
      if (isWs(ch)) { i++; continue; }
      if (ch === 126 && input[i + 1] === 62) break;
      if (ch < 33 || ch > 117) throw new Error("Invalid ASCII85 byte");
      n = n * 85 + (ch - 33);
      grp++;
      i++;
    }
    if (grp === 0) break;
    for (let k = grp; k < 5; k++) n = n * 85 + 84;
    if (grp >= 2) out.push((n >>> 24) & 255);
    if (grp >= 3) out.push((n >>> 16) & 255);
    if (grp >= 4) out.push((n >>> 8) & 255);
    if (grp >= 5) out.push(n & 255);
  }
  return Uint8Array.from(out);
}

function decodeAsciiHex(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  let hi = -1;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === 62) break;
    if (isWs(c)) continue;
    const v = c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;
    if (v < 0) continue;
    if (hi < 0) hi = v;
    else { out.push((hi << 4) | v); hi = -1; }
  }
  if (hi >= 0) out.push(hi << 4);
  return Uint8Array.from(out);
}

function decodeRunLength(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < input.length; ) {
    const len = input[i++];
    if (len === 128) break;
    if (len < 128) {
      const count = len + 1;
      for (let k = 0; k < count && i < input.length; k++) out.push(input[i++]);
    } else {
      const count = 257 - len;
      const val = input[i++] ?? 0;
      for (let k = 0; k < count; k++) out.push(val);
    }
  }
  return Uint8Array.from(out);
}

async function inflateStream(input: Uint8Array, format: "deflate" | "deflate-raw"): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("DecompressionStream unavailable");
  }
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  const writePromise = writer.write(copy).then(() => writer.close());
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    await writePromise;
  } catch (err) {
    void writePromise.catch(() => {});
    throw err;
  }
  return concatBytes(chunks);
}

async function decodeFlate(input: Uint8Array): Promise<Uint8Array> {
  try {
    return await inflateStream(input, "deflate");
  } catch {
    return inflateStream(input, "deflate-raw");
  }
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function applyPredictor(data: Uint8Array, parms: PdfDict | null): Uint8Array {
  if (!parms) return data;
  const predictor = typeof parms.get("Predictor") === "number" ? (parms.get("Predictor") as number) : 1;
  if (predictor <= 1) return data;
  const columns = typeof parms.get("Columns") === "number" ? (parms.get("Columns") as number) : 1;
  const colors = typeof parms.get("Colors") === "number" ? (parms.get("Colors") as number) : 1;
  const bpc = typeof parms.get("BitsPerComponent") === "number" ? (parms.get("BitsPerComponent") as number) : 8;
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowBytes = Math.ceil((columns * colors * bpc) / 8);

  if (predictor === 2) {
    if (bpc !== 8) throw new Error("Unsupported TIFF predictor bpc");
    const out = new Uint8Array(data);
    for (let off = 0; off < out.length; off += rowBytes) {
      for (let i = bpp; i < rowBytes && off + i < out.length; i++) {
        out[off + i] = (out[off + i] + out[off + i - bpp]) & 0xff;
      }
    }
    return out;
  }

  if (predictor >= 10 && predictor <= 15) {
    const stride = rowBytes + 1;
    const rows = Math.floor(data.length / stride);
    const out = new Uint8Array(rows * rowBytes);
    for (let r = 0; r < rows; r++) {
      const f = data[r * stride];
      const src = r * stride + 1;
      const dst = r * rowBytes;
      const prev = dst - rowBytes;
      for (let i = 0; i < rowBytes; i++) {
        const raw = data[src + i];
        const a = i >= bpp ? out[dst + i - bpp] : 0;
        const b = r > 0 ? out[prev + i] : 0;
        const c = r > 0 && i >= bpp ? out[prev + i - bpp] : 0;
        out[dst + i] = f === 0 ? raw : f === 1 ? (raw + a) & 0xff : f === 2 ? (raw + b) & 0xff
          : f === 3 ? (raw + ((a + b) >> 1)) & 0xff : f === 4 ? (raw + paeth(a, b, c)) & 0xff : raw;
      }
    }
    return out;
  }
  throw new Error(`Unsupported predictor ${predictor}`);
}

type XrefEntry = { kind: 1; offset: number } | { kind: 2; objStm: number; index: number };

class PdfDoc {
  private readonly buf: Uint8Array;
  private xref = new Map<number, XrefEntry>();
  private objCache = new Map<number, PdfVal>();
  private objStmCache = new Map<number, Map<number, PdfVal>>();
  trailer: PdfDict = new Map();

  constructor(buf: Uint8Array) { this.buf = buf; }

  async init(): Promise<void> {
    const startIdx = lastIndexOfBytes(this.buf, NEEDLE_STARTXREF);
    if (startIdx >= 0) {
      const cur = new Cursor(this.buf, startIdx + NEEDLE_STARTXREF.length);
      const offset = cur.readValue(false);
      if (typeof offset === "number" && offset >= 0 && offset < this.buf.length) {
        await this.parseXrefAt(offset, new Set());
      }
    }
    if (!this.xref.size || !this.trailer.has("Root")) {
      this.scanObjectsFallback();
    }
    if (this.trailer.has("Encrypt")) throw new Error("Encrypted PDF not supported");
    if (!this.trailer.has("Root")) throw new Error("Missing PDF Root");
  }

  private async parseXrefAt(offset: number, seen: Set<number>): Promise<void> {
    if (seen.has(offset) || offset < 0 || offset >= this.buf.length) return;
    seen.add(offset);
    const cur = new Cursor(this.buf, offset);
    cur.skipWs();
    if (this.matchAt(cur.pos, NEEDLE_XREF)) {
      cur.pos += 4;
      while (cur.pos < this.buf.length) {
        cur.skipWs();
        if (this.matchAt(cur.pos, NEEDLE_TRAILER)) {
          cur.pos += 7;
          const t = cur.readValue(true);
          if (isDict(t)) {
            for (const [k, v] of t) if (!this.trailer.has(k)) this.trailer.set(k, v);
            const prev = t.get("Prev");
            if (typeof prev === "number") await this.parseXrefAt(prev, seen);
          }
          return;
        }
        const first = cur.readValue(false);
        const count = cur.readValue(false);
        if (typeof first !== "number" || typeof count !== "number") return;
        for (let i = 0; i < count; i++) {
          const entryOff = cur.readValue(false);
          cur.readValue(false);
          const flag = cur.readWord();
          const num = first + i;
          if (flag === "n" && typeof entryOff === "number" && !this.xref.has(num)) {
            this.xref.set(num, { kind: 1, offset: entryOff });
          }
        }
      }
      return;
    }
    // PDF 1.5+ cross-reference stream object
    const parsed = this.parseIndirectObjectAt(offset);
    if (!parsed || !isStream(parsed.val)) return;
    const dict = parsed.val.dict;
    const xrefType = dict.get("Type") ?? null;
    if (xrefType && !(isName(xrefType) && xrefType.$n === "XRef")) return;
    for (const [k, v] of dict) if (!this.trailer.has(k)) this.trailer.set(k, v);
    const wArr = dict.get("W");
    const size = dict.get("Size");
    if (!Array.isArray(wArr) || wArr.length !== 3 || typeof size !== "number") return;
    const [w0, w1, w2] = wArr.map((x) => (typeof x === "number" ? x : 0));
    const entryLen = w0 + w1 + w2;
    const raw = await this.decodeStream(parsed.val);
    const indexArr = Array.isArray(dict.get("Index")) ? (dict.get("Index") as number[]) : [0, size];
    const readInt = (pos: number, len: number) => {
      let v = 0;
      for (let i = 0; i < len; i++) v = v * 256 + (raw[pos + i] ?? 0);
      return v;
    };
    let pos = 0;
    for (let s = 0; s + 1 < indexArr.length; s += 2) {
      const start = indexArr[s];
      const count = indexArr[s + 1];
      for (let i = 0; i < count && pos + entryLen <= raw.length; i++, pos += entryLen) {
        const type = w0 === 0 ? 1 : readInt(pos, w0);
        const f1 = readInt(pos + w0, w1);
        const f2 = readInt(pos + w0 + w1, w2);
        const num = start + i;
        if (this.xref.has(num)) continue;
        if (type === 1) this.xref.set(num, { kind: 1, offset: f1 });
        else if (type === 2) this.xref.set(num, { kind: 2, objStm: f1, index: f2 });
      }
    }
    const prev = dict.get("Prev");
    if (typeof prev === "number") await this.parseXrefAt(prev, seen);
  }

  private scanObjectsFallback(): void {
    const b = this.buf;
    let pos = 0;
    while (pos < b.length) {
      const idx = indexOfBytes(b, NEEDLE_OBJ, pos);
      if (idx < 0) break;
      pos = idx + 3;
      // Walk backward to find "<num> <gen> obj"
      let start = idx - 1;
      while (start >= 0 && isWs(b[start])) start--;
      while (start >= 0 && isDigit(b[start])) start--;
      while (start >= 0 && isWs(b[start])) start--;
      const numEnd = start + 1;
      while (start >= 0 && isDigit(b[start])) start--;
      const numStart = start + 1;
      if (numStart < numEnd && (numStart === 0 || isWs(b[numStart - 1]) || isDelim(b[numStart - 1]))) {
        const objNum = Number(toLatin1(b.subarray(numStart, numEnd)));
        if (Number.isInteger(objNum) && !this.xref.has(objNum)) {
          this.xref.set(objNum, { kind: 1, offset: numStart });
        }
      }
    }
    const tIdx = lastIndexOfBytes(b, NEEDLE_TRAILER);
    if (tIdx >= 0) {
      const cur = new Cursor(b, tIdx + NEEDLE_TRAILER.length);
      const t = cur.readValue(true);
      if (isDict(t)) for (const [k, v] of t) if (!this.trailer.has(k)) this.trailer.set(k, v);
    }
  }

  private matchAt(pos: number, needle: Uint8Array): boolean {
    if (pos + needle.length > this.buf.length) return false;
    for (let i = 0; i < needle.length; i++) if (this.buf[pos + i] !== needle[i]) return false;
    return true;
  }

  private parseIndirectObjectAt(offset: number): { num: number; val: PdfVal } | null {
    const cur = new Cursor(this.buf, offset);
    const num = cur.readValue(false);
    const gen = cur.readValue(false);
    const kw = cur.readWord();
    if (typeof num !== "number" || typeof gen !== "number" || kw !== "obj") return null;
    const val = cur.readValue(true);
    cur.skipWs();
    if (isDict(val) && this.matchAt(cur.pos, NEEDLE_STREAM)) {
      cur.pos += 6;
      if (this.buf[cur.pos] === 13 && this.buf[cur.pos + 1] === 10) cur.pos += 2;
      else if (this.buf[cur.pos] === 10 || this.buf[cur.pos] === 13) cur.pos += 1;
      const start = cur.pos;
      let lenVal: PdfVal = val.get("Length") ?? null;
      if (isRef(lenVal)) {
        const entry = this.xref.get(lenVal.$r);
        if (entry?.kind === 1) {
          const lObj = this.parseIndirectObjectAt(entry.offset);
          lenVal = lObj?.val ?? null;
        } else lenVal = null;
      }
      let end = -1;
      if (typeof lenVal === "number" && lenVal >= 0 && start + lenVal <= this.buf.length) {
        const check = new Cursor(this.buf, start + lenVal);
        check.skipWs();
        if (this.matchAt(check.pos, NEEDLE_ENDSTREAM)) end = start + lenVal;
      }
      if (end < 0) {
        end = indexOfBytes(this.buf, NEEDLE_ENDSTREAM, start);
        if (end < 0) throw new Error("Unterminated PDF stream");
        while (end > start && (this.buf[end - 1] === 10 || this.buf[end - 1] === 13)) end--;
      }
      return { num, val: { dict: val, data: this.buf.subarray(start, end) } };
    }
    return { num, val };
  }

  async resolve(v: PdfVal): Promise<PdfVal> {
    if (!isRef(v)) return v;
    const num = v.$r;
    if (this.objCache.has(num)) return this.objCache.get(num)!;
    const entry = this.xref.get(num);
    if (!entry) return null;
    if (entry.kind === 1) {
      const parsed = this.parseIndirectObjectAt(entry.offset);
      const val = parsed ? parsed.val : null;
      this.objCache.set(num, val);
      return val;
    }
    let stm = this.objStmCache.get(entry.objStm);
    if (!stm) {
      const objStream = await this.resolve({ $r: entry.objStm, g: 0 });
      if (!isStream(objStream)) return null;
      const decoded = await this.decodeStream(objStream);
      const n = Number(objStream.dict.get("N") ?? 0);
      const first = Number(objStream.dict.get("First") ?? 0);
      const hdr = new Cursor(decoded, 0);
      stm = new Map();
      const offsets: [number, number][] = [];
      for (let i = 0; i < n; i++) {
        const onum = hdr.readValue(false);
        const ooff = hdr.readValue(false);
        if (typeof onum === "number" && typeof ooff === "number") offsets.push([onum, ooff]);
      }
      for (const [onum, ooff] of offsets) {
        const oc = new Cursor(decoded, first + ooff);
        const oval = oc.readValue(true);
        stm.set(onum, oval);
        this.objCache.set(onum, oval);
      }
      this.objStmCache.set(entry.objStm, stm);
    }
    return stm.get(num) ?? null;
  }

  async resolveDict(v: PdfVal): Promise<PdfDict | null> {
    const r = await this.resolve(v);
    return isDict(r) ? r : null;
  }

  async decodeStream(stream: PdfStream): Promise<Uint8Array> {
    let data = stream.data;
    const filterVal = await this.resolve(stream.dict.get("Filter") ?? null);
    const filters = isName(filterVal) ? [filterVal.$n] : Array.isArray(filterVal) ? filterVal.map((x) => (isName(x) ? x.$n : "")) : [];
    const parmsVal = await this.resolve(stream.dict.get("DecodeParms") ?? null);
    const parmsList: (PdfDict | null)[] = isDict(parmsVal)
      ? [parmsVal]
      : Array.isArray(parmsVal)
        ? await Promise.all(parmsVal.map((p) => this.resolveDict(p)))
        : [];
    for (let i = 0; i < filters.length; i++) {
      const f = filters[i];
      if (!f) continue;
      if (f === "FlateDecode" || f === "Fl") data = applyPredictor(await decodeFlate(data), parmsList[i] ?? null);
      else if (f === "ASCII85Decode" || f === "A85") data = decodeAscii85(data);
      else if (f === "ASCIIHexDecode" || f === "AHx") data = decodeAsciiHex(data);
      else if (f === "RunLengthDecode" || f === "RL") data = decodeRunLength(data);
      else throw new Error(`Unsupported PDF filter: ${f}`);
    }
    return data;
  }
}

// Standard glyph names beyond ASCII needed by WinAnsi/MacRoman/Standard/Differences.
const GLYPH_MAP: Record<string, string> = {
  space: " ", exclam: "!", quotedbl: '"', numbersign: "#", dollar: "$", percent: "%",
  ampersand: "&", quotesingle: "'", parenleft: "(", parenright: ")", asterisk: "*", plus: "+",
  comma: ",", hyphen: "-", period: ".", slash: "/", zero: "0", one: "1", two: "2", three: "3",
  four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", colon: ":", semicolon: ";",
  less: "<", equal: "=", greater: ">", question: "?", at: "@", bracketleft: "[", backslash: "\\",
  bracketright: "]", asciicircum: "^", underscore: "_", grave: "`", braceleft: "{", bar: "|",
  braceright: "}", asciitilde: "~", endash: "\u2013", emdash: "\u2014", minus: "\u2212",
  quoteleft: "\u2018", quoteright: "\u2019", quotedblleft: "\u201c", quotedblright: "\u201d",
  bullet: "\u2022", ellipsis: "\u2026", fi: "fi", fl: "fl", ff: "ff", ffi: "ffi", ffl: "ffl",
  nonbreakingspace: " ", nbspace: " ", multiply: "\u00d7", divide: "\u00f7", degree: "\u00b0",
  plusminus: "\u00b1", percent_sign: "%", Euro: "\u20ac",
};

function glyphToUnicode(name: string): string {
  if (name.length === 1) return name;
  if (name in GLYPH_MAP) return GLYPH_MAP[name];
  const uni = name.match(/^uni([0-9A-Fa-f]{4}(?:[0-9A-Fa-f]{4})*)$/);
  if (uni) {
    let out = "";
    for (let i = 0; i < uni[1].length; i += 4) out += String.fromCharCode(parseInt(uni[1].slice(i, i + 4), 16));
    return out;
  }
  const u = name.match(/^u([0-9A-Fa-f]{4,6})$/);
  if (u) return String.fromCodePoint(parseInt(u[1], 16));
  return name.length ? name[0] : "";
}

const WIN_ANSI_EXTRA: Record<number, string> = {
  0x80: "\u20ac", 0x82: "\u201a", 0x83: "\u0192", 0x84: "\u201e", 0x85: "\u2026",
  0x86: "\u2020", 0x87: "\u2021", 0x88: "\u02c6", 0x89: "\u2030", 0x8a: "\u0160",
  0x8b: "\u2039", 0x8c: "\u0152", 0x8e: "\u017d", 0x91: "\u2018", 0x92: "\u2019",
  0x93: "\u201c", 0x94: "\u201d", 0x95: "\u2022", 0x96: "\u2013", 0x97: "\u2014",
  0x98: "\u02dc", 0x99: "\u2122", 0x9a: "\u0161", 0x9b: "\u203a", 0x9c: "\u0153",
  0x9e: "\u017e", 0x9f: "\u0178",
};

// Standard Helvetica / Helvetica-Bold advance widths (ASCII 32..126, thousandths of em).
// Matches ReportLab/iText Type1 fonts that omit /Widths.
const HELV_WIDTHS = [
  278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,
  556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,
  1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,
  667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,
  333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,
  556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,
];
const HELV_BOLD_WIDTHS = [
  278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,
  556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,
  975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,
  667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,
  333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,
  611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,
];

interface ParsedFont {
  twoByte: boolean;
  toUnicode: Map<number, string> | null;
  differences: Map<number, string> | null;
  widths: Map<number, number>;
  defaultWidth: number;
  baseWidths: number[] | null;
  monospace: boolean;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 ? hex + "0" : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function hexToCode(hex: string): number {
  return parseInt(hex, 16) || 0;
}

function hexToUnicodeString(hex: string): string {
  const bytes = hexToBytes(hex);
  if (bytes.length >= 2 && bytes.length % 2 === 0) return utf16beDecoder.decode(bytes);
  return toLatin1(bytes);
}

function parseCMap(cmapText: string): { map: Map<number, string>; twoByte: boolean } {
  const map = new Map<number, string>();
  let twoByte = false;
  for (const block of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      if (m[1].length > 2) twoByte = true;
      map.set(hexToCode(m[1]), hexToUnicodeString(m[2]));
    }
  }
  for (const block of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[\s\S]*?\]|<[0-9A-Fa-f]+>)/g)) {
      if (m[1].length > 2) twoByte = true;
      const start = hexToCode(m[1]);
      const end = hexToCode(m[2]);
      if (m[3].startsWith("[")) {
        const targets = [...m[3].matchAll(/<([0-9A-Fa-f]+)>/g)];
        for (let i = 0; i < targets.length && start + i <= end; i++) {
          map.set(start + i, hexToUnicodeString(targets[i][1]));
        }
      } else {
        const baseHex = m[3].slice(1, -1);
        const bytes = hexToBytes(baseHex);
        for (let code = start; code <= end; code++) {
          const offset = code - start;
          if (bytes.length >= 2 && bytes.length % 2 === 0) {
            const copy = bytes.slice();
            const last = copy.length - 1;
            let carry = offset;
            for (let k = last; k >= 0 && carry > 0; k--) {
              const sum = copy[k] + carry;
              copy[k] = sum & 0xff;
              carry = sum >>> 8;
            }
            map.set(code, utf16beDecoder.decode(copy));
          } else {
            map.set(code, String.fromCharCode((bytes[0] ?? 0) + offset));
          }
        }
      }
    }
  }
  return { map, twoByte };
}

async function parseFont(doc: PdfDoc, raw: PdfVal): Promise<ParsedFont> {
  const dict = await doc.resolveDict(raw);
  const widths = new Map<number, number>();
  let defaultWidth = 550;
  let twoByte = false;
  let toUnicode: Map<number, string> | null = null;
  let differences: Map<number, string> | null = null;
  let baseWidths: number[] | null = HELV_WIDTHS;
  let monospace = false;

  if (!dict) return { twoByte, toUnicode, differences, widths, defaultWidth, baseWidths, monospace };
  const baseFont = await doc.resolve(dict.get("BaseFont") ?? null);
  const baseName = isName(baseFont) ? baseFont.$n : "";
  if (/Bold/i.test(baseName) && /Helvetica|Arial/i.test(baseName)) baseWidths = HELV_BOLD_WIDTHS;
  else if (/Courier|Mono/i.test(baseName)) { monospace = true; baseWidths = null; defaultWidth = 600; }

  const subtype = await doc.resolve(dict.get("Subtype") ?? null);
  const enc = await doc.resolve(dict.get("Encoding") ?? null);
  if (isName(enc) && (enc.$n === "Identity-H" || enc.$n === "Identity-V")) twoByte = true;
  if (isDict(enc)) {
    const diffs = await doc.resolve(enc.get("Differences") ?? null);
    if (Array.isArray(diffs)) {
      differences = new Map();
      let code = 0;
      for (const item of diffs) {
        if (typeof item === "number") code = item;
        else if (isName(item)) differences.set(code++, glyphToUnicode(item.$n));
      }
    }
  }

  const tu = await doc.resolve(dict.get("ToUnicode") ?? null);
  if (isStream(tu)) {
    const decoded = await doc.decodeStream(tu);
    const parsed = parseCMap(toLatin1(decoded));
    toUnicode = parsed.map;
    if (parsed.twoByte) twoByte = true;
  }

  if (isName(subtype) && subtype.$n === "Type0") {
    twoByte = true;
    const descArr = await doc.resolve(dict.get("DescendantFonts") ?? null);
    const cid = Array.isArray(descArr) ? await doc.resolveDict(descArr[0]) : null;
    if (cid) {
      const dw = await doc.resolve(cid.get("DW") ?? null);
      if (typeof dw === "number") defaultWidth = dw;
      else defaultWidth = 1000;
      baseWidths = null;
      const wArr = await doc.resolve(cid.get("W") ?? null);
      if (Array.isArray(wArr)) {
        for (let i = 0; i < wArr.length; ) {
          const c = Number(wArr[i++]);
          const next = await doc.resolve(wArr[i++] ?? null);
          if (Array.isArray(next)) {
            for (let j = 0; j < next.length; j++) {
              const w = Number(next[j]);
              if (Number.isFinite(w)) widths.set(c + j, w);
            }
          } else if (typeof next === "number") {
            const w = Number(wArr[i++]);
            if (Number.isFinite(w)) for (let k = c; k <= next; k++) widths.set(k, w);
          }
        }
      }
    }
  } else {
    const firstChar = Number((await doc.resolve(dict.get("FirstChar") ?? null)) ?? 0);
    const wArr = await doc.resolve(dict.get("Widths") ?? null);
    if (Array.isArray(wArr)) {
      baseWidths = null;
      for (let i = 0; i < wArr.length; i++) {
        const w = Number(wArr[i]);
        if (Number.isFinite(w)) widths.set(firstChar + i, w);
      }
    }
  }
  return { twoByte, toUnicode, differences, widths, defaultWidth, baseWidths, monospace };
}

function decodeTextBytes(bytes: Uint8Array, font: ParsedFont | null): { text: string; widthEm: number; spaces: number } {
  const step = font?.twoByte ? 2 : 1;
  let text = "";
  let widthEm = 0;
  let spaces = 0;
  for (let i = 0; i + step <= bytes.length; i += step) {
    const code = step === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
    if (code === 32) spaces++;
    let ch: string;
    if (font?.toUnicode?.has(code)) ch = font.toUnicode.get(code)!;
    else if (font?.differences?.has(code)) ch = font.differences.get(code)!;
    else if (step === 2) ch = String.fromCharCode(code);
    else ch = WIN_ANSI_EXTRA[code] ?? String.fromCharCode(code);
    text += ch;
    let w = font?.widths.get(code);
    if (w === undefined) {
      if (font?.baseWidths && code >= 32 && code <= 126) w = font.baseWidths[code - 32];
      else w = font?.defaultWidth ?? 550;
    }
    widthEm += w / 1000;
  }
  return { text, widthEm, spaces };
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
function mulMatrix(m1: Matrix, m2: Matrix): Matrix {
  // Applies m1 then m2: row-vector convention matching PDF spec (Tm * CTM)
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

interface TextState {
  ctm: Matrix;
  tm: Matrix;
  tlm: Matrix;
  fontName: string;
  fontSize: number;
  tc: number;
  tw: number;
  tz: number;
  tl: number;
}

const cloneState = (s: TextState): TextState => ({
  ...s, ctm: [...s.ctm] as Matrix, tm: [...s.tm] as Matrix, tlm: [...s.tlm] as Matrix,
});

function readContentTokens(buf: Uint8Array): (PdfVal | { $op: string })[] {
  const cur = new Cursor(buf, 0);
  const tokens: (PdfVal | { $op: string })[] = [];
  while (cur.pos < buf.length) {
    cur.skipWs();
    if (cur.pos >= buf.length) break;
    const c = buf[cur.pos];
    if (c === 47 || c === 40 || c === 60 || c === 91) {
      tokens.push(cur.readValue(false));
      continue;
    }
    const word = cur.readWord();
    if (!word) { cur.pos++; continue; }
    if (word === "true") tokens.push(true);
    else if (word === "false") tokens.push(false);
    else if (word === "null") tokens.push(null);
    else {
      const n = Number(word);
      if (Number.isFinite(n)) tokens.push(n);
      else tokens.push({ $op: word });
    }
  }
  return tokens;
}

async function resolveResources(doc: PdfDoc, rawRes: PdfVal): Promise<{ fonts: PdfDict | null; xObjects: PdfDict | null }> {
  const res = await doc.resolveDict(rawRes);
  return {
    fonts: res ? await doc.resolveDict(res.get("Font") ?? null) : null,
    xObjects: res ? await doc.resolveDict(res.get("XObject") ?? null) : null,
  };
}

async function interpretStream(
  doc: PdfDoc,
  content: Uint8Array,
  fontsDict: PdfDict | null,
  xObjDict: PdfDict | null,
  fontCache: Map<string, ParsedFont>,
  items: PdfTextItem[],
  initialCtm: Matrix,
  depth: number,
): Promise<void> {
  if (depth > 8) return;
  const tokens = readContentTokens(content);
  const stack: TextState[] = [];
  let state: TextState = {
    ctm: [...initialCtm] as Matrix,
    tm: [...IDENTITY] as Matrix,
    tlm: [...IDENTITY] as Matrix,
    fontName: "",
    fontSize: 12,
    tc: 0,
    tw: 0,
    tz: 1,
    tl: 0,
  };
  let args: PdfVal[] = [];

  const getFont = async (name: string): Promise<ParsedFont | null> => {
    if (!name) return null;
    if (fontCache.has(name)) return fontCache.get(name)!;
    const raw = fontsDict?.get(name);
    if (!raw) return null;
    const parsed = await parseFont(doc, raw);
    fontCache.set(name, parsed);
    return parsed;
  };

  const emitRun = (text: string, advance: number) => {
    if (!text) return;
    const trm = mulMatrix(state.tm, state.ctm);
    const scaleX = Math.hypot(trm[0], trm[1]) || 1;
    items.push({ text, x: trm[4], y: trm[5], width: advance * scaleX });
  };

  const showBytes = (bytes: Uint8Array, font: ParsedFont | null) => {
    const { text, widthEm, spaces } = decodeTextBytes(bytes, font);
    const charCount = font?.twoByte ? Math.floor(bytes.length / 2) : bytes.length;
    const tx = (widthEm * state.fontSize + charCount * state.tc + spaces * state.tw) * state.tz;
    emitRun(text, tx);
    state.tm = mulMatrix([1, 0, 0, 1, tx, 0], state.tm);
  };

  const showArray = (arr: PdfVal[], font: ParsedFont | null) => {
    let runText = "";
    let runStartTm: Matrix | null = null;
    let runAdvance = 0;
    const flush = () => {
      if (runText && runStartTm) {
        const trm = mulMatrix(runStartTm, state.ctm);
        const scaleX = Math.hypot(trm[0], trm[1]) || 1;
        items.push({ text: runText, x: trm[4], y: trm[5], width: runAdvance * scaleX });
      }
      runText = "";
      runStartTm = null;
      runAdvance = 0;
    };
    for (const el of arr) {
      if (isBytes(el)) {
        const { text, widthEm, spaces } = decodeTextBytes(el, font);
        const charCount = font?.twoByte ? Math.floor(el.length / 2) : el.length;
        const tx = (widthEm * state.fontSize + charCount * state.tc + spaces * state.tw) * state.tz;
        if (!runStartTm) runStartTm = [...state.tm] as Matrix;
        runText += text;
        runAdvance += tx;
        state.tm = mulMatrix([1, 0, 0, 1, tx, 0], state.tm);
      } else if (typeof el === "number") {
        const tx = -(el / 1000) * state.fontSize * state.tz;
        if (Math.abs(el) >= 200) {
          flush();
        } else {
          if (runStartTm) runAdvance += tx;
        }
        state.tm = mulMatrix([1, 0, 0, 1, tx, 0], state.tm);
      }
    }
    flush();
  };

  const moveLine = (tx: number, ty: number) => {
    state.tlm = mulMatrix([1, 0, 0, 1, tx, ty], state.tlm);
    state.tm = [...state.tlm] as Matrix;
  };

  for (const tok of tokens) {
    if (tok !== null && typeof tok === "object" && "$op" in tok) {
      const op = tok.$op;
      switch (op) {
        case "q": stack.push(cloneState(state)); break;
        case "Q": { const prev = stack.pop(); if (prev) state = prev; break; }
        case "cm":
          if (args.length >= 6) {
            const m = args.slice(-6).map(Number) as Matrix;
            state.ctm = mulMatrix(m, state.ctm);
          }
          break;
        case "BT": state.tm = [...IDENTITY] as Matrix; state.tlm = [...IDENTITY] as Matrix; break;
        case "ET": break;
        case "Tc": if (args.length >= 1) state.tc = Number(args.at(-1)) || 0; break;
        case "Tw": if (args.length >= 1) state.tw = Number(args.at(-1)) || 0; break;
        case "Tz": if (args.length >= 1) state.tz = (Number(args.at(-1)) || 100) / 100; break;
        case "TL": if (args.length >= 1) state.tl = Number(args.at(-1)) || 0; break;
        case "Tf":
          if (args.length >= 2 && isName(args[args.length - 2])) {
            state.fontName = (args[args.length - 2] as PdfName).$n;
            state.fontSize = Number(args.at(-1)) || 12;
          }
          break;
        case "Td":
          if (args.length >= 2) moveLine(Number(args[args.length - 2]) || 0, Number(args.at(-1)) || 0);
          break;
        case "TD":
          if (args.length >= 2) {
            const ty = Number(args.at(-1)) || 0;
            state.tl = -ty;
            moveLine(Number(args[args.length - 2]) || 0, ty);
          }
          break;
        case "Tm":
          if (args.length >= 6) {
            const m = args.slice(-6).map(Number) as Matrix;
            state.tm = m;
            state.tlm = [...m] as Matrix;
          }
          break;
        case "T*": moveLine(0, -state.tl); break;
        case "Tj":
          if (args.length >= 1 && isBytes(args.at(-1)!)) {
            showBytes(args.at(-1) as Uint8Array, await getFont(state.fontName));
          }
          break;
        case "TJ":
          if (args.length >= 1 && Array.isArray(args.at(-1))) {
            showArray(args.at(-1) as PdfVal[], await getFont(state.fontName));
          }
          break;
        case "'":
          moveLine(0, -state.tl);
          if (args.length >= 1 && isBytes(args.at(-1)!)) {
            showBytes(args.at(-1) as Uint8Array, await getFont(state.fontName));
          }
          break;
        case '"':
          if (args.length >= 3 && isBytes(args.at(-1)!)) {
            state.tw = Number(args[args.length - 3]) || 0;
            state.tc = Number(args[args.length - 2]) || 0;
            moveLine(0, -state.tl);
            showBytes(args.at(-1) as Uint8Array, await getFont(state.fontName));
          }
          break;
        case "Do":
          if (args.length >= 1 && isName(args.at(-1)!) && xObjDict) {
            const xName = (args.at(-1) as PdfName).$n;
            const xo = await doc.resolve(xObjDict.get(xName) ?? null);
            if (isStream(xo)) {
              const sub = await doc.resolve(xo.dict.get("Subtype") ?? null);
              if (isName(sub) && sub.$n === "Form") {
                const matVal = await doc.resolve(xo.dict.get("Matrix") ?? null);
                const mat: Matrix = Array.isArray(matVal) && matVal.length === 6
                  ? (matVal.map(Number) as Matrix) : IDENTITY;
                const innerRes = await resolveResources(doc, xo.dict.get("Resources") ?? null);
                const decoded = await doc.decodeStream(xo);
                await interpretStream(
                  doc, decoded,
                  innerRes.fonts ?? fontsDict,
                  innerRes.xObjects ?? xObjDict,
                  innerRes.fonts ? new Map() : fontCache,
                  items, mulMatrix(mat, state.ctm), depth + 1,
                );
              }
            }
          }
          break;
      }
      args = [];
    } else {
      args.push(tok);
    }
  }
}

async function collectPages(
  doc: PdfDoc,
  nodeRef: PdfVal,
  inheritedFonts: PdfDict | null,
  inheritedXObjs: PdfDict | null,
  out: { page: PdfDict; fonts: PdfDict | null; xObjects: PdfDict | null }[],
  seen = new Set<PdfDict>(),
): Promise<void> {
  const node = await doc.resolveDict(nodeRef);
  if (!node || seen.has(node)) return;
  seen.add(node);
  let fonts = inheritedFonts;
  let xObjects = inheritedXObjs;
  if (node.has("Resources")) {
    const res = await resolveResources(doc, node.get("Resources") ?? null);
    if (res.fonts) fonts = new Map([...(inheritedFonts ?? []), ...res.fonts]);
    if (res.xObjects) xObjects = new Map([...(inheritedXObjs ?? []), ...res.xObjects]);
  }
  const type = await doc.resolve(node.get("Type") ?? null);
  if (isName(type) && type.$n === "Page") {
    out.push({ page: node, fonts, xObjects });
    return;
  }
  const kids = await doc.resolve(node.get("Kids") ?? null);
  if (Array.isArray(kids)) {
    for (const kid of kids) await collectPages(doc, kid, fonts, xObjects, out, seen);
  }
}

/** Extract positioned text items per page using native Web APIs (no pdfjs-dist). */
export async function extractPdfTextFast(data: Uint8Array): Promise<PdfTextItem[][]> {
  const doc = new PdfDoc(data);
  await doc.init();
  const root = await doc.resolveDict(doc.trailer.get("Root") ?? null);
  if (!root) throw new Error("Missing PDF Catalog");
  const pages: { page: PdfDict; fonts: PdfDict | null; xObjects: PdfDict | null }[] = [];
  await collectPages(doc, root.get("Pages") ?? null, null, null, pages);
  if (!pages.length) throw new Error("PDF contains no pages");
  const result: PdfTextItem[][] = [];
  for (const { page, fonts, xObjects } of pages) {
    const contentsVal = await doc.resolve(page.get("Contents") ?? null);
    const streams: PdfStream[] = [];
    if (isStream(contentsVal)) streams.push(contentsVal);
    else if (Array.isArray(contentsVal)) {
      for (const ref of contentsVal) {
        const s = await doc.resolve(ref);
        if (isStream(s)) streams.push(s);
      }
    }
    const parts: Uint8Array[] = [];
    for (const s of streams) {
      parts.push(await doc.decodeStream(s));
      parts.push(new Uint8Array([10]));
    }
    const items: PdfTextItem[] = [];
    await interpretStream(doc, concatBytes(parts), fonts, xObjects, new Map(), items, IDENTITY, 0);
    result.push(items);
  }
  return result;
}
