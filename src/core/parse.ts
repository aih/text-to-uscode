/**
 * Typed text → USLM tree, with the source range of every text node.
 *
 * The input is read line by line. Each line is one of:
 *
 *   § 2. Heading                     a section: num `§ 2. `, heading `Heading`
 *   (a) Heading.—Text                a provision: num `(a) `, heading `Heading`,
 *                                    inline `.—`, then `Text` as the first body line
 *   (1) Text                         a provision with no heading
 *   {clause}(i) Text                 a provision whose level is given, not inferred
 *   ^ Text                           a continuation of the provision one level above
 *                                    the innermost open one (`^^` two levels, …)
 *   (Pub. L. 1–2, 1 Stat. 3.)        the section's source credit
 *   ## Editorial Notes               a cross heading among the section's notes
 *   ### Amendments                   a note; `### {topic} Heading` names its topic
 *                                    (see `notes.ts`). Every later line up to the
 *                                    next note or section is a paragraph of the note
 *   |= Caption                       in a note, a table's caption; it starts a table.
 *                                    Further |= lines before the first row make the
 *                                    caption one `p role="title"` per line
 *   |^ Cell | Cell                   in a note, a table row of header cells
 *   | Cell | Cell                    in a note, a table row; cells are split at " | ",
 *                                    a line ending " |" ends with an empty cell,
 *                                    `\|` is a bar inside a cell and `\n` a line break
 *   anything else                    a further body line of the innermost provision
 *
 * Body lines before a provision's first child are its chapeau, otherwise its
 * content. One body line is the element's text; several are one `p` each.
 *
 * Every input code unit ends up either in exactly one text node or in a token
 * (see `TokenKind`). `check.ts` verifies that independently on the serialized XML.
 */

import { type Level, isLevel } from "./designators.js";
import { type Rule, type StackEntry, formsOf, placeForced, resolve } from "./resolver.js";
import { type FootnoteTable, leadingFootnotes, linkFootnotes, newFootnoteTable, parseInline } from "./inline.js";
import { NOTE_LINE_RE, topicFor } from "./notes.js";

/** A table line in a note: `|= `, `|^ ` or `| `. */
export const TABLE_LINE_RE = /^\|([=^]?) /;
import { type Diagnostic, type Span, type Token, type XElement, type XNode, el, txt, XHTML_NS } from "./tree.js";

/** One typed line of body text, as text nodes and inline elements. */
type Line = XNode[];

export interface ProvisionInfo {
  element: XElement;
  level: Level;
  designator: string;
  rule: Rule;
  alternatives: { level: Level; rule: Rule }[];
  /** Range of the provision's line in the input, newline excluded. */
  line: Span;
  /** In a quoted block of a bill: text quoted for insertion, not a provision of the bill. */
  quoted?: boolean;
}

export interface ParseOptions {
  /** Title number for `@identifier`: `1` gives `/us/usc/t1/s2`. Omit for no identifiers. */
  title?: string;
  /** Sections before this input in the whole document, for footnote ids (incremental parsing). */
  sectionBase?: number;
  /**
   * `bill`: the sections of a bill or resolution (`bill.ts` reads the lines around them).
   * Section lines are `SECTION 1.`, `SEC. 2.` and `Sec. 101.`; a line ending in
   * `following:` or holding an unclosed `“`, followed by lines that open with `“`,
   * starts a quoted block (`quotedContent`).
   */
  mode?: "code" | "bill";
  /** In bill mode, the `@identifier` sections are numbered under: `/us/bill/119/hr/1/tI`. */
  identifierBase?: string;
  /** Internal: the input is the inside of a quoted block, `“` to the closing `”`. */
  quoted?: { level?: Level };
}

export interface ParseResult {
  input: string;
  sections: XElement[];
  tokens: Token[];
  diagnostics: Diagnostic[];
  provisions: ProvisionInfo[];
}

/** Longest heading recognised before `.—`, in code units. */
export const HEADING_MAX = 300;

export const SECTION_RE = /^(\[?§(?!§)\s*([^\s]+?)\.)( |$)/;
/** `§§ 10, 10a.`, `§§ 19 to 19c.`: a range of sections, usually repealed or omitted together. */
export const SECTIONS_RE = /^(\[?§§\s*(\d[^\s,]*?)((?:,? (?:and |to |through )?\d[^\s,]*?)*)\.)( |$)/;
/** `(a) `; `(*l*) ` for an italic designator, as OLRC sets (l) and (o) apart from (1) and (0). */
const DESIGNATOR_RE = /^\((\*?)([A-Za-z0-9]+)\1\)([ \u00a0\u2009\u202f]?)/;
const OVERRIDE_RE = /^\{([a-z]+)\}/;
const CONTINUATION_RE = /^(\^+) /;
const CREDIT_RE = /^\(.*\)$/;
/** A section heading that begins with one of these words gives the section's `@status`. */
export const STATUS_RE = /^(Repealed|Omitted|Transferred|Renumbered)\b/;
const CREDIT_HINT_RE = /Stat\.|Pub\. L\.|R\.S\.|ch\. \d/;
/** A bill's section line: `SECTION 1. `, `SEC. 2. `, `Sec. 101. `, `SEC. __. ` for a number not yet given. */
export const BILL_SECTION_RE = /^((?:SECTION|SEC\.|Sec\.) (\d+[A-Za-z]*(?:–\d+[A-Za-z]*)?|_+)\.)( |$)/;
/** The last line of a quoted block: the closing `”` and what follows it on the line. */
const QUOTE_END_RE = /”([^“”‘’]{0,12})$/;
/** A line that introduces a quoted block on the lines after it. */
const QUOTE_LEAD_RE = /(?:following|follows):$/;
/** An instruction naming the level of what it inserts: `after subparagraph (D)`. */
const QUOTE_LEVEL_RE = /\b(?:after|before) (subsection|paragraph|subparagraph|clause|subclause|item|subitem|subsubitem) \(/;

/** Code units XML 1.0 cannot carry, and unpaired surrogates. */
const INVALID_XML_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

interface Frame {
  entry: StackEntry;
  element: XElement;
  body: Line[];
  hasChildren: boolean;
  continuation: XElement | null;
  continuationLines: Line[];
}

export function parse(input: string, options: ParseOptions = {}): ParseResult {
  const tokens: Token[] = [];
  const diagnostics: Diagnostic[] = [];
  const provisions: ProvisionInfo[] = [];
  const sections: XElement[] = [];

  for (const m of input.matchAll(INVALID_XML_RE)) {
    const i = m.index ?? 0;
    diagnostics.push({
      severity: "error",
      code: "invalid-xml-char",
      message: `U+${input.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0")} cannot appear in XML 1.0`,
      span: [i, i + m[0].length],
    });
  }

  let stack: Frame[] = [];
  let credit: { element: XElement; lines: Line[] } | null = null;
  let footnotes: FootnoteTable = newFootnoteTable();
  /** The section's `notes` element once a note line has opened it, and the open note. */
  let notes: XElement | null = null;
  let note: XElement | null = null;
  /** The table the last lines of a note built, while table lines follow one another. */
  let table: { element: XElement; cols: XElement; head: XElement | null; body: XElement | null } | null = null;
  const inline = (text: string, at: number): Line => parseInline(text, at, tokens, footnotes);
  const billMode = options.mode === "bill" || !!options.quoted;
  /** In a quoted block, the `quotedContent` that holds everything parsed. */
  const quotedRoot = options.quoted ? el("quotedContent", {}) : null;

  const block = (name: string, lines: Line[]): XElement =>
    lines.length === 1 ? el(name, {}, lines[0]) : el(name, {}, lines.map((l) => el("p", {}, l)));

  const closeContinuation = (f: Frame) => {
    if (f.continuation) {
      f.continuation.children.push(...block("continuation", f.continuationLines).children);
      f.continuation = null;
      f.continuationLines = [];
    }
  };

  const close = (f: Frame) => {
    closeContinuation(f);
    if (f.element === quotedRoot && f.body.length > 0) {
      // Text of the block outside any provision: the quotedContent's own mixed content.
      f.element.children.push(...(f.body.length === 1 ? f.body[0] : f.body.map((l) => el("p", {}, l))));
      f.body = [];
    } else if (f.body.length > 0) {
      // Body lines after children can only arrive through an unusual sequence; they
      // become a continuation so that no text is dropped.
      f.element.children.push(block(f.hasChildren ? "continuation" : "content", f.body));
      f.body = [];
    }
  };

  const popTo = (index: number) => {
    while (stack.length - 1 > index) close(stack.pop()!);
  };

  const finishCredit = () => {
    if (credit) {
      credit.element.children.push(...block("sourceCredit", credit.lines).children);
      credit = null;
    }
  };

  const closeSection = () => {
    popTo(0);
    if (stack.length) close(stack[0]);
    finishCredit();
    notes = null;
    note = null;
    table = null;
    if (stack.length) {
      // Footnote ids are xs:ID: unique in a document, so they name the section.
      const num = stack[0].element.children[0];
      const v = num && num.kind === "element" ? (num.attrs.value ?? `${num.attrs.startValue}-${num.attrs.endValue}`) : "";
      linkFootnotes(footnotes, `fn-s${v.replace(/[^A-Za-z0-9]/g, "_")}-${sections.length + (options.sectionBase ?? 0)}-`);
    }
    footnotes = newFootnoteTable();
    stack = [];
  };

  const openSection = (element: XElement, designator: string) => {
    if (quotedRoot) quotedRoot.children.push(element);
    else sections.push(element);
    stack = [
      { entry: { level: "section", designator }, element, body: [], hasChildren: false, continuation: null, continuationLines: [] },
    ];
  };

  const ensureSection = (at: Span) => {
    if (stack.length === 0 && !credit && quotedRoot) {
      stack = [{ entry: { level: "section", designator: "" }, element: quotedRoot, body: [], hasChildren: false, continuation: null, continuationLines: [] }];
    } else if (stack.length === 0 && !credit && options.mode === "bill") {
      // A bill's text before its first section line (a resolution's "That …"): a section with no number.
      openSection(el("section", {}), "");
    } else if (stack.length === 0 && !credit) {
      diagnostics.push({
        severity: "warning",
        code: "no-section",
        message: "Text before the first § line is placed in a section with no number",
        span: at,
      });
      openSection(el("section", {}), "");
    }
  };

  const identifierFor = (parent: XElement, value: string): Record<string, string> => {
    const p = parent.attrs.identifier;
    return p ? { identifier: `${p}/${value}` } : {};
  };

  // Split into lines, recording each line break as a token.
  const lines: Span[] = [];
  {
    const re = /\r\n|\n|\r/g;
    let start = 0;
    for (const m of input.matchAll(re)) {
      const i = m.index ?? 0;
      lines.push([start, i]);
      tokens.push({ kind: "newline", span: [i, i + m[0].length] });
      start = i + m[0].length;
    }
    lines.push([start, input.length]);
  }

  /** A quoted block that starts at `start` and takes the lines from the next one on. */
  let pending: { start: number; level?: Level } | null = null;

  lines: for (let li = 0; li < lines.length; li++) {
    if (pending) {
      li = takeQuotedBlock(pending, li);
      pending = null;
      continue;
    }
    const lineStart = lines[li][0];
    let lineEnd = lines[li][1];
    let pos = lineStart;
    const indent = /^[ \t]+/.exec(input.slice(lineStart, lineEnd));
    if (indent) {
      tokens.push({ kind: "indent", span: [pos, pos + indent[0].length] });
      pos += indent[0].length;
    }
    if (pos === lineEnd) continue;
    let text = input.slice(pos, lineEnd);
    // A quoted block on the following lines: after `the following:`, or from a `“` this line leaves open.
    if (options.mode === "bill" && !options.quoted && li + 1 < lines.length && /^[ \t]*“/.test(input.slice(lines[li + 1][0], lines[li + 1][1]))) {
      const open = unclosedQuote(text);
      const level = QUOTE_LEVEL_RE.exec(text)?.[1] as Level | undefined;
      if (open >= 0) {
        pending = { start: pos + open, level };
        lineEnd = pos + open;
        text = text.slice(0, open);
      } else if (QUOTE_LEAD_RE.test(text)) {
        pending = { start: lines[li + 1][0], level };
      }
      if (pending && pos === lineEnd) continue;
    }
    const span: Span = [lineStart, lineEnd];

    // Section line.
    const q = options.quoted && text.startsWith("“") ? "“" : "";
    const tq = text.slice(q.length);
    const codeForms = options.mode !== "bill" || !!options.quoted;
    const sm = codeForms ? SECTION_RE.exec(tq) : null;
    const rm = sm || !codeForms ? null : SECTIONS_RE.exec(tq);
    const bm = sm || rm || !billMode ? null : BILL_SECTION_RE.exec(tq);
    if (sm || rm || bm) {
      closeSection();
      let value: string;
      let numText: string;
      let numAttrs: Record<string, string>;
      if (bm) {
        value = bm[2];
        numText = q + bm[1] + (bm[3] === " " ? " " : "");
        numAttrs = /^_+$/.test(value) ? {} : { value };
      } else if (sm) {
        value = sm[2];
        numText = q + sm[1] + (sm[3] === " " ? " " : "");
        numAttrs = { value };
      } else {
        const words = rm![3].split(/[\s,]+/).filter((w) => w && !["and", "to", "through"].includes(w));
        const end = words.length ? words[words.length - 1] : rm![2];
        value = `${rm![2]}...${end}`;
        numText = q + rm![1] + (rm![4] === " " ? " " : "");
        numAttrs = { startValue: rm![2], endValue: end };
      }
      const attrs: Record<string, string> = options.quoted
        ? {}
        : bm
          ? options.identifierBase && numAttrs.value
            ? { identifier: `${options.identifierBase}/s${value}` }
            : {}
          : options.title
            ? { identifier: `/us/usc/t${options.title}/s${value}` }
            : {};
      const section = el("section", attrs, [el("num", numAttrs, [txt(numText, [pos, pos + numText.length])])]);
      const rest = text.slice(numText.length);
      if (bm && /[a-z]/.test(rest)) {
        // `Sec. 101. In addition to …`: the section's text follows its number.
        openSection(section, value);
        stack[0].body.push(inline(rest, pos + numText.length));
        continue;
      }
      if (rest.length > 0) {
        const hs = pos + numText.length;
        section.children.push(el("heading", {}, inline(rest, hs)));
        const st = bm ? null : STATUS_RE.exec(rest);
        if (st) section.attrs.status = st[1].toLowerCase();
      }
      openSection(section, value);
      continue;
    }

    // Note line.
    const nm = billMode ? null : NOTE_LINE_RE.exec(text);
    if (nm) {
      ensureSection(span);
      if (!notes) {
        if (!credit) {
          popTo(0);
          close(stack[0]);
          stack[0].hasChildren = true;
        }
        finishCredit();
        notes = el("notes", { type: "uscNote" });
        stack[0].element.children.push(notes);
      }
      const cross = nm[1] === "##";
      const markEnd = nm[1].length + nm[2].length;
      tokens.push({ kind: "note", span: [pos, pos + markEnd] });
      let headingAt = markEnd;
      if (nm[3] !== undefined) {
        tokens.push({ kind: "note", span: [pos + markEnd, pos + nm[0].length] });
        headingAt = nm[0].length;
      }
      const heading = text.slice(headingAt);
      const topic = nm[3] ?? topicFor(heading, cross);
      note = el("note", cross ? { topic, role: "crossHeading" } : { topic });
      table = null;
      if (heading.length) note.children.push(el("heading", {}, inline(heading, pos + headingAt)));
      notes.children.push(note);
      continue;
    }
    if (note) {
      const tm = TABLE_LINE_RE.exec(text);
      if (!tm) {
        table = null;
        note.children.push(el("p", {}, inline(text, pos)));
        continue;
      }
      const kind = tm[1];
      tokens.push({ kind: "table", span: [pos, pos + tm[0].length] });
      const at = pos + tm[0].length;
      const rest = text.slice(tm[0].length);
      // A second caption line before any row: the caption is one titled paragraph per line.
      const caption = table?.element.children.find((c): c is XElement => c.kind === "element" && c.name === "xhtml:caption");
      if (kind === "=" && table && caption && !table.head && !table.body) {
        if (!caption.children.every((c) => c.kind === "element" && c.name === "p")) {
          caption.children = [el("p", { role: "title" }, caption.children)];
          delete caption.attrs.role;
        }
        caption.children.push(el("p", { role: "title" }, inline(rest, at)));
        continue;
      }
      if (kind === "=" || !table) {
        const cols = el("xhtml:colgroup", {});
        table = { element: el("xhtml:table", { "xmlns:xhtml": XHTML_NS }), cols, head: null, body: null };
        note.children.push(table.element);
        if (kind === "=") {
          table.element.children.push(el("xhtml:caption", { role: "title" }, inline(rest, at)));
          table.element.children.push(cols);
          continue;
        }
        table.element.children.push(cols);
      }
      // Cells: split at an unescaped " | ".
      const cells: [number, number][] = [];
      let start = 0;
      for (let k = 0; k < rest.length; k++) {
        if (rest[k] === "\\") k++;
        else if (rest.startsWith(" | ", k) || (k === rest.length - 2 && rest.endsWith(" |"))) {
          cells.push([start, k]);
          tokens.push({ kind: "table", span: [at + k, at + Math.min(k + 3, rest.length)] });
          start = k + 3;
          k += 2;
        }
      }
      cells.push([start, rest.length]);
      const head = kind === "^";
      const row = el("xhtml:tr", {}, cells.map(([a, b]) => el(head ? "xhtml:th" : "xhtml:td", {}, parseInline(rest.slice(a, b), at + a, tokens, footnotes, { footnotes: true, italic: true, quotes: true, cell: true }))));
      const width = table.cols.children.length;
      if (width && cells.length !== width) {
        diagnostics.push({ severity: "warning", code: "table-columns", message: `This row has ${cells.length} ${cells.length === 1 ? "cell" : "cells"}; the table has ${width} columns`, span });
      }
      if (head && table.body) {
        diagnostics.push({ severity: "info", code: "table-head-late", message: "A header row after the table's first data row stays in the table's body", span });
      }
      while (table.cols.children.length < cells.length) table.cols.children.push(el("xhtml:col", { role: table.cols.children.length ? "reading" : "stub" }));
      if (head && !table.body) {
        table.head ??= el("xhtml:thead", {});
        if (!table.element.children.includes(table.head)) table.element.children.push(table.head);
        table.head.children.push(row);
      } else {
        if (!table.body) {
          table.body = el("xhtml:tbody", {});
          table.element.children.push(table.body);
        }
        table.body.children.push(row);
      }
      continue;
    }

    // Source credit.
    if (!billMode && CREDIT_RE.test(text) && CREDIT_HINT_RE.test(text) && !DESIGNATOR_RE.test(text)) {
      ensureSection(span);
      if (credit) {
        diagnostics.push({ severity: "warning", code: "second-credit", message: "A second source credit line in one section", span });
        credit.lines.push(inline(text, pos));
        continue;
      }
      popTo(0);
      close(stack[0]);
      stack[0].hasChildren = true;
      credit = { element: el("sourceCredit", {}), lines: [inline(text, pos)] };
      stack[0].element.children.push(credit.element);
      continue;
    }

    if (credit) {
      diagnostics.push({
        severity: "warning",
        code: "after-credit",
        message: "Text after the source credit is kept in the source credit",
        span,
      });
      credit.lines.push(inline(text, pos));
      continue;
    }

    ensureSection(span);

    // Continuation.
    const cm = CONTINUATION_RE.exec(text);
    if (cm) {
      const carets = cm[1].length;
      tokens.push({ kind: "continuation", span: [pos, pos + cm[0].length] });
      const body = text.slice(cm[0].length);
      let target = stack.length - 1 - carets;
      if (target < 0) {
        diagnostics.push({
          severity: "warning",
          code: "continuation-depth",
          message: `${carets} levels up is above the section; the section takes it`,
          span,
        });
        target = 0;
      }
      popTo(target);
      const f = stack[target];
      closeContinuation(f);
      if (!f.hasChildren) {
        diagnostics.push({
          severity: "warning",
          code: "continuation-without-children",
          message: "A continuation follows provisions; with none above, the text is kept as body text",
          span,
        });
        if (body.length) appendBody(stack, inline(body, pos + cm[0].length));
        continue;
      }
      f.continuation = el("continuation", {});
      f.element.children.push(f.continuation);
      f.continuationLines = body.length ? [inline(body, pos + cm[0].length)] : [];
      continue;
    }

    // Provision line.
    let forced: Level | null = null;
    let rest = text;
    let at = pos;
    /** In a quoted block, the `“` that opens a quoted provision's line, which is part of its num. */
    const ql = (s: string) => (options.quoted && s.startsWith("“") ? 1 : 0);
    const om = OVERRIDE_RE.exec(rest);
    if (om && DESIGNATOR_RE.test(rest.slice(om[0].length + ql(rest.slice(om[0].length))))) {
      if (isLevel(om[1])) {
        forced = om[1];
        tokens.push({ kind: "override", span: [at, at + om[0].length] });
        rest = rest.slice(om[0].length);
        at += om[0].length;
      } else {
        diagnostics.push({ severity: "error", code: "unknown-level", message: `{${om[1]}} is not a level`, span });
      }
    }
    let lq = forced || !om ? ql(rest) : 0;
    let dm = forced || !om ? DESIGNATOR_RE.exec(rest.slice(lq)) : null;
    while (dm) {
      const d = dm[2];
      const entries = stack.map((f) => f.entry);
      let level: Level;
      let parentIndex: number;
      let rule: Rule;
      let alternatives: { level: Level; rule: Rule }[] = [];
      const firstQuoted = !!quotedRoot && stack.length === 1 && stack[0].element === quotedRoot && !stack[0].hasChildren;
      const told = firstQuoted && options.quoted?.level && formsOf(d).includes(options.quoted.level) ? options.quoted.level : null;
      const r0 = forced || told ? null : resolve(entries, d);
      // A quoted block's first provision whose form fits no reading from the block's root: its shallowest form.
      const guess = !forced && !told && !r0 && quotedRoot ? (formsOf(d)[0] ?? null) : null;
      if (forced || told || guess) {
        level = (forced ?? told ?? guess)!;
        parentIndex = placeForced(entries, level);
        rule = forced ? "override" : "child";
      } else {
        const r = r0;
        if (r) {
          ({ level, parentIndex, rule, alternatives } = r);
          if (rule === "gap") {
            diagnostics.push({
              severity: "warning",
              code: "designator-gap",
              message: `(${d}) skips designators at the ${level} level`,
              span,
            });
          }
          if (alternatives.length) {
            diagnostics.push({
              severity: "info",
              code: "ambiguous",
              message: `(${d}) read as ${level} (${rule}); also possible: ${alternatives.map((a) => `${a.level} (${a.rule})`).join(", ")}`,
              span,
            });
          }
        } else {
          diagnostics.push({
            severity: "error",
            code: "unresolved",
            message: `(${d}) fits no open level; kept as text`,
            span,
          });
          appendBody(stack, inline(rest, at));
          continue lines;
        }
      }

      popTo(parentIndex);
      const parent = stack[parentIndex];
      closeContinuation(parent);
      if (!parent.hasChildren && parent.body.length > 0 && parent.element === quotedRoot) {
        parent.element.children.push(...(parent.body.length === 1 ? parent.body[0] : parent.body.map((l) => el("p", {}, l))));
        parent.body = [];
      } else if (!parent.hasChildren && parent.body.length > 0) {
        parent.element.children.push(block("chapeau", parent.body));
        parent.body = [];
      }
      parent.hasChildren = true;

      const numText = rest.slice(0, lq) + dm[0];
      const a0 = at + lq;
      // Footnotes written straight after the designator are part of the num, as OLRC writes them.
      const lead = leadingFootnotes(rest.slice(numText.length));
      const numNodes: XNode[] = dm[1]
        ? (() => {
            tokens.push({ kind: "italic", span: [a0 + 1, a0 + 2] }, { kind: "italic", span: [a0 + 2 + d.length, a0 + 3 + d.length] });
            return [
              txt(rest.slice(0, lq + 1), [at, a0 + 1]),
              el("i", {}, [txt(d, [a0 + 2, a0 + 2 + d.length])]),
              txt(numText.slice(lq + 3 + d.length), [a0 + 3 + d.length, at + numText.length]),
            ];
          })()
        : [txt(numText, [at, at + numText.length])];
      const element = el(level, identifierFor(parent.element, d), [
        el("num", { value: d }, [
          ...numNodes,
          ...(lead ? inline(rest.slice(numText.length, numText.length + lead), at + numText.length) : []),
        ]),
      ]);
      parent.element.children.push(element);
      const frame: Frame = {
        entry: { level, designator: d },
        element,
        body: [],
        hasChildren: false,
        continuation: null,
        continuationLines: [],
      };
      stack.push(frame);
      provisions.push({ element, level, designator: d, rule, alternatives, line: [lineStart, lineEnd] });

      const after = rest.slice(numText.length + lead);
      const afterAt = at + numText.length + lead;
      // `(a)(1) Text`: a designator followed at once by its first subdivision's starts both on one line.
      const runIn = !dm[3] && !lead ? DESIGNATOR_RE.exec(after) : null;
      if (runIn && resolve([...entries.slice(0, parentIndex + 1), { level, designator: d }], runIn[2])?.rule === "child") {
        rest = after;
        at = afterAt;
        lq = 0;
        forced = null;
        dm = runIn;
        continue;
      }
      const h = after.indexOf(".—");
      if (h > 0 && h <= HEADING_MAX) {
        element.children.push(
          el("heading", { class: "smallCaps" }, [
            ...inline(after.slice(0, h), afterAt),
            el("inline", { class: "noSmallCaps" }, [txt(".—", [afterAt + h, afterAt + h + 2])]),
          ]),
        );
        const body = after.slice(h + 2);
        // `(a) Heading.—(1) Text`: the first subdivision runs in after the heading.
        const headed = DESIGNATOR_RE.exec(body);
        if (headed && resolve([...entries.slice(0, parentIndex + 1), { level, designator: d }], headed[2])?.rule === "child") {
          rest = body;
          at = afterAt + h + 2;
          lq = 0;
          forced = null;
          dm = headed;
          continue;
        }
        if (body.length) frame.body.push(inline(body, afterAt + h + 2));
      } else if (after.length) {
        frame.body.push(inline(after, afterAt));
      }
      continue lines;
    }

    // Plain body line.
    appendBody(stack, inline(text, pos));
  }

  closeSection();
  if (pending) takeQuotedBlock(pending, lines.length);
  return { input, sections: quotedRoot ? [quotedRoot] : sections, tokens, diagnostics, provisions };

  /**
   * Parse the quoted block that starts at `p.start`, from line `from` on, into the
   * innermost open provision; returns the index of its last line.
   */
  function takeQuotedBlock(p: { start: number; level?: Level }, from: number): number {
    let last = from - 1;
    let end = -1;
    let after = "";
    for (let k = from; k < lines.length; k++) {
      const body = input.slice(lines[k][0], lines[k][1]).replace(/^[ \t]+/, "");
      if (!body.startsWith("“") && !(k === from && p.start < lines[from][0])) break;
      last = k;
      const m = QUOTE_END_RE.exec(body);
      if (m) {
        end = lines[k][1] - m[1].length;
        after = m[1];
        break;
      }
    }
    if (last < from) {
      // The block is the end of the line that opened it, with no line after it.
      last = from - 1;
    }
    const lastEnd = last >= 0 ? lines[last][1] : input.length;
    if (end < 0) {
      end = Math.max(lastEnd, p.start);
      diagnostics.push({ severity: "warning", code: "quote-unclosed", message: "This quoted block has no closing ” on its last line", span: [p.start, end] });
    }
    for (let k = tokens.length - 1; k >= 0; k--) {
      const t = tokens[k];
      if (t.kind === "newline" && t.span[0] >= p.start && t.span[1] <= end) tokens.splice(k, 1);
    }
    const nodes: XNode[] = [];
    if (end > p.start) {
      const sub = parse(input.slice(p.start, end), { mode: "bill", quoted: { level: p.level } });
      const by = p.start;
      const shift = (s: Span): Span => [s[0] + by, s[1] + by];
      const move = (n: XNode): void => {
        if (n.kind === "text") {
          (n as { span: Span }).span = shift(n.span);
          if (n.pieces) n.pieces = n.pieces.map(shift);
        } else n.children.forEach(move);
      };
      sub.sections.forEach(move);
      tokens.push(...sub.tokens.map((t) => ({ kind: t.kind, span: shift(t.span) })));
      diagnostics.push(...sub.diagnostics.map((d) => ({ ...d, span: shift(d.span) })));
      provisions.push(...sub.provisions.map((pr) => ({ ...pr, line: shift(pr.line), quoted: true })));
      nodes.push(sub.sections[0]);
    }
    if (after.length) nodes.push(el("inline", { role: "after-quoted-block" }, inline(after, end)));
    if (stack.length === 0) ensureSection([p.start, end]);
    const top = stack[stack.length - 1];
    const lines_ = top.continuation ? top.continuationLines : top.body;
    // The block belongs to the line that introduced it: the same `content` holds both.
    if (lines_.length) lines_[lines_.length - 1].push(...nodes);
    else lines_.push(nodes);
    return last;
  }
}

/** Index of the last `“` in `text` that no `”` after it closes, or -1. */
function unclosedQuote(text: string): number {
  const open = text.lastIndexOf("“");
  return open >= 0 && text.indexOf("”", open) < 0 ? open : -1;
}

function appendBody(stack: Frame[], line: Line) {
  const top = stack[stack.length - 1];
  if (top.continuation) top.continuationLines.push(line);
  else top.body.push(line);
}
