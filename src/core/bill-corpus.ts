/**
 * Round trip of a USLM bill or resolution: printed to typed text (`printBill`),
 * parsed, written to Word and read back.
 *
 * For each file the report says whether
 *
 *   - the text check passes on the printed text;
 *   - the words are kept: the text of the source's preface and main equals the text of
 *     the parsed measure, white space aside;
 *   - the structure is kept: the sections, units, provisions, quoted blocks, tables of
 *     contents and appropriations headings, with their designators, in document order;
 *   - the Word file reads back as written and imports as the same typed text.
 */

import { toDocx } from "./docx.js";
import { fromDocx } from "./docx-import.js";
import { compile } from "./index.js";
import { printBill } from "./print-bill.js";
import { isLevel } from "./designators.js";
import type { XElement, XNode } from "./tree.js";
import { parseXml } from "./xml.js";

export interface BillReport {
  file: string;
  kind: "bill" | "resolution";
  characters: number;
  unsupported: string[];
  textCheck: boolean;
  wordsKept: boolean;
  structureKept: boolean;
  docx: boolean;
  /** Where the words or structure first differ, when they do. */
  firstDifference?: string;
}

const UNITS = new Set(["division", "title", "subtitle", "part", "subpart", "chapter", "subchapter"]);
const STRUCTURE = (n: string) => UNITS.has(n) || isLevel(n) || n === "section" || n === "quotedContent" || n === "toc" || n === "appropriations";
const SKIP = new Set(["meta", "signatures", "endorsement", "attestation", "distributionCode"]);
const bare = (s: string) => s.replace(/\s+/g, "");

/** The source's words and structure, from the DOM. */
function sourceFacts(root: Element): { text: string; structure: string[] } {
  let text = "";
  const structure: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3 || n.nodeType === 4) {
      text += (n as Text).data;
      return;
    }
    if (n.nodeType !== 1) return;
    const e = n as Element;
    const name = e.localName;
    if (SKIP.has(name) || e.getAttribute("display") === "no") return;
    if (STRUCTURE(name)) {
      const num = Array.from(e.childNodes).find((c) => c.nodeType === 1 && (c as Element).localName === "num") as Element | undefined;
      structure.push(`${name}${num?.getAttribute("value") ? ` ${num.getAttribute("value")}` : ""}`);
    }
    for (let c = e.firstChild; c; c = c.nextSibling) walk(c);
  };
  walk(root);
  return { text, structure };
}

/** The parsed measure's words and structure. */
function parsedFacts(root: XElement): { text: string; structure: string[] } {
  let text = "";
  const structure: string[] = [];
  const walk = (n: XNode) => {
    if (n.kind === "text") {
      text += n.text;
      return;
    }
    if (n.name === "meta") return;
    if (STRUCTURE(n.name)) {
      const num = n.children.find((c): c is XElement => c.kind === "element" && c.name === "num");
      structure.push(`${n.name}${num?.attrs.value ? ` ${num.attrs.value}` : ""}`);
    }
    n.children.forEach(walk);
  };
  walk(root);
  return { text, structure };
}

function firstDifference(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return `at ${i}: source “${a.slice(Math.max(0, i - 20), i + 30)}”, parsed “${b.slice(Math.max(0, i - 20), i + 30)}”`;
}

export async function billReport(file: string, xml: string, withDocx = true): Promise<BillReport> {
  const doc = parseXml(xml);
  const root = doc.documentElement as unknown as Element;
  const printed = printBill(root);
  const c = compile(printed.text, { kind: printed.kind });
  const src = sourceFacts(root);
  const ours = parsedFacts(c.parse.sections[0]);
  const wordsKept = bare(src.text) === bare(ours.text);
  const structureKept = src.structure.join("|") === ours.structure.join("|");
  let docx = false;
  if (withDocx) {
    const d = await toDocx(printed.text, { kind: printed.kind });
    const back = await fromDocx(d.bytes);
    docx = d.check.ok && back.ok && back.text === printed.text;
  }
  const report: BillReport = {
    file,
    kind: printed.kind,
    characters: printed.text.length,
    unsupported: printed.unsupported,
    textCheck: c.check.ok,
    wordsKept,
    structureKept,
    docx,
  };
  if (!wordsKept) report.firstDifference = `words ${firstDifference(bare(src.text), bare(ours.text))}`;
  else if (!structureKept) {
    let k = 0;
    while (k < src.structure.length && src.structure[k] === ours.structure[k]) k++;
    report.firstDifference = `structure at ${k}: source ${src.structure.slice(k, k + 3).join(", ") || "(end)"}; parsed ${ours.structure.slice(k, k + 3).join(", ") || "(end)"}`;
  }
  return report;
}
