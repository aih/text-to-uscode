/**
 * USLM 2 → PDF in the layout of the printed Code: a running head with the title
 * and the section on each page, page numbers at the foot, levels indented one
 * step each, designators bold, subdivision headings in small caps. The text is
 * real text in embedded fonts, so it can be selected, searched and copied.
 *
 * `pdfBlocks` reads the XML into paragraphs of styled runs; `toPdf` sets them on
 * US Letter pages with pdf-lib. Neither needs a DOM.
 */

import { DOMParser } from "@xmldom/xmldom";
import type { PDFFont } from "pdf-lib";

export type Face = "regular" | "bold" | "italic" | "boldItalic";

export interface Run {
  text: string;
  face: Face;
  smallCaps?: boolean;
  /** Raised and smaller, as a footnote reference. */
  sup?: boolean;
}

export interface Block {
  runs: Run[];
  /** Indent in steps of 1.5 em. */
  level: number;
  size: number;
  align?: "left" | "center";
  /** Space above, in points. */
  before: number;
  /** First-line indent, in points. */
  firstLine?: number;
  /** The section this block belongs to, as its running head prints it. */
  section: string;
}

const LEVELS = new Set(["section", "subsection", "paragraph", "subparagraph", "clause", "subclause", "item", "subitem", "subsubitem"]);
const BODY = 11;
const NOTE = 9.5;

const elements = (n: Node) => Array.from(n.childNodes).filter((c): c is Element => c.nodeType === 1);
const name = (e: Element) => e.localName ?? e.nodeName.replace(/^.*:/, "");
const text = (n: Node): string => (n.nodeType === 3 ? n.nodeValue ?? "" : Array.from(n.childNodes).map(text).join(""));

/** The inline content of `node` as runs, in reading order. */
function runs(node: Node, style: Omit<Run, "text">, out: Run[] = []): Run[] {
  const own = node.nodeType === 1 ? (node as Element).getAttribute("class") ?? "" : "";
  if (/\bsmallCaps\b/.test(own)) style = { ...style, smallCaps: true };
  for (const c of Array.from(node.childNodes)) {
    if (c.nodeType === 3) {
      const t = (c.nodeValue ?? "").replace(/\s+/g, " ");
      if (t) out.push({ ...style, text: t });
      continue;
    }
    if (c.nodeType !== 1) continue;
    const e = c as Element;
    const cls = e.getAttribute("class") ?? "";
    const n = name(e);
    if (n === "footnote") continue;
    let next = { ...style };
    if (n === "i") next.face = style.face === "bold" ? "boldItalic" : "italic";
    if (n === "b") next.face = style.face === "italic" ? "boldItalic" : "bold";
    if (n === "sup" || (n === "ref" && /footnoteRef/.test(cls))) next.sup = true;
    if (/\bsmallCaps\b/.test(cls)) next.smallCaps = true;
    if (/\bnoSmallCaps\b/.test(cls)) next.smallCaps = false;
    runs(e, next, out);
  }
  return out;
}

const plain: Omit<Run, "text"> = { face: "regular" };

/** The paragraphs of a USLM document or fragment, in reading order. */
export function pdfBlocks(xml: string): Block[] {
  const doc = new DOMParser().parseFromString(/^\s*(<\?xml|<uscDoc)/.test(xml) ? xml : `<wrap>${xml}</wrap>`, "text/xml");
  const blocks: Block[] = [];
  let section = "";
  const footnotes: Element[] = [];

  /** `carried`: a parent's designator and heading with no text after them, run into this level's first line as in "(d)(1)". */
  const level = (e: Element, depth: number, carried?: { runs: Run[]; depth: number }) => {
    const kids = elements(e);
    const lead: Run[] = carried ? carried.runs.map((r, k, all) => (k === all.length - 1 ? { ...r, text: r.text.trimEnd() } : r)).filter((r) => r.text) : [];
    let i = 0;
    const num = kids.find((k) => name(k) === "num");
    const heading = kids.find((k) => name(k) === "heading");
    if (name(e) === "section") {
      section = `${text(num ?? e)} ${heading ? text(heading) : ""}`.replace(/\s+/g, " ").trim();
      const head: Run[] = [];
      if (num) runs(num, { face: "bold" }, head);
      if (heading) runs(heading, { face: "bold" }, head);
      blocks.push({ runs: head, level: 0, size: BODY + 1, before: blocks.length ? 18 : 0, section });
    } else {
      if (num) runs(num, { face: "bold" }, lead);
      if (heading) runs(heading, plain, lead);
    }
    while (i < kids.length && (name(kids[i]) === "num" || name(kids[i]) === "heading")) i++;
    const first = kids[i];
    if (first && (name(first) === "chapeau" || name(first) === "content") && name(e) !== "section") {
      runs(first, plain, lead);
      i++;
    }
    const rest = kids.slice(i);
    if (name(e) !== "section" && lead.length && rest.length && LEVELS.has(name(rest[0])) && i === kids.indexOf(num!) + 1) {
      level(rest[0], depth + 1, { runs: lead, depth: carried?.depth ?? depth });
      rest.shift();
    } else if (lead.length) blocks.push({ runs: lead, level: carried?.depth ?? depth, size: BODY, before: 4, section });
    for (const k of rest) {
      const n = name(k);
      footnotes.push(...Array.from(k.getElementsByTagName("footnote")));
      if (LEVELS.has(n)) level(k, depth + 1);
      else if (n === "chapeau" || n === "content" || n === "continuation") blocks.push({ runs: runs(k, plain), level: n === "continuation" ? Math.max(0, depth) : depth, size: BODY, before: 4, section });
      else if (n === "sourceCredit") blocks.push({ runs: runs(k, plain), level: 0, size: BODY - 1, before: 8, section });
      else if (n === "notes") notes(k);
      else if (n !== "num" && n !== "heading" && n !== "footnote") blocks.push({ runs: runs(k, plain), level: depth, size: BODY, before: 4, section });
    }
    if (name(e) === "section") {
      for (const f of footnotes.splice(0)) blocks.push({ runs: runs(f, plain), level: 0, size: NOTE, before: 4, section });
    }
  };

  const notes = (e: Element) => {
    for (const note of elements(e)) {
      const cross = note.getAttribute("role") === "crossHeading";
      for (const k of elements(note)) {
        if (name(k) === "heading") {
          blocks.push(cross
            ? { runs: [{ text: text(k).trim().toUpperCase(), face: "bold" }], level: 0, size: NOTE, align: "center", before: 14, section }
            : { runs: runs(k, { face: "regular", smallCaps: true }), level: 0, size: NOTE, align: "center", before: 10, section });
        } else {
          blocks.push({ runs: runs(k, plain), level: 0, size: NOTE, before: 3, firstLine: 14, section });
        }
      }
    }
  };

  const walk = (n: Node) => {
    for (const e of elements(n)) {
      if (name(e) === "section") level(e, 0);
      else if (name(e) !== "meta") walk(e);
    }
  };
  walk(doc as unknown as Node);
  return blocks;
}

export interface PdfFonts {
  regular: Uint8Array | ArrayBuffer;
  bold: Uint8Array | ArrayBuffer;
  italic: Uint8Array | ArrayBuffer;
  boldItalic: Uint8Array | ArrayBuffer;
}

export interface PdfOptions {
  /** Text at the left of the running head, before the section (`Title 42—The Public Health and Welfare`). */
  head?: string;
  /** Document title in the PDF's properties. */
  title?: string;
  /** TrueType, OpenType or WOFF faces to embed. Without them the PDF uses the standard Times faces, which are not embedded. */
  fonts?: PdfFonts;
}

const PAGE = { width: 612, height: 792, margin: 72 };

/** USLM 2 XML → the bytes of a PDF. */
export async function toPdf(xml: string, options: PdfOptions = {}): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  let fonts: Record<Face, PDFFont>;
  if (options.fonts) {
    const fontkit = (await import("@pdf-lib/fontkit")).default;
    pdf.registerFontkit(fontkit);
    const f = options.fonts;
    const [regular, bold, italic, boldItalic] = await Promise.all([f.regular, f.bold, f.italic, f.boldItalic].map((b) => pdf.embedFont(b, { subset: true })));
    fonts = { regular, bold, italic, boldItalic };
  } else {
    const [regular, bold, italic, boldItalic] = await Promise.all(
      [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic].map((s) => pdf.embedFont(s)),
    );
    fonts = { regular, bold, italic, boldItalic };
  }
  if (options.title) pdf.setTitle(options.title);
  pdf.setCreator("USLM Editor");
  pdf.setProducer("USLM Editor with pdf-lib");

  // A character the faces cannot set prints as "?" rather than stopping the PDF.
  const charset = new Set(fonts.regular.getCharacterSet());
  const settable = (t: string) => Array.from(t, (c) => (charset.has(c.codePointAt(0)!) ? c : "?")).join("");
  const blocks = pdfBlocks(xml);
  const width = PAGE.width - 2 * PAGE.margin;
  const ink = rgb(0.1, 0.1, 0.1);
  const grey = rgb(0.35, 0.35, 0.35);

  /** A word or space with its font and size, ready to set. */
  interface Piece { text: string; font: PDFFont; size: number; rise: number; width: number; space: boolean }
  const pieces = (b: Block): Piece[] => {
    const out: Piece[] = [];
    for (const r of b.runs) {
      const size = r.sup ? b.size * 0.7 : b.size;
      const rise = r.sup ? b.size * 0.35 : 0;
      const font = fonts[r.face];
      // Small caps: lower case set as capitals at 80% of the size.
      const parts = r.smallCaps ? r.text.split(/([a-zß-ÿ]+)/) : [r.text];
      parts.forEach((part, k) => {
        if (!part) return;
        const small = r.smallCaps && k % 2 === 1;
        const t = small ? part.toUpperCase() : part;
        const s = small ? size * 0.8 : size;
        for (const w of t.split(/( +)/)) {
          if (!w) continue;
          const shown = w.startsWith(" ") ? " " : settable(w);
          out.push({ text: shown, font, size: s, rise, width: font.widthOfTextAtSize(shown, s), space: shown === " " });
        }
      });
    }
    return out;
  };

  let page = pdf.addPage([PAGE.width, PAGE.height]);
  const pageSections: string[] = [];
  let y = PAGE.height - PAGE.margin;
  let first = true;
  const newPage = () => {
    page = pdf.addPage([PAGE.width, PAGE.height]);
    y = PAGE.height - PAGE.margin;
    first = true;
  };

  for (const b of blocks) {
    const lineHeight = b.size * 1.3;
    const left = PAGE.margin + b.level * b.size * 1.5;
    const avail = width - b.level * b.size * 1.5;
    // Break into lines, a space never starting one.
    const lines: Piece[][] = [];
    let line: Piece[] = [];
    let used = b.firstLine ?? 0;
    for (const p of pieces(b)) {
      if (p.space && line.length === 0) continue;
      if (!p.space && used + p.width > avail && line.length) {
        while (line.length && line[line.length - 1].space) line.pop();
        lines.push(line);
        line = [];
        used = 0;
      }
      if (p.space && line.length === 0) continue;
      line.push(p);
      used += p.width;
    }
    while (line.length && line[line.length - 1].space) line.pop();
    if (line.length) lines.push(line);
    if (!lines.length) continue;

    if (!first) y -= b.before;
    // A section's heading starts a page rather than end one.
    if (b.level === 0 && b.size > BODY && y - 4 * lineHeight < PAGE.margin) newPage();
    lines.forEach((l, n) => {
      if (y - lineHeight < PAGE.margin) newPage();
      if (first) {
        pageSections[pdf.getPageCount() - 1] ??= b.section;
        first = false;
      }
      y -= lineHeight;
      const lineWidth = l.reduce((s, p) => s + p.width, 0);
      let x = b.align === "center" ? PAGE.margin + (width - lineWidth) / 2 : left + (n === 0 ? b.firstLine ?? 0 : 0);
      for (const p of l) {
        if (!p.space) page.drawText(p.text, { x, y: y + p.rise, size: p.size, font: p.font, color: ink });
        x += p.width;
      }
    });
  }

  const pages = pdf.getPages();
  const headSize = 9;
  pages.forEach((p, i) => {
    const section = pageSections[i] ?? pageSections[i - 1] ?? "";
    const left = options.head ?? "";
    if (left) p.drawText(settable(left), { x: PAGE.margin, y: PAGE.height - PAGE.margin / 2, size: headSize, font: fonts.regular, color: grey });
    if (section) {
      const shown = settable(section);
      const w = fonts.bold.widthOfTextAtSize(shown, headSize);
      p.drawText(shown, { x: PAGE.width - PAGE.margin - w, y: PAGE.height - PAGE.margin / 2, size: headSize, font: fonts.bold, color: grey });
    }
    const foot = `Page ${i + 1} of ${pages.length}`;
    p.drawText(foot, { x: (PAGE.width - fonts.regular.widthOfTextAtSize(foot, headSize)) / 2, y: PAGE.margin / 2, size: headSize, font: fonts.regular, color: grey });
  });
  return pdf.save();
}
