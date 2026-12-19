#!/usr/bin/env node
/**
 * Token-only live latency & protocol diagnostic for JUET's portal.
 * Never accepts passwords or solves captchas — copy a live Bearer token from
 * your own signed-in browser session's `juet.portal.session.v1` localStorage entry.
 *
 * Usage:
 *   JUET_TOKEN=... JUET_INSTITUTE_ID=... [JUET_COMPANY_ID=...] node scripts/bench-juet-live.mjs
 */
import https from "node:https";
import { performance } from "node:perf_hooks";
import { portalTlsOptions } from "../shared/portal-tls.js";
import { makeLocalName } from "../packages/core/src/crypto.js";
import { featurePostEndpoints, marksReportEndpoints } from "../packages/core/src/reads/endpoints.js";
import { parseMarksReport } from "../packages/core/src/marks.js";

const TOKEN = process.env.JUET_TOKEN?.trim();
const INSTITUTE_ID = process.env.JUET_INSTITUTE_ID?.trim();
const COMPANY_ID = process.env.JUET_COMPANY_ID?.trim() || "";
const RUN_SWEEP = process.env.BENCH_SWEEP === "1";
const ORIGIN = "https://studentportal.juet.ac.in";
const API_BASE = "/StudentPortalAPI";
// JUET returns 401 when User-Agent is omitted (Node https.request default).
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

if (!TOKEN || !INSTITUTE_ID) {
  console.error("Set JUET_TOKEN and JUET_INSTITUTE_ID (from localStorage juet.portal.session.v1).");
  process.exit(1);
}

const agent = new https.Agent({ ...portalTlsOptions(), keepAlive: true, maxFreeSockets: 16 });

async function request(method, path, payload, accept = "application/json") {
  const { encrypted } = await makeLocalName();
  const body = payload != null ? JSON.stringify(payload) : null;
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: "studentportal.juet.ac.in",
      port: 443,
      path: `${API_BASE}${path}`,
      method,
      agent,
      headers: {
        Origin: ORIGIN,
        Referer: `${ORIGIN}/studentportal/`,
        "User-Agent": USER_AGENT,
        Accept: accept,
        Authorization: `Bearer ${TOKEN}`,
        LocalName: encrypted,
        ...(body != null ? {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        } : {}),
      },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const ms = performance.now() - t0;
        const buf = Buffer.concat(chunks);
        let json = null;
        if (accept === "application/json") {
          try { json = JSON.parse(buf.toString("utf8")); } catch {}
        }
        resolve({ status: res.statusCode, ms, bytes: buf.length, contentType: res.headers["content-type"] ?? "", buf, json });
      });
    });
    req.setTimeout(55_000, () => req.destroy(new Error("timeout 55s")));
    req.on("error", reject);
    if (body != null) req.end(body);
    else req.end();
  });
}

const post = (path, payload) => request("POST", path, payload, "application/json");
const getPdf = (path) => request("GET", path, null, "application/pdf");

async function time(label, path, payload) {
  try {
    const res = await post(path, payload);
    console.log(`${label.padEnd(36)} ${res.status}  ${res.ms.toFixed(0).padStart(6)}ms  ${(res.bytes / 1024).toFixed(1).padStart(6)}KB`);
    return res;
  } catch (err) {
    console.log(`${label.padEnd(36)} ERR  ${err.message}`);
    return null;
  }
}

const attList = (res) => {
  const r = res?.json?.response;
  return r?.studentAttdsummarylist ?? r?.student_attdsummarylist ?? r?.attdsummarylist ?? r?.summary ?? r?.rows ?? [];
};

const rowIds = (r) => ({
  L: String(r.Lsubjectcomponentid ?? "").split(",").map((s) => s.trim()).filter((s) => s && s !== "0" && s !== "null" && s !== "undefined"),
  T: String(r.Tsubjectcomponentid ?? "").split(",").map((s) => s.trim()).filter((s) => s && s !== "0" && s !== "null" && s !== "undefined"),
  P: String(r.Psubjectcomponentid ?? "").split(",").map((s) => s.trim()).filter((s) => s && s !== "0" && s !== "null" && s !== "undefined"),
});

function summarizeAtt(list) {
  const byType = {};
  const keys = new Set();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    for (const k of Object.keys(item)) keys.add(k);
    const ct = JSON.stringify(item.classtype ?? null);
    byType[ct] = (byType[ct] ?? 0) + 1;
  }
  return { count: list.length, byType, keys: [...keys].sort() };
}

function rowSig(item) {
  // Exclude classtype so separate vs combined compare content, while typeMap tracks classtype separately.
  return JSON.stringify([
    item?.datetime ?? item?.date ?? null,
    item?.present ?? item?.attendance ?? item?.status ?? null,
    item?.attendancestatus ?? null,
    item?.attendanceby ?? null,
  ]);
}

function diffMultisets(aList, bList) {
  const counts = new Map();
  for (const item of aList) {
    const k = rowSig(item);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let extra = 0;
  for (const item of bList) {
    const k = rowSig(item);
    const c = counts.get(k) ?? 0;
    if (c > 0) counts.set(k, c - 1);
    else extra++;
  }
  let missing = 0;
  for (const c of counts.values()) missing += c;
  return { exactMatch: missing === 0 && extra === 0, missing, extra };
}

const lov = await time("attendance.registrations", featurePostEndpoints.attendance.registrations, { instituteid: INSTITUTE_ID });
const header = lov?.json?.response?.headerlist?.[0];
const sem = lov?.json?.response?.semlist?.[0];
if (!sem) {
  console.log("No active semester returned (token may be expired).");
  process.exit(0);
}

const detail = await time("attendance.overview", featurePostEndpoints.attendance.overview, {
  instituteid: INSTITUTE_ID,
  stynumber: header?.stynumber,
  registrationid: sem.registrationid,
  registrationcode: sem.registrationcode,
});

const rows = detail?.json?.response?.studentattendancelist ?? [];
console.log(`Overview rows: ${rows.length}`);
if (rows.length) {
  const allKeys = new Set();
  for (const r of rows) for (const k of Object.keys(r ?? {})) allKeys.add(k);
  console.log("Overview row keys:", [...allKeys].sort().join(", "));
  const withMulti = rows.filter((r) => {
    const ids = rowIds(r);
    return [ids.L, ids.T, ids.P].filter((a) => a.length > 0).length >= 2;
  });
  const withLTP = rows.filter((r) => {
    const ids = rowIds(r);
    return ids.L.length && ids.T.length && ids.P.length;
  });
  const dist = rows.map((r) => {
    const ids = rowIds(r);
    return `${ids.L.length ? "L" : ""}${ids.T.length ? "T" : ""}${ids.P.length ? "P" : ""}` || "none";
  });
  console.log(`Component shapes (${withMulti.length} multi, ${withLTP.length} LTP):`, dist.join(", "));
}

const mkPayload = (subjectid, subjectcode, ids) => ({
  instituteid: INSTITUTE_ID,
  subjectid,
  registrationid: sem.registrationid,
  cmpidkey: ids.map((subjectcomponentid) => ({ subjectcomponentid })),
  subjectcode,
  registrationcode: sem.registrationcode,
});

// Prefer a subject with L+T+P, else L+T (or any 2+ component subject).
const pickMulti = () => {
  const ltp = rows.find((r) => { const i = rowIds(r); return i.L.length && i.T.length && i.P.length; });
  if (ltp) return ltp;
  return rows.find((r) => { const i = rowIds(r); return [i.L, i.T, i.P].filter((a) => a.length > 0).length >= 2; });
};

const sample = pickMulti() ?? rows.find((r) => rowIds(r).L.length);
if (sample) {
  const ids = rowIds(sample);
  const presentTypes = ["L", "T", "P"].filter((t) => ids[t].length > 0);
  const subCode = sample.individualsubjectcode ?? sample.subjectcode;
  const allIds = [...new Set(presentTypes.flatMap((t) => ids[t]))];

  if (presentTypes.length >= 2) {
    console.log(`\n=== Separate vs combined (${presentTypes.join("+")}) parity probe ===`);
    const sepResults = await Promise.all(presentTypes.map(async (t) => {
      const res = await time(`subject.separate_${t}`, featurePostEndpoints.attendance.current, mkPayload(sample.subjectid, subCode, ids[t]));
      const list = attList(res);
      const sum = summarizeAtt(list);
      console.log(`  separate_${t} summary: count=${sum.count} classtype=${JSON.stringify(sum.byType)} respKeys=${Object.keys(res?.json?.response ?? {}).sort().join(",")}`);
      return { t, list, sum };
    }));

    const combined = await time(`subject.combined_${presentTypes.join("")}`, featurePostEndpoints.attendance.current, mkPayload(sample.subjectid, subCode, allIds));
    const combList = attList(combined);
    const combSum = summarizeAtt(combList);
    console.log(`  combined summary: count=${combSum.count} classtype=${JSON.stringify(combSum.byType)} rowKeys=${combSum.keys.join(",")} respKeys=${Object.keys(combined?.json?.response ?? {}).sort().join(",")}`);
    const sepFlat = sepResults.flatMap((r) => r.list);
    const diff = diffMultisets(sepFlat, combList);
    console.log("  parity (all rows multiset):", JSON.stringify(diff));
    if (!diff.exactMatch) {
      const combCounts = new Map();
      for (const item of combList) {
        const k = rowSig(item);
        combCounts.set(k, (combCounts.get(k) ?? 0) + 1);
      }
      const sepByDt = new Map();
      for (const { t, list } of sepResults) {
        for (const item of list) {
          const dt = item?.datetime ?? item?.date ?? "";
          const arr = sepByDt.get(dt) ?? [];
          arr.push({ t, present: item?.present ?? item?.attendance ?? null });
          sepByDt.set(dt, arr);
        }
      }
      const missingMeta = [];
      for (const { t, list } of sepResults) {
        for (const item of list) {
          const k = rowSig(item);
          const c = combCounts.get(k) ?? 0;
          if (c > 0) combCounts.set(k, c - 1);
          else {
            const dt = item?.datetime ?? item?.date ?? "";
            const peers = sepByDt.get(dt) ?? [];
            missingMeta.push({
              from: t,
              duplicateDatetimeAcrossComponents: new Set(peers.map((p) => p.t)).size > 1,
              duplicateDatetimeInSameComponent: peers.filter((p) => p.t === t).length > 1,
              sameStatusPeers: peers.length,
            });
          }
        }
      }
      console.log("  missing row structure:", JSON.stringify(missingMeta));
    }
  }

  // Probe timing for a second L-only subject and a P-only lab subject in parallel.
  const otherL = rows.find((r) => r !== sample && rowIds(r).L.length > 0 && !rowIds(r).T.length && !rowIds(r).P.length);
  const labP = rows.find((r) => rowIds(r).P.length > 0);
  if (otherL || labP) {
    console.log("\n=== Component latency spot check (L vs P) ===");
    await Promise.all([
      otherL ? (async () => {
        const res = await time("subject.other_L", featurePostEndpoints.attendance.current, mkPayload(otherL.subjectid, otherL.individualsubjectcode ?? otherL.subjectcode, rowIds(otherL).L));
        console.log(`  other_L count=${attList(res).length}`);
      })() : null,
      labP ? (async () => {
        const res = await time("subject.lab_P", featurePostEndpoints.attendance.current, mkPayload(labP.subjectid, labP.individualsubjectcode ?? labP.subjectcode, rowIds(labP).P));
        console.log(`  lab_P count=${attList(res).length}`);
      })() : null,
    ].filter(Boolean));
  }

  if (RUN_SWEEP && ids.L.length) {
    console.log("\n=== Concurrency sweep on getstudentsubjectpersentage ===");
    for (const n of [1, 6, 8, 10]) {
      const t0 = performance.now();
      const res = await Promise.all(Array.from({ length: n }, () => post(featurePostEndpoints.attendance.current, mkPayload(sample.subjectid, subCode, ids.L))));
      const wall = performance.now() - t0;
      const statuses = [...new Set(res.map((r) => r.status))].join(",");
      const times = res.map((r) => Math.round(r.ms)).join(", ");
      console.log(`concurrency=${n}  wall=${wall.toFixed(0)}ms  status=[${statuses}]  each=[${times}]`);
    }
  }
}

console.log("\n=== Other endpoints latency ===");
const marksSems = await time("marks.semesters", featurePostEndpoints.marks.semesters, { instituteid: INSTITUTE_ID });
const markSemList = marksSems?.json?.response?.semestercode ?? [];
const firstMarkSem = markSemList[0];
if (COMPANY_ID && firstMarkSem) {
  await time("marks.rows", featurePostEndpoints.marks.rows, {
    instituteid: INSTITUTE_ID, registrationid: firstMarkSem.registrationid, companyid: COMPANY_ID,
  });
}

function pdfStruct(pages, expectedCode) {
  const flat = pages.flat();
  const joined = flat.map((i) => i.text).join(" ").replace(/\s+/g, " ");
  const regMatch = joined.match(/Registration\s*Code\s*:\s*(\S+)/i)?.[1] ?? null;
  const omfm = flat.filter((i) => i.text.trim() === "OM/FM").length;
  const owwt = flat.filter((i) => i.text.trim() === "OW/WT").length;
  const tp = flat.filter((i) => /^(?:T|P|TEST|PRAC)[-_\s]*\d+$/i.test(i.text.trim())).length;
  const courses = flat.filter((i) => /^\([A-Z0-9][A-Z0-9._-]*\)$/.test(i.text.trim())).length;
  const nonEmpty = flat.filter((i) => i.text.trim().length > 0).length;
  const hasRegLabel = /Registration\s*Code/i.test(joined);
  const regCodeMatches = regMatch === expectedCode;
  const regMatchLen = regMatch?.length ?? 0;
  return { pages: pages.length, items: flat.length, nonEmpty, hasRegLabel, regCodeMatches, regMatchLen, omfm, owwt, tp, courses };
}

for (const [idx, markSem] of markSemList.slice(0, 2).entries()) {
  if (!markSem?.registrationid || !markSem?.registrationcode) continue;
  const reportPath = `${marksReportEndpoints.standard}/${INSTITUTE_ID}/${markSem.registrationid}/${markSem.registrationcode}`;
  try {
    const pdfRes = await getPdf(reportPath);
    console.log(`${`marks.report[${idx}] (PDF)`.padEnd(36)} ${pdfRes.status}  ${pdfRes.ms.toFixed(0).padStart(6)}ms  ${(pdfRes.bytes / 1024).toFixed(1).padStart(6)}KB  type=${pdfRes.contentType}`);
    if (pdfRes.status === 200 && pdfRes.bytes > 0 && pdfRes.buf.subarray(0, 5).toString("latin1") === "%PDF-") {
      const raw = pdfRes.buf.toString("latin1");
      const version = raw.slice(0, 8).trim();
      const encrypted = /\/Encrypt\b/.test(raw);
      const hasObjStm = /\/ObjStm\b/.test(raw);
      const hasXRefStm = /\/Type\s*\/XRef\b/.test(raw);
      const hasToUnicode = /\/ToUnicode\b/.test(raw);
      const hasCID = /\/Identity-H\b|\/Type0\b/.test(raw);
      const filters = [...new Set(raw.match(/\/(FlateDecode|LZWDecode|ASCII85Decode|ASCIIHexDecode|RunLengthDecode|DCTDecode|JPXDecode|JBIG2Decode|CCITTFaxDecode)\b/g) ?? [])];
      console.log(`  PDF header=${version} encrypted=${encrypted} objStm=${hasObjStm} xrefStm=${hasXRefStm} toUnicode=${hasToUnicode} cid=${hasCID} filters=[${filters.join(",")}]`);
      const { extractPdfTextFast } = await import("../packages/web/src/lib/pdfTextFast.ts");
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");

      let fastPages = null, fastMs = 0, fastErr = null, fastRows = null, fastParseErr = null;
      try {
        const tFast = performance.now();
        fastPages = await extractPdfTextFast(new Uint8Array(pdfRes.buf));
        fastMs = performance.now() - tFast;
        try { fastRows = parseMarksReport(fastPages, markSem.registrationcode); }
        catch (e) { fastParseErr = e?.message ?? String(e); }
      } catch (e) { fastErr = e?.message ?? String(e); }

      let refPages = null, refMs = 0, refErr = null, refRows = null, refParseErr = null;
      try {
        const tRef = performance.now();
        const task = getDocument({ data: new Uint8Array(pdfRes.buf), useSystemFonts: true });
        const doc = await task.promise;
        refPages = [];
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
        refMs = performance.now() - tRef;
        try { refRows = parseMarksReport(refPages, markSem.registrationcode); }
        catch (e) { refParseErr = e?.message ?? String(e); }
      } catch (e) { refErr = e?.message ?? String(e); }

      console.log(`  fast: ms=${fastMs.toFixed(1)} err=${fastErr} parseErr=${fastParseErr} rows=${fastRows?.length ?? "n/a"} struct=${fastPages ? JSON.stringify(pdfStruct(fastPages, markSem.registrationcode)) : "n/a"}`);
      console.log(`  pdfjs: ms=${refMs.toFixed(1)} err=${refErr} parseErr=${refParseErr} rows=${refRows?.length ?? "n/a"} struct=${refPages ? JSON.stringify(pdfStruct(refPages, markSem.registrationcode)) : "n/a"}`);
      if (fastRows && refRows) {
        console.log(`  PDF rows exactMatch=${JSON.stringify(fastRows) === JSON.stringify(refRows)}`);
      }
      if (fastPages && refPages) {
        // Structural diff only (no text leaked): compare non-empty token counts, numeric/punct classes, coord delta.
        const fn = fastPages.flat().filter((i) => i.text.trim());
        const rn = refPages.flat().filter((i) => i.text.trim());
        const fSet = new Map();
        for (const i of fn) fSet.set(i.text.trim(), (fSet.get(i.text.trim()) ?? 0) + 1);
        let matched = 0, unmatchedRef = 0;
        let maxDx = 0, maxDy = 0;
        const rCoords = new Map();
        for (const i of rn) {
          const k = i.text.trim();
          const c = fSet.get(k) ?? 0;
          if (c > 0) { fSet.set(k, c - 1); matched++; }
          else unmatchedRef++;
          if (!rCoords.has(k)) rCoords.set(k, i);
        }
        for (const i of fn) {
          const r = rCoords.get(i.text.trim());
          if (r) {
            maxDx = Math.max(maxDx, Math.abs(i.x - r.x));
            maxDy = Math.max(maxDy, Math.abs(i.y - r.y));
          }
        }
        const sampleTypes = [...fSet.entries()].filter(([, c]) => c > 0).slice(0, 8)
          .map(([t, c]) => `${/^\d+$/.test(t) ? "num" : /^[A-Za-z]+$/.test(t) ? "alpha" : "mixed"}(len=${t.length})x${c}`);
        const unmatchedFast = [...fSet.values()].reduce((a, b) => a + b, 0);
        console.log(`  token parity: fast=${fn.length} pdfjs=${rn.length} matched=${matched} unmatchedFast=${unmatchedFast} unmatchedRef=${unmatchedRef} maxDx=${maxDx.toFixed(2)} maxDy=${maxDy.toFixed(2)} fastOnlyKinds=[${sampleTypes.join(",")}]`);
      }
    }
  } catch (err) {
    console.log(`${`marks.report[${idx}] (PDF)`.padEnd(36)} ERR  ${err.message}`);
  }
}
await time("exams.semesters", featurePostEndpoints.exams.semesters, { instituteid: INSTITUTE_ID });
await time("cgpa.gradeInfo", featurePostEndpoints.cgpa.gradeInfo, { instituteid: INSTITUTE_ID });
await time("cgpa.gradeRegistrations", featurePostEndpoints.cgpa.gradeRegistrations, { instituteid: INSTITUTE_ID });
await time("more.facultyRegistrations", featurePostEndpoints.more.facultyRegistrations, { instituteid: INSTITUTE_ID });
agent.destroy();
