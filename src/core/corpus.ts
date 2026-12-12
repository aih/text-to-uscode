/**
* Prints every code section of a USLM 2 file to typed text, parses it back and
 * compares the two trees. Writes a summary to stdout, or to a JSON file with --out.
 *
 *   npx vite-node scripts/corpus-report.ts fixtures/usc01.xml [--out docs/verification/usc01.json]
 */
import { readFileSync } from "node:fs";
import { compile } from "./index.js";
import { printSection } from "./print.js";
import { canonical, codeSections, parseXml } from "./xml.js";

export interface SectionReport {
  identifier: string;
  supported: boolean;
  unsupported: string[];
  roundTrip: boolean;
  checkOk: boolean;
}

export function corpusReport(path: string, title: string) {
  const doc = parseXml(readFileSync(path, "utf8"));
  const sections: SectionReport[] = [];
  for (const s of codeSections(doc)) {
    const printed = printSection(s);
    const out = compile(printed.text, { title });
    let roundTrip = false;
    if (out.parse.sections.length === 1) {
      const back = codeSections(parseXml(`<x xmlns="http://schemas.gpo.gov/xml/uslm">${out.xml.replace(/ xmlns="[^"]*"/, "")}</x>`))[0];
      roundTrip = back !== undefined && canonical(back) === canonical(s);
    }
    sections.push({
      identifier: s.getAttribute("identifier") ?? "",
      supported: printed.unsupported.length === 0,
      unsupported: printed.unsupported,
      roundTrip,
      checkOk: out.check.ok,
    });
  }
  const causes: Record<string, number> = {};
  for (const r of sections) for (const u of r.unsupported) causes[u] = (causes[u] ?? 0) + 1;
  return {
    file: path,
    sections: sections.length,
    supported: sections.filter((r) => r.supported).length,
    roundTrip: sections.filter((r) => r.roundTrip).length,
    supportedButFailed: sections.filter((r) => r.supported && !r.roundTrip).map((r) => r.identifier),
    checkFailures: sections.filter((r) => !r.checkOk).map((r) => r.identifier),
    unsupportedCauses: causes,
    detail: sections,
  };
}

