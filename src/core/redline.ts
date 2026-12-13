/**
 * A redline of two typed texts: the lines as Word and the page show them
 * (`visibleLines`), with the words struck out and inserted marked.
 *
 * Lines are matched by their text (longest common subsequence). Between two
 * matched lines, a removed line and an added line are compared word by word when
 * they share at least two fifths of their words; the rest are whole lines removed
 * or added. `redlineHtml` writes `<del>` and `<ins>`; `redlineDocx` writes a Word
 * file whose changes are tracked (`w:del`, `w:ins`), with whole paragraphs'
 * marks tracked too, so accepting every change gives the text after and rejecting
 * every change gives the text before.
 */

import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { DOMParser, type Element as XmlElement, XMLSerializer } from "@xmldom/xmldom";
import { type DocxOptions, type Style, type VisibleLine, documentOptions, visibleLines } from "./docx.js";
import type { CompileOptions } from "./index.js";
import { W_NS } from "./ooxml.js";

export interface RedRun {
  text: string;
  style: Style;
  change?: "ins" | "del";
}

export interface RedParagraph {
  /** The paragraph style (`USLMLevel1`, …). */
  style: string;
  runs: RedRun[];
  /** The whole paragraph was added or removed. */
  change?: "ins" | "del";
}

export interface RedlineStats {
  /** Paragraphs unchanged, changed within, added and removed. */
  same: number;
  changed: number;
  added: number;
  removed: number;
}

/** The longest common subsequence of two sequences, as index pairs. */
function lcs<T>(a: readonly T[], b: readonly T[], eq: (x: T, y: T) => boolean = (x, y) => x === y): [number, number][] {
  // Common head and tail first: most redlines change a few lines of many.
  let head = 0;
  while (head < a.length && head < b.length && eq(a[head], b[head])) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && eq(a[a.length - 1 - tail], b[b.length - 1 - tail])) tail++;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  const pairs: [number, number][] = [];
  for (let i = 0; i < head; i++) pairs.push([i, i]);
  if (n > 0 && m > 0) {
    const w = m + 1;
    const table = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        table[i * w + j] = eq(a[head + i], b[head + j]) ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (eq(a[head + i], b[head + j])) {
        pairs.push([head + i, head + j]);
        i++;
        j++;
      } else if (table[(i + 1) * w + j] >= table[i * w + j + 1]) i++;
      else j++;
    }
  }
  for (let k = tail; k > 0; k--) pairs.push([a.length - k, b.length - k]);
  return pairs;
}

/** A word or a mark, with the spaces after it, so that a change of several words reads as one. */
const TOKEN_RE = /[\p{L}\p{N}’'_-]+\s*|[^\s\p{L}\p{N}]\s*|\s+/gu;
const tokens = (s: string) => [...s.matchAll(TOKEN_RE)].map((m) => ({ text: m[0], at: m.index ?? 0 }));

/** The style of each character of a line. */
function styles(line: VisibleLine): Style[] {
  const out: Style[] = [];
  for (const r of line.runs) for (let i = 0; i < r.text.length; i++) out.push(r.style);
  return out;
}

function push(runs: RedRun[], text: string, style: Style, change?: "ins" | "del") {
  if (!text) return;
  const last = runs[runs.length - 1];
  if (last && last.change === change && sameStyle(last.style, style)) last.text += text;
  else runs.push({ text, style, change });
}

const sameStyle = (a: Style, b: Style) => !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.smallCaps === !!b.smallCaps && !!a.sup === !!b.sup;

function wholeLine(line: VisibleLine, change?: "ins" | "del"): RedParagraph {
  const runs: RedRun[] = [];
  for (const r of line.runs) push(runs, r.text, r.style, change);
  return { style: line.style, runs, change };
}

/** Two lines compared word by word. */
function withinLine(a: VisibleLine, b: VisibleLine): RedParagraph {
  const ta = tokens(a.text);
  const tb = tokens(b.text);
  const sa = styles(a);
  const sb = styles(b);
  const pairs = lcs(ta, tb, (x, y) => x.text === y.text);
  const runs: RedRun[] = [];
  const emit = (line: string, st: Style[], from: number, to: number, change?: "ins" | "del") => {
    for (let k = from; k < to; ) {
      let e = k + 1;
      while (e < to && sameStyle(st[e], st[k])) e++;
      push(runs, line.slice(k, e), st[k] ?? {}, change);
      k = e;
    }
  };
  let i = 0;
  let j = 0;
  const flush = (ui: number, uj: number) => {
    if (ui > i) emit(a.text, sa, ta[i].at, ta[ui - 1].at + ta[ui - 1].text.length, "del");
    if (uj > j) emit(b.text, sb, tb[j].at, tb[uj - 1].at + tb[uj - 1].text.length, "ins");
  };
  for (const [pi, pj] of pairs) {
    flush(pi, pj);
    emit(b.text, sb, tb[pj].at, tb[pj].at + tb[pj].text.length);
    i = pi + 1;
    j = pj + 1;
  }
  flush(ta.length, tb.length);
  return { style: b.style, runs };
}

const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
function alike(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return a.trim() === b.trim();
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return common / Math.max(x.size, y.size) >= 0.4;
}

/** The redline of `before` against `after`, as paragraphs. */
export function redline(before: string, after: string, options: CompileOptions = {}): { paragraphs: RedParagraph[]; stats: RedlineStats } {
  const a = visibleLines(before, options).lines;
  const b = visibleLines(after, options).lines;
  const pairs = lcs(
    a.map((l) => l.text),
    b.map((l) => l.text),
  );
  const out: RedParagraph[] = [];
  const stats: RedlineStats = { same: 0, changed: 0, added: 0, removed: 0 };
  let i = 0;
  let j = 0;
  const gap = (ui: number, uj: number) => {
    const gone = a.slice(i, ui);
    const come = b.slice(j, uj);
    // Pair a removed line with the next added line like it; what is left is removed or added whole.
    let k = 0;
    for (const g of gone) {
      const at = come.findIndex((c, x) => x >= k && alike(g.text, c.text));
      if (at < 0) {
        out.push(wholeLine(g, "del"));
        stats.removed++;
        continue;
      }
      for (; k < at; k++) {
        out.push(wholeLine(come[k], "ins"));
        stats.added++;
      }
      out.push(withinLine(g, come[at]));
      stats.changed++;
      k = at + 1;
    }
    for (; k < come.length; k++) {
      out.push(wholeLine(come[k], "ins"));
      stats.added++;
    }
  };
  for (const [pi, pj] of pairs) {
    gap(pi, pj);
    out.push(wholeLine(b[pj]));
    stats.same++;
    i = pi + 1;
    j = pj + 1;
  }
  gap(a.length, b.length);
  return { paragraphs: out, stats };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The redline as HTML: a `<p>` per paragraph, with `<del>` and `<ins>`. */
export function redlineHtml(paragraphs: readonly RedParagraph[]): string {
  return paragraphs
    .map((p) => {
      const inner = p.runs
        .map((r) => {
          let t = esc(r.text);
          if (r.style.bold) t = `<b>${t}</b>`;
          if (r.style.italic) t = `<i>${t}</i>`;
          if (r.style.smallCaps) t = `<span class="rl-sc">${t}</span>`;
          if (r.style.sup) t = `<sup>${t}</sup>`;
          return r.change ? `<${r.change}>${t}</${r.change}>` : t;
        })
        .join("");
      return `<p class="rl rl-${esc(p.style)}${p.change ? ` rl-${p.change}` : ""}">${inner || "<br>"}</p>`;
    })
    .join("\n");
}

export interface RedlineDocxOptions extends DocxOptions {
  /** The author Word shows for each change. */
  author?: string;
  /** The date of each change, as an ISO 8601 string. */
  date?: string;
}

/** The redline as a Word file with tracked changes. */
export async function redlineDocx(paragraphs: readonly RedParagraph[], options: RedlineDocxOptions = {}): Promise<Uint8Array> {
  const docx = await import("docx");
  const { Document, Packer, Paragraph, TextRun, InsertedTextRun, DeletedTextRun } = docx;
  const author = options.author ?? "USLM Editor";
  const date = options.date ?? new Date().toISOString().replace(/\.\d+Z$/, "Z");
  let id = 1;
  const children = paragraphs.map(
    (p) =>
      new Paragraph({
        style: p.style,
        children: p.runs.map((r) => {
          const f = { text: r.text, italics: r.style.italic, bold: r.style.bold, smallCaps: r.style.smallCaps, superScript: r.style.sup };
          if (r.change === "ins") return new InsertedTextRun({ ...f, id: id++, author, date });
          if (r.change === "del") return new DeletedTextRun({ ...f, id: id++, author, date });
          return new TextRun(f);
        }),
      }),
  );
  const packed = new Uint8Array(await Packer.toArrayBuffer(new Document(documentOptions(docx, children, options))));

  // A whole paragraph added or removed: its paragraph mark is tracked as well.
  const files = unzipSync(packed);
  const doc = new DOMParser().parseFromString(strFromU8(files["word/document.xml"]), "text/xml");
  const body = doc.getElementsByTagNameNS(W_NS, "body")[0];
  const elementsOf = (e: XmlElement) => Array.from(e.childNodes).filter((n): n is XmlElement => n.nodeType === 1);
  const ps = elementsOf(body).filter((n) => n.localName === "p");
  ps.forEach((p, k) => {
    const change = paragraphs[k]?.change;
    if (!change) return;
    let pPr = elementsOf(p).find((n) => n.localName === "pPr");
    if (!pPr) {
      pPr = doc.createElementNS(W_NS, "w:pPr");
      p.insertBefore(pPr, p.firstChild);
    }
    let rPr = elementsOf(pPr).find((n) => n.localName === "rPr");
    if (!rPr) {
      rPr = doc.createElementNS(W_NS, "w:rPr");
      pPr.appendChild(rPr);
    }
    const mark = doc.createElementNS(W_NS, `w:${change}`);
    mark.setAttributeNS(W_NS, "w:id", String(id++));
    mark.setAttributeNS(W_NS, "w:author", author);
    mark.setAttributeNS(W_NS, "w:date", date);
    rPr.appendChild(mark);
  });
  files["word/document.xml"] = strToU8(new XMLSerializer().serializeToString(doc));
  return zipSync(files, { level: 6 });
}
