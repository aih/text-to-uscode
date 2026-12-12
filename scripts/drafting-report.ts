/**
 * Runs the drafting checks over every printable code section of USLM 2 files and
 * counts the sections each check reports on. Enacted law is the baseline: a check
 * that fires on much of it is miscalibrated.
 *
 *   npx vite-node scripts/drafting-report.ts FILE:TITLE… [--out PATH] [--examples CODE]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { draftingChecks } from "../src/core/drafting.js";
import { parse } from "../src/core/parse.js";
import { printSection } from "../src/core/print.js";
import { codeSections, parseXml } from "../src/core/xml.js";

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const out = opt("--out");
const exampleCode = opt("--examples");
const files = [];
for (const arg of args) {
  const [file, title] = arg.split(":");
  const sectionsWith: Record<string, number> = {};
  let printable = 0;
  let withAny = 0;
  for (const s of codeSections(parseXml(readFileSync(file, "utf8")))) {
    const p = printSection(s);
    if (p.unsupported.length) continue;
    printable++;
    const ds = draftingChecks(parse(p.text, { title }));
    if (ds.length) withAny++;
    for (const c of new Set(ds.map((d) => d.code))) sectionsWith[c] = (sectionsWith[c] ?? 0) + 1;
    for (const d of ds.filter((d) => d.code === exampleCode)) {
      const ls = p.text.lastIndexOf("\n", d.span[0]) + 1;
      const le = p.text.indexOf("\n", d.span[1]);
      console.log(`${s.getAttribute("identifier")}: ${d.message}\n    ${p.text.slice(ls, le < 0 ? undefined : le).slice(0, 200)}`);
    }
  }
  files.push({ file: basename(file), printable, withAny, sectionsWith: Object.fromEntries(Object.entries(sectionsWith).sort()) });
}
const report = {
  note: "Printable sections of each file; withAny: those with at least one finding; sectionsWith: those on which each check reports",
  files,
};
if (out) writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
else if (!exampleCode) console.log(JSON.stringify(report, null, 2));
