/**
 * Round-trip report for a USLM 2 file: every code section is printed to typed text,
 * parsed back and compared with the original.
 *
 *   npx vite-node scripts/corpus-report.ts -- fixtures/usc01.xml [--title 1] [--out FILE]
 */
import { writeFileSync } from "node:fs";
import { corpusReport } from "../src/core/corpus.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
const [path, ...rest] = args;
const titleArg = rest.indexOf("--title");
const title = titleArg >= 0 ? rest[titleArg + 1] : (/usc(\d+a?)\.xml$/.exec(path)?.[1] ?? "0").replace(/^0+/, "");
const report = corpusReport(path, title);
const outArg = rest.indexOf("--out");
const { detail, ...summary } = report;
if (outArg >= 0) writeFileSync(rest[outArg + 1], JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
void detail;
