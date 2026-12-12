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
  /** A table's rows, each a list of cells; `runs` is then empty. */
  table?: { head: boolean; cells: Run[][] }[];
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
    if (n === "br") {
      out.push({ ...style, text: "\n" });
      continue;
    }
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
    const labelled = i;
    const first = kids[i];
    if (first && (name(first) === "chapeau" || name(first) === "content") && name(e) !== "section") {
      runs(first, plain, lead);
      i++;
    }
    const rest = kids.slice(i);
    if (name(e) !== "section" && lead.length && rest.length && LEVELS.has(name(rest[0])) && i === labelled) {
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
        if (name(k) === "table") {
          table(k);
          continue;
        }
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

  const table = (t: Element) => {
    const rows: { head: boolean; cells: Run[][] }[] = [];
    for (const part of elements(t)) {
      const n = name(part);
      if (n === "caption") {
        const ps = elements(part).filter((p) => name(p) === "p");
        for (const p of ps.length ? ps : [part]) blocks.push({ runs: runs(p, { face: "regular", smallCaps: true }), level: 0, size: NOTE, align: "center", before: 8, section });
      } else if (n === "thead" || n === "tbody" || n === "tfoot") {
        for (const tr of elements(part).filter((r) => name(r) === "tr")) {
          const cells = elements(tr).filter((c) => name(c) === "td" || name(c) === "th");
          rows.push({ head: n === "thead" || cells.every((c) => name(c) === "th"), cells: cells.map((c) => runs(c, plain)) });
        }
      }
    }
    if (rows.length) blocks.push({ runs: [], table: rows, level: 0, size: NOTE - 1, before: 4, section });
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
  interface Piece { text: string; font: PDFFont; size: number; rise: number; width: number; space: boolean; brk?: boolean }
  const pieces = (b: Block, list: Run[] = b.runs): Piece[] => {
    const out: Piece[] = [];
    for (const r of list) {
      if (r.text === "\n") {
        out.push({ text: "", font: fonts.regular, size: b.size, rise: 0, width: 0, space: false, brk: true });
        continue;
      }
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

  /** Pieces in lines no wider than `avail`; a space never starts or ends one. */
  const breakLines = (ps: Piece[], avail: number, firstLine = 0): Piece[][] => {
    const lines: Piece[][] = [];
    let line: Piece[] = [];
    let used = firstLine;
    const end = () => {
      while (line.length && line[line.length - 1].space) line.pop();
      lines.push(line);
      line = [];
      used = 0;
    };
    for (const p of ps) {
      if (p.brk) {
        end();
        continue;
      }
      if (p.space && line.length === 0) continue;
      if (!p.space && used + p.width > avail && line.length) end();
      if (p.space && line.length === 0) continue;
      line.push(p);
      used += p.width;
    }
    while (line.length && line[line.length - 1].space) line.pop();
    if (line.length) lines.push(line);
    return lines;
  };
  const markPage = (section: string) => {
    if (first) {
      pageSections[pdf.getPageCount() - 1] ??= section;
      first = false;
    }
  };

  /** A table: columns sized to their content within the text width, ruled, a row never split across pages. */
  const drawTable = (b: Block) => {
    const rows = b.table!;
    const lineHeight = b.size * 1.25;
    const pad = 3;
    const ncols = Math.max(...rows.map((r) => r.cells.length));
    const cellPieces = rows.map((r) => r.cells.map((c) => pieces(b, r.head ? c.map((x) => ({ ...x, face: x.face === "regular" ? "italic" : x.face })) : c)));
    // Natural width: the widest line a cell has without wrapping; least: its widest word.
    const natural = Array<number>(ncols).fill(0);
    const least = Array<number>(ncols).fill(0);
    cellPieces.forEach((r) => r.forEach((ps, k) => {
      for (const l of breakLines(ps, Infinity)) natural[k] = Math.max(natural[k], l.reduce((s, p) => s + p.width, 0));
      for (const p of ps) if (!p.space) least[k] = Math.max(least[k], p.width);
    }));
    const inner = width - 2 * pad * ncols;
    const total = natural.reduce((a, c) => a + c, 0);
    let widths = natural.slice();
    if (total > inner) {
      const floor = least.map((l) => Math.min(l, inner / ncols));
      const spare = inner - floor.reduce((a, c) => a + c, 0);
      const want = natural.map((n, k) => n - floor[k]);
      const sum = want.reduce((a, c) => a + c, 0) || 1;
      widths = floor.map((f, k) => f + Math.max(0, spare) * (want[k] / sum));
    }
    const cols = widths.map((w) => w + 2 * pad);
    const tableWidth = cols.reduce((a, c) => a + c, 0);
    const x0 = PAGE.margin + (width - tableWidth) / 2;
    const rule = rgb(0.45, 0.45, 0.45);
    if (!first) y -= b.before;
    rows.forEach((r, i) => {
      const cellLines = cellPieces[i].map((ps, k) => breakLines(ps, widths[k]));
      const h = Math.max(1, ...cellLines.map((l) => l.length)) * lineHeight + 2 * pad;
      if (y - h < PAGE.margin) newPage();
      markPage(b.section);
      const top = y;
      let x = x0;
      cellLines.forEach((ls, k) => {
        ls.forEach((l, n) => {
          const lw = l.reduce((s, p) => s + p.width, 0);
          let px = r.head ? x + (cols[k] - lw) / 2 : x + pad;
          for (const p of l) {
            if (!p.space) page.drawText(p.text, { x: px, y: top - pad - (n + 1) * lineHeight + b.size * 0.3, size: p.size, font: p.font, color: ink });
            px += p.width;
          }
        });
        x += cols[k];
      });
      // Rules: the row's top and bottom, and a line between columns.
      page.drawLine({ start: { x: x0, y: top }, end: { x: x0 + tableWidth, y: top }, thickness: 0.5, color: rule });
      page.drawLine({ start: { x: x0, y: top - h }, end: { x: x0 + tableWidth, y: top - h }, thickness: 0.5, color: rule });
      let cx = x0;
      for (let k = 0; k <= cols.length; k++) {
        page.drawLine({ start: { x: cx, y: top }, end: { x: cx, y: top - h }, thickness: 0.5, color: rule });
        cx += cols[k] ?? 0;
      }
      y = top - h;
    });
  };

  for (const b of blocks) {
    if (b.table) {
      drawTable(b);
      continue;
    }
    const lineHeight = b.size * 1.3;
    const left = PAGE.margin + b.level * b.size * 1.5;
    const avail = width - b.level * b.size * 1.5;
    const lines = breakLines(pieces(b), avail, b.firstLine ?? 0);
    if (!lines.length) continue;

    if (!first) y -= b.before;
    // A section's heading starts a page rather than end one.
    if (b.level === 0 && b.size > BODY && y - 4 * lineHeight < PAGE.margin) newPage();
    lines.forEach((l, n) => {
      if (y - lineHeight < PAGE.margin) newPage();
      markPage(b.section);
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
