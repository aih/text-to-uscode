/**
 * Inline syntax inside a line of text.
 *
 *   *text*            <i>text</i>: a `*` followed by a non-space opens, the next
 *                     `*` preceded by a non-space closes
 *   [^1]              a footnote reference: <ref class="footnoteRef" idref="…">1</ref>
 *   [^1 Note text.]   a footnote: <footnote id="…"><num><sup>1</sup></num> Note text.</footnote>;
 *                     the white space after the label (OLRC writes U+202F) is part of the note's text
 *   {“quoted”}        <quotedContent>“quoted”</quotedContent>: a `{` before an opening
 *                     double quotation mark opens, the next `}` after a closing one closes
 *   \*  \[  \]  \{  \}  \|  \\
 *                     the character itself; the backslash is a token
 *   \n                in a table cell, a line break: <br/>, as OLRC writes it
 *
 * The `*`, `[^`, `]`, `{` and `}` of these forms and the backslash of an escape are markup
 * tokens. Everything else is text. A footnote reference takes the `id` of the
 * footnote with the same label that comes before it in the section, or else the
 * first one after it (`linkFootnotes`).
 */

import { type Span, type Token, type XElement, type XNode, el, txt } from "./tree.js";

export interface FootnoteTable {
  refs: { element: XElement; label: string; at: number }[];
  notes: { element: XElement; label: string; at: number }[];
}

export const newFootnoteTable = (): FootnoteTable => ({ refs: [], notes: [] });

const ESCAPABLE = "*[]{}|\\";
const LABEL_RE = /^\[\^([A-Za-z0-9]+)(\]|\s)/;

interface Options {
  footnotes: boolean;
  italic: boolean;
  quotes?: boolean;
  /** In a table cell: `\n` is a line break. */
  cell?: boolean;
}

/**
 * Parse `text`, which sits at `base` in the input, into text nodes and inline
 * elements. Markup tokens are appended to `tokens`.
 */
export function parseInline(
  text: string,
  base: number,
  tokens: Token[],
  table: FootnoteTable,
  options: Options = { footnotes: true, italic: true, quotes: true },
): XNode[] {
  const nodes: XNode[] = [];
  // Text between markup, as input ranges; an escape adds a range to the same text node.
  let buf = "";
  let pieces: [number, number][] = [];
  const flush = () => {
    if (buf.length) {
      const spans = pieces.map(([s, e]) => [base + s, base + e] as Span);
      nodes.push(txt(buf, [spans[0][0], spans[spans.length - 1][1]], spans));
    }
    buf = "";
    pieces = [];
  };
  const add = (i: number, s: string) => {
    const last = pieces[pieces.length - 1];
    if (last && last[1] === i) last[1] = i + s.length;
    else pieces.push([i, i + s.length]);
    buf += s;
  };
  const token = (kind: Token["kind"], s: number, e: number) => tokens.push({ kind, span: [base + s, base + e] as Span });

  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\" && options.cell && text[i + 1] === "n") {
      flush();
      token("table", i, i + 2);
      nodes.push(el("br", {}));
      i += 2;
      continue;
    }
    if (c === "\\" && i + 1 < text.length && ESCAPABLE.includes(text[i + 1])) {
      token("escape", i, i + 1);
      add(i + 1, text[i + 1]);
      i += 2;
      continue;
    }
    if (c === "[" && options.footnotes && text[i + 1] === "^") {
      const m = LABEL_RE.exec(text.slice(i));
      if (m) {
        const label = m[1];
        const labelAt = i + 2;
        if (m[2] === "]") {
          flush();
          token("footnote", i, i + 2);
          const ref = el("ref", { class: "footnoteRef" }, [txt(label, [base + labelAt, base + labelAt + label.length])]);
          nodes.push(ref);
          table.refs.push({ element: ref, label, at: base + i });
          token("footnote", labelAt + label.length, labelAt + label.length + 1);
          i = labelAt + label.length + 1;
          continue;
        }
        const close = closingBracket(text, labelAt + label.length);
        if (close >= 0) {
          flush();
          token("footnote", i, i + 2);
          const bodyStart = labelAt + label.length;
          const body = parseInline(text.slice(bodyStart, close), base + bodyStart, tokens, table, { ...options, footnotes: false });
          const note = el("footnote", {}, [
            el("num", {}, [el("sup", {}, [txt(label, [base + labelAt, base + labelAt + label.length])])]),
            ...body,
          ]);
          nodes.push(note);
          table.notes.push({ element: note, label, at: base + i });
          token("footnote", close, close + 1);
          i = close + 1;
          continue;
        }
      }
    }
    if (c === "{" && options.quotes !== false && text[i + 1] === "\u201c") {
      const close = closingQuote(text, i + 2);
      if (close >= 0) {
        flush();
        token("quote", i, i + 1);
        const inner = parseInline(text.slice(i + 1, close), base + i + 1, tokens, table, { ...options, quotes: false });
        nodes.push(el("quotedContent", {}, inner));
        token("quote", close, close + 1);
        i = close + 1;
        continue;
      }
    }
    if (c === "*" && options.italic && i + 1 < text.length && !/\s/.test(text[i + 1])) {
      const close = closingStar(text, i + 1);
      if (close > i + 1) {
        flush();
        token("italic", i, i + 1);
        const inner = parseInline(text.slice(i + 1, close), base + i + 1, tokens, table, { ...options, italic: false });
        nodes.push(el("i", {}, inner));
        token("italic", close, close + 1);
        i = close + 1;
        continue;
      }
    }
    add(i, c);
    i++;
  }
  flush();
  return nodes;
}

/** Index of the `]` that closes a footnote whose body starts at `from`, counting nested brackets; -1 if none. */
function closingBracket(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length && ESCAPABLE.includes(text[i + 1])) i++;
    else if (c === "[") depth++;
    else if (c === "]") {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

/** Index of the `}` that closes quoted content: the first unescaped one right after a `”`; -1 if none. */
function closingQuote(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length && ESCAPABLE.includes(text[i + 1])) i++;
    else if (c === "}" && text[i - 1] === "\u201d") return i;
  }
  return -1;
}

/** Index of the `*` that closes italics opened before `from`: preceded by a non-space, not escaped. */
function closingStar(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length && ESCAPABLE.includes(text[i + 1])) i++;
    else if (c === "*" && i > from && !/\s/.test(text[i - 1])) return i;
  }
  return -1;
}

/** Length of the footnote references and footnotes at the start of `text`. */
export function leadingFootnotes(text: string): number {
  let i = 0;
  for (;;) {
    const m = LABEL_RE.exec(text.slice(i));
    if (!m) return i;
    if (m[2] === "]") i += m[0].length;
    else {
      const close = closingBracket(text, i + 2 + m[1].length);
      if (close < 0) return i;
      i = close + 1;
    }
  }
}

/** Give each footnote an `id` and each reference the `idref` of its footnote. */
export function linkFootnotes(table: FootnoteTable, prefix: string) {
  table.notes.forEach((n, k) => (n.element.attrs.id = `${prefix}${k + 1}`));
  for (const r of table.refs) {
    const before = table.notes.filter((n) => n.label === r.label && n.at < r.at).pop();
    const after = table.notes.find((n) => n.label === r.label && n.at > r.at);
    const target = before ?? after;
    if (target) r.element.attrs.idref = target.element.attrs.id;
  }
}

/** Text written so that `parseInline` reads it back as the same characters. In a footnote every bracket is escaped. */
export function escapeInline(s: string, inFootnote = false, inCell = false): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const next = s[i + 1];
    if (c === "\\" && (next === undefined || ESCAPABLE.includes(next) || (inCell && next === "n"))) out += "\\\\";
    else if (c === "|" && inCell) out += "\\|";
    else if (c === "*" && (i === 0 || i === s.length - 1 || !/\s/.test(s[i - 1]) || !/\s/.test(next))) out += "\\*";
    else if (c === "[" && (inFootnote || next === "^" || next === undefined)) out += "\\[";
    else if (c === "]" && inFootnote) out += "\\]";
    else if (c === "{" && (next === "\u201c" || next === undefined)) out += "\\{";
    else if (c === "}" && (i === 0 || s[i - 1] === "\u201d")) out += "\\}";
    else out += c;
  }
  return out;
}
