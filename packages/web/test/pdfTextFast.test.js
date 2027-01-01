import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { parseMarksReport } from "../../core/src/marks.js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { extractPdfTextFast } from "../src/lib/pdfTextFast.ts";

const enc = new TextEncoder();
const toBytes = (s) => enc.encode(s);

function concat(parts) {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

function buildClassicPdf(objects, trailerExtra = "") {
  const parts = [toBytes("%PDF-1.4\n")];
  const offsets = [0];
  let len = parts[0].length;
  for (let i = 0; i < objects.length; i++) {
    offsets.push(len);
    const body = typeof objects[i] === "string" ? toBytes(objects[i]) : objects[i];
    const chunk = concat([toBytes(`${i + 1} 0 obj\n`), body, toBytes("\nendobj\n")]);
    parts.push(chunk);
    len += chunk.length;
  }
  const xrefOff = len;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailerExtra}>>\nstartxref\n${xrefOff}\n%%EOF\n`;
  parts.push(toBytes(xref));
  return concat(parts);
}

test("fast extractor matches pdfjs-dist parseMarksReport on all fixture PDFs", async () => {
  for (const [file, code, allowEmpty] of [
    ["marks-history.pdf", "2026ODDSEM", false],
    ["marks-empty-current.pdf", "2026ODDSEM", false],
    ["marks-empty-new.pdf", "2027EVESEM", true],
    ["marks-empty-past.pdf", "2026EVESEM", false],
  ]) {
    const data = new Uint8Array(readFileSync(new URL(`./fixtures/${file}`, import.meta.url)));
    const fastPages = await extractPdfTextFast(data);
    const task = getDocument({ data: data.slice(), useSystemFonts: true });
    const doc = await task.promise;
    const refPages = [];
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        const tc = await (await doc.getPage(i)).getTextContent();
        refPages.push(tc.items.filter((x) => "str" in x).map((x) => ({
          text: x.str, x: x.transform[4], y: x.transform[5], width: x.width,
        })));
      }
    } finally {
      await task.destroy();
    }
    if (allowEmpty) {
      assert.throws(() => parseMarksReport(fastPages, code), { code: "INVALID_RESPONSE" }, file);
      assert.throws(() => parseMarksReport(refPages, code), { code: "INVALID_RESPONSE" }, file);
      assert.deepEqual(parseMarksReport(fastPages, code, { allowEmpty: true }), [], file);
      assert.deepEqual(parseMarksReport(refPages, code, { allowEmpty: true }), [], file);
    } else {
      assert.deepEqual(parseMarksReport(fastPages, code), parseMarksReport(refPages, code), file);
    }
  }
});

test("handles PDF 1.5 XRef stream with PNG predictor, ObjStm, ToUnicode Identity-H, and Form XObjects", async () => {
  // Build a Type0 CID font with ToUnicode bfchar + bfrange mapping 0x0001.. -> ASCII
  const cmap = [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    "1 beginbfchar",
    "<0001> <0052>", // 'R'
    "endbfchar",
    "1 beginbfrange",
    "<0002> <0004> <0065>", // 'e', 'f', 'g'
    "endbfrange",
    "endcmap CMapName currentdict /CMap defineresolve pop end end",
  ].join("\n");
  const cmapCompressed = deflateSync(toBytes(cmap));
  const cmapStream = concat([
    toBytes(`<< /Length ${cmapCompressed.length} /Filter /FlateDecode >>\nstream\n`),
    cmapCompressed,
    toBytes("\nendstream"),
  ]);

  // Form XObject emitting "OK"
  const xoContent = toBytes("BT /F1 10 Tf 1 0 0 1 20 10 Tm (OK) Tj ET");
  const xoStream = concat([
    toBytes(`<< /Type /XObject /Subtype /Form /BBox [0 0 100 50] /Matrix [1 0 0 1 10 20] /Resources << /Font << /F1 5 0 R >> >> /Length ${xoContent.length} >>\nstream\n`),
    xoContent,
    toBytes("\nendstream"),
  ]);

  // Page content stream exercising TJ kerning, column split, CID hex, and Form XObject Do
  const pageContent = toBytes([
    "q BT /F2 12 Tf 1 0 0 1 40 700 Tm <000100020004> Tj ET Q",
    "q BT /F1 10 Tf 1 0 0 1 40 680 Tm [(OM) -20 (/FM) -2000 (7/15)] TJ ET Q",
    "q 1 0 0 1 50 500 cm /XO1 Do Q",
  ].join("\n"));
  const pageCompressed = deflateSync(toBytes(latin1From(pageContent)));
  const contentStream = concat([
    toBytes(`<< /Length ${pageCompressed.length} /Filter /FlateDecode >>\nstream\n`),
    pageCompressed,
    toBytes("\nendstream"),
  ]);

  // ObjStm holding objects 1 (Catalog), 2 (Pages), 5 (Type1 font)
  const o1 = "<< /Type /Catalog /Pages 2 0 R >>";
  const o2 = "<< /Type /Pages /Count 1 /Kids [3 0 R] >>";
  const o5 = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  const header = `1 0 2 ${o1.length + 1} 5 ${o1.length + o2.length + 2} `;
  const objStmRaw = toBytes(`${header}${o1} ${o2} ${o5}`);
  const objStmComp = deflateSync(objStmRaw);
  const objStm = concat([
    toBytes(`<< /Type /ObjStm /N 3 /First ${header.length} /Length ${objStmComp.length} /Filter /FlateDecode >>\nstream\n`),
    objStmComp,
    toBytes("\nendstream"),
  ]);

  // Direct objects: 3 (Page), 4 (Content), 6 (CID Font), 7 (ToUnicode), 8 (ObjStm), 9 (Form XObject)
  const direct = [
    [3, toBytes("<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> /XObject << /XO1 9 0 R >> >> >>")],
    [4, contentStream],
    [6, toBytes("<< /Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode 7 0 R /DescendantFonts [<< /Subtype /CIDFontType2 /DW 600 /W [1 [722] 2 4 556] >>] >>")],
    [7, cmapStream],
    [8, objStm],
    [9, xoStream],
  ];

  const parts = [toBytes("%PDF-1.5\n")];
  const offsets = new Map();
  let pos = parts[0].length;
  for (const [num, body] of direct) {
    offsets.set(num, pos);
    const chunk = concat([toBytes(`${num} 0 obj\n`), body, toBytes("\nendobj\n")]);
    parts.push(chunk);
    pos += chunk.length;
  }

  // XRef stream (object 10) with PNG Up predictor (12) and /W [1 2 1]
  const entries = [
    [0, 0, 0],     // 0: free
    [2, 8, 0],     // 1: in ObjStm 8 idx 0
    [2, 8, 1],     // 2: in ObjStm 8 idx 1
    [1, offsets.get(3), 0],
    [1, offsets.get(4), 0],
    [2, 8, 2],     // 5: in ObjStm 8 idx 2
    [1, offsets.get(6), 0],
    [1, offsets.get(7), 0],
    [1, offsets.get(8), 0],
    [1, offsets.get(9), 0],
    [1, pos, 0],   // 10: xref stream itself
  ];
  const rawRows = [];
  let prev = [0, 0, 0, 0];
  for (const [t, f1, f2] of entries) {
    const row = [t, (f1 >> 8) & 0xff, f1 & 0xff, f2];
    rawRows.push(2, ...row.map((v, idx) => (v - prev[idx]) & 0xff)); // filter=2 (Up)
    prev = row;
  }
  const xrefComp = deflateSync(Uint8Array.from(rawRows));
  const xrefChunk = concat([
    toBytes(`10 0 obj\n<< /Type /XRef /Size 11 /Root 1 0 R /W [1 2 1] /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 4 >> /Length ${xrefComp.length} >>\nstream\n`),
    xrefComp,
    toBytes("\nendstream\nendobj\n"),
    toBytes(`startxref\n${pos}\n%%EOF\n`),
  ]);
  parts.push(xrefChunk);
  const pdf = concat(parts);

  const [page] = await extractPdfTextFast(pdf);
  const texts = page.map((i) => i.text);
  assert.deepEqual(texts, ["Reg", "OM/FM", "7/15", "OK"]);
  assert.equal(page[0].x, 40);
  assert.equal(page[0].y, 700);
  assert.equal(page[3].x, 80); // 50 + 10 + 20
  assert.equal(page[3].y, 530); // 500 + 20 + 10
  assert.ok(page[2].x > page[1].x + 20, "large TJ gap splits columns");
});

function latin1From(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}

test("throws on encrypted PDFs and unsupported filters so caller falls back to pdfjs-dist", async () => {
  const encrypted = buildClassicPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 0 /Kids [] >>",
  ], "/Encrypt << /Filter /Standard >> ");
  await assert.rejects(() => extractPdfTextFast(encrypted), /Encrypted/);

  const lzw = buildClassicPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>",
    "<< /Filter /LZWDecode /Length 4 >>\nstream\nABCD\nendstream",
  ]);
  await assert.rejects(() => extractPdfTextFast(lzw), /LZWDecode/);
});
