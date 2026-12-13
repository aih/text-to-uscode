/**
 * Round trip of GovInfo's USLM bills (`scripts/fetch-bills.ts`) and the bill fixtures
 * of aih/statutes-at-large: printed to typed text, parsed, written to Word and read back.
 *
 *   npx vite-node scripts/bills-report.ts -- [DIR or FILE …] [--out docs/verification/bills-docx.json]
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type BillReport, billReport } from "../src/core/bill-corpus.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
const outAt = args.indexOf("--out");
const out = outAt >= 0 ? args.splice(outAt, 2)[1] : "";
const paths: string[] = [];
const walk = (p: string) => {
  if (statSync(p).isDirectory()) for (const f of readdirSync(p).sort()) walk(join(p, f));
  else if (/\.xml$/.test(p) && /^BILLS-/.test(basename(p))) paths.push(p);
};
for (const a of args.length ? args : ["data/bills"]) walk(a);

const rows: BillReport[] = [];
const t0 = Date.now();
for (const p of paths) {
  const xml = readFileSync(p, "utf8");
  // USLM only: GovInfo's bill.dtd files have no namespace.
  if (!/<(bill|resolution)\b[^>]*xmlns="http:\/\/schemas\.gpo\.gov\/xml\/uslm"/.test(xml.slice(0, 3000))) continue;
  try {
    rows.push(await billReport(basename(p), xml));
  } catch (e) {
    rows.push({ file: basename(p), kind: "bill", characters: 0, unsupported: ["error"], textCheck: false, wordsKept: false, structureKept: false, docx: false, firstDifference: String(e) });
  }
}
const n = (f: (r: BillReport) => boolean) => rows.filter(f).length;
const causes: Record<string, number> = {};
for (const r of rows) for (const u of r.unsupported) causes[u] = (causes[u] ?? 0) + 1;
const summary = {
  files: rows.length,
  characters: rows.reduce((s, r) => s + r.characters, 0),
  textCheck: n((r) => r.textCheck),
  wordsKept: n((r) => r.wordsKept),
  structureKept: n((r) => r.structureKept),
  docx: n((r) => r.docx),
  allFour: n((r) => r.textCheck && r.wordsKept && r.structureKept && r.docx),
  /** Every element printed, the enrolled bill's dateline and signatures aside. */
  printedWhole: n((r) => r.unsupported.every((u) => u === "enrolledDateline" || u === "signatures")),
  unsupportedCauses: Object.fromEntries(Object.entries(causes).sort((a, b) => b[1] - a[1])),
  seconds: Math.round((Date.now() - t0) / 1000),
};
console.log(JSON.stringify(summary, null, 2));
if (out) writeFileSync(out, JSON.stringify({ generated: new Date().toISOString().slice(0, 10), command: `npx vite-node scripts/bills-report.ts -- ${args.join(" ")} --out ${out}`, ...summary, detail: rows }, null, 2) + "\n");
