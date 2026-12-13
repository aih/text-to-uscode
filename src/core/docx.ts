/**
 * Typed text → a Word document (.docx).
 *
 * One typed line is one Word paragraph. A paragraph holds the line's text
 * without the markup tokens (`*`, `{intermediate} `, `^ `, the leading
 * indentation and the like); the formatting the tokens stand for is Word
 * formatting: italics, bold designators and headings, small capitals, and a
 * paragraph style per level (`USLM Level 1` for a subsection … `USLM Level 8`),
 * with a quoted block one step further in. Lines are numbered on each page, as
 * in a bill print.
 *
 * The package also carries a custom XML part (`customXml/item1.xml`, namespace
 * `DRAFT_NS`) with the typed text, its SHA-256, the USLM document, and for each
 * paragraph the source ranges of its characters. Reading the file back
 * (`readDocx`) finds that part; when the body still has the text it was written
 * with, the typed text is taken from it unchanged.
 *
 * After writing, the file is read back with `readDocx` and every paragraph is
 * compared with the text it was written from (`DocxResult.check`).
 */

import { strToU8, unzipSync, zipSync, strFromU8 } from "fflate";
import { wholeDocument } from "./document.js";
import { depthOf, isLevel } from "./designators.js";
import { type CompileOptions, compile } from "./index.js";
import { DRAFT_NS, paragraphText, readDocx, sha256, toBase64 } from "./ooxml.js";
import { serializeDocument } from "./serialize.js";
import { type XElement, type XNode, piecesOf } from "./tree.js";

export interface DocxOptions extends CompileOptions {
  /** Document title in the file's properties. */
  name?: string;
  /** Number the lines on each page. Default true. */
  lineNumbers?: boolean;
}

export interface DocxResult {
  bytes: Uint8Array;
  /** Each paragraph's text as written. */
  paragraphs: string[];
  /** The file read back holds every paragraph as written and the typed text in its custom part. */
  check: { ok: boolean; failure?: string };
}

export interface Style {
  italic?: boolean;
  bold?: boolean;
  smallCaps?: boolean;
  sup?: boolean;
}

/** Paragraph styles: id, display name, indent in twentieths of a point, alignment, run properties. */
const STEP = 360; // 0.25 inch
const PARA_STYLES: { id: string; name: string; left?: number; hanging?: number; firstLine?: number; center?: boolean; bold?: boolean; size?: number; before?: number }[] = [
  { id: "USLMCentered", name: "USLM Centered", center: true },
  { id: "USLMDocTitle", name: "USLM Document Title", center: true, bold: true, size: 28, before: 240 },
  { id: "USLMBody", name: "USLM Body", before: 120 },
  { id: "USLMClause", name: "USLM Clause", firstLine: STEP * 2, before: 120 },
  { id: "USLMUnit", name: "USLM Unit", center: true, before: 240 },
  { id: "USLMSection", name: "USLM Section", firstLine: STEP, before: 240 },
  { id: "USLMToc", name: "USLM Table of Contents", left: STEP * 3, hanging: STEP },
  { id: "USLMNote", name: "USLM Note", size: 20, before: 60 },
  { id: "USLMNoteHeading", name: "USLM Note Heading", center: true, size: 20, before: 120 },
  ...Array.from({ length: 9 }, (_, d) => ({ id: `USLMLevel${d}`, name: `USLM Level ${d}`, left: STEP * d, firstLine: STEP, before: 60 })),
];

const UNITS = new Set(["division", "title", "subtitle", "part", "subpart", "chapter", "subchapter"]);
const CENTERED = new Set(["congress", "session", "dc:type", "docNumber", "currentChamber"]);

/** The paragraph style for a line whose first character has these ancestors (outermost first). */
function paragraphStyle(chain: readonly XElement[]): string {
  const names = chain.map((e) => e.name);
  const has = (n: string) => names.includes(n);
  const last = chain[chain.length - 1];
  if (has("toc")) return "USLMToc";
  if (has("docTitle")) return "USLMDocTitle";
  if (has("preface")) return names.some((n) => CENTERED.has(n)) ? "USLMCentered" : "USLMBody";
  if (has("officialTitle")) return "USLMBody";
  if (has("enactingFormula") || has("resolvingClause") || has("recital")) return "USLMClause";
  if (has("notes")) return names.includes("heading") && !chain.some((e) => isLevel(e.name)) ? "USLMNoteHeading" : "USLMNote";
  if (has("sourceCredit")) return "USLMNote";
  const quotes = names.filter((n) => n === "quotedContent").length;
  // The innermost structural element.
  for (let i = chain.length - 1; i >= 0; i--) {
    const e = chain[i];
    if (e.name === "appropriations" && (last.name === "heading" || chain[i + 1]?.name === "heading")) return e.attrs.level === "small" ? "USLMBody" : "USLMUnit";
    if (UNITS.has(e.name) && (chain[i + 1]?.name === "num" || chain[i + 1]?.name === "heading")) return quotes ? `USLMLevel${Math.min(quotes, 8)}` : "USLMUnit";
    if (e.name === "section") return chain[i + 1]?.name === "num" || chain[i + 1]?.name === "heading" ? (quotes ? `USLMLevel${Math.min(quotes, 8)}` : "USLMSection") : `USLMLevel${Math.min(quotes, 8)}`;
    if (isLevel(e.name)) return `USLMLevel${Math.min(depthOf(e.name) + quotes, 8)}`;
  }
  return "USLMBody";
}

function runStyle(chain: readonly XElement[]): Style {
  const s: Style = {};
  for (let i = 0; i < chain.length; i++) {
    const e = chain[i];
    const parent = chain[i - 1];
    if (e.name === "i") s.italic = true;
    if (e.name === "b") s.bold = true;
    if (e.name === "sup" || (e.name === "ref" && /footnoteRef/.test(e.attrs.class ?? ""))) s.sup = true;
    if (e.name === "docTitle" || e.name === "docNumber" || e.name === "dc:type") s.bold = true;
    if ((e.name === "num" || e.name === "heading") && parent && (parent.name === "section" || UNITS.has(parent.name))) s.bold = true;
    if (e.name === "num" && parent && isLevel(parent.name)) s.bold = true;
    if (/\bsmallCaps\b/.test(e.attrs.class ?? "")) s.smallCaps = true;
    if (/\bnoSmallCaps\b/.test(e.attrs.class ?? "")) s.smallCaps = false;
  }
  return s;
}

/** One typed line as Word shows it: its visible text, its runs, its paragraph style and the source ranges of its characters. */
export interface VisibleLine {
  text: string;
  runs: { text: string; style: Style }[];
  style: string;
  /** [line start, then pairs of (source offset, length)]. */
  ranges: number[];
}

/** Every typed line as a Word paragraph would hold it: the line's text without its markup tokens. */
export function visibleLines(text: string, options: CompileOptions = {}): { compiled: ReturnType<typeof compile>; lines: VisibleLine[] } {
  const c = compile(text, options);
  const n = text.length;

  // For every input offset that is text (not a markup token): its run style, and the ancestors of its text node.
  const styleAt: (Style | undefined)[] = new Array(n);
  const chainAt: (readonly XElement[] | undefined)[] = new Array(n);
  const walk = (node: XNode, chain: XElement[]) => {
    if (node.kind === "text") {
      const st = runStyle(chain);
      const frozen = [...chain];
      for (const [a, b] of piecesOf(node)) {
        for (let i = a; i < b; i++) {
          styleAt[i] = st;
          chainAt[i] = frozen;
        }
      }
      return;
    }
    chain.push(node);
    for (const k of node.children) walk(k, chain);
    chain.pop();
  };
  for (const s of c.parse.sections) walk(s, []);

  const spans: [number, number][] = [];
  {
    let start = 0;
    for (const m of text.matchAll(/\r\n|\n|\r/g)) {
      spans.push([start, m.index ?? 0]);
      start = (m.index ?? 0) + m[0].length;
    }
    spans.push([start, n]);
  }
  const lines: VisibleLine[] = [];
  for (const [a, b] of spans) {
    const runs: { text: string; style: Style }[] = [];
    const ranges: number[] = [a];
    let first: readonly XElement[] | undefined;
    for (let i = a; i < b; i++) {
      const st = styleAt[i];
      if (!st) continue;
      first ??= chainAt[i];
      const last = runs[runs.length - 1];
      if (last && last.style === st) last.text += text[i];
      else runs.push({ text: text[i], style: st });
      const k = ranges.length;
      if (k > 1 && ranges[k - 2] + ranges[k - 1] === i) ranges[k - 1]++;
      else ranges.push(i, 1);
    }
    lines.push({ text: runs.map((r) => r.text).join(""), runs, style: first ? paragraphStyle(first) : "USLMBody", ranges });
  }
  return { compiled: c, lines };
}

export async function toDocx(text: string, options: DocxOptions = {}): Promise<DocxResult> {
  const docx = await import("docx");
  const { Document, Packer, Paragraph, TextRun } = docx;
  const { compiled: c, lines } = visibleLines(text, options);
  const written = lines.map((l) => l.text);
  const map = lines.map((l) => l.ranges);
  const paragraphs = lines.map(
    (l) =>
      new Paragraph({
        style: l.style,
        children: l.runs.map(
          (r) =>
            new TextRun({
              text: r.text,
              italics: r.style.italic,
              bold: r.style.bold,
              smallCaps: r.style.smallCaps,
              superScript: r.style.sup,
            }),
        ),
      }),
  );

  const doc = new Document(documentOptions(docx, paragraphs, options));
  const packed = new Uint8Array(await Packer.toArrayBuffer(doc));

  // The custom XML part.
  const uslm = wholeDocument(c.parse, options.title ?? "1");
  const part =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<draft xmlns="${DRAFT_NS}" version="1" kind="${c.kind}" title="${escapeAttr(options.title ?? "")}">` +
    `<text sha256="${await sha256(text)}">${toBase64(text)}</text>` +
    `<uslm>${toBase64(uslm)}</uslm>` +
    `<map visibleSha256="${await sha256(written.join("\n"))}">${JSON.stringify(map)}</map>` +
    `</draft>`;
  const bytes = withCustomPart(packed, part);

  const check = await readBack(bytes, written, text);
  return { bytes, paragraphs: written, check };
}

type DocxModule = typeof import("docx");

/** The document's properties, the USLM paragraph styles and line numbering, around `children`. */
export function documentOptions(docx: DocxModule, children: InstanceType<DocxModule["Paragraph"]>[], options: DocxOptions) {
  const { AlignmentType, LineNumberRestartFormat } = docx;
  return {
    title: options.name,
    creator: "USLM Editor",
    styles: {
      default: { document: { run: { font: "Times New Roman", size: 24 } } },
      paragraphStyles: PARA_STYLES.map((s) => ({
        id: s.id,
        name: s.name,
        basedOn: "Normal",
        quickFormat: true,
        run: { ...(s.bold ? { bold: true } : {}), ...(s.size ? { size: s.size } : {}) },
        paragraph: {
          ...(s.center ? { alignment: AlignmentType.CENTER } : {}),
          indent: { ...(s.left ? { left: s.left } : {}), ...(s.hanging ? { hanging: s.hanging } : {}), ...(s.firstLine ? { firstLine: s.firstLine } : {}) },
          spacing: { before: s.before ?? 0, after: 0, line: 360 },
        },
      })),
    },
    sections: [
      {
        properties: options.lineNumbers === false ? {} : { lineNumbers: { countBy: 1, restart: LineNumberRestartFormat.NEW_PAGE, distance: 360 } },
        children,
      },
    ],
  };
}

/** Adds `customXml/item1.xml` with its properties part and the relationship from the document. */
function withCustomPart(zip: Uint8Array, xml: string): Uint8Array {
  const files = unzipSync(zip);
  const id = "{6F3C9E2A-1B7D-4C5E-9A0F-2D8B4E6C1A37}";
  files["customXml/item1.xml"] = strToU8(xml);
  files["customXml/itemProps1.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<ds:datastoreItem ds:itemID="${id}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"><ds:schemaRefs><ds:schemaRef ds:uri="${DRAFT_NS}"/></ds:schemaRefs></ds:datastoreItem>`,
  );
  files["customXml/_rels/item1.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps" Target="itemProps1.xml"/></Relationships>`,
  );
  const relsName = "word/_rels/document.xml.rels";
  files[relsName] = strToU8(
    strFromU8(files[relsName]).replace(
      "</Relationships>",
      `<Relationship Id="rIdUslmDraft" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../customXml/item1.xml"/></Relationships>`,
    ),
  );
  let types = strFromU8(files["[Content_Types].xml"]);
  if (!/Extension="xml"/.test(types)) types = types.replace("</Types>", `<Default Extension="xml" ContentType="application/xml"/></Types>`);
  types = types.replace(
    "</Types>",
    `<Override PartName="/customXml/itemProps1.xml" ContentType="application/vnd.openxmlformats-officedocument.customXmlProperties+xml"/></Types>`,
  );
  files["[Content_Types].xml"] = strToU8(types);
  return zipSync(files, { level: 6 });
}

async function readBack(bytes: Uint8Array, written: string[], text: string): Promise<{ ok: boolean; failure?: string }> {
  let back;
  try {
    back = readDocx(bytes);
  } catch (e) {
    return { ok: false, failure: `the file does not read back: ${(e as Error).message}` };
  }
  if (back.paragraphs.length !== written.length) return { ok: false, failure: `${back.paragraphs.length} paragraphs read back, ${written.length} written` };
  for (let i = 0; i < written.length; i++) {
    const got = paragraphText(back.paragraphs[i]);
    if (got !== written[i]) return { ok: false, failure: `paragraph ${i + 1} reads back as “${got.slice(0, 60)}”, written “${written[i].slice(0, 60)}”` };
  }
  if (!back.draft) return { ok: false, failure: "the custom XML part does not read back" };
  if (back.draft.text !== text || back.draft.sha256 !== (await sha256(text))) return { ok: false, failure: "the typed text in the custom XML part differs" };
  return { ok: true };
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}
