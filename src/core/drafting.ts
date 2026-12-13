/**
 * Drafting checks: advice to the drafter on the parsed tree. None of them
 * changes the tree or the XML. Where the fix is mechanical a check offers it as
 * an edit to the typed text.
 *
 * Every text node's text is the input in its span, so an edit to a text node's
 * characters is an edit to the same characters of the input.
 */

import { type AmendmentParseResult, amendmentChecks, isAmendmentRoot } from "./amendment.js";
import { billChecks, billSections, hasAmendment, isBillRoot, outsideSections } from "./bill.js";
import { el } from "./tree.js";
import { amendmentTarget } from "./amendment.js";
import { executeAmendment, executeBill, lawCitations, lawSource, outcomeFindings } from "./execute.js";
import { profileFindings } from "./profile.js";
import { LEVELS, type Level, isLevel } from "./designators.js";
import { TOPICS } from "./notes.js";
import type { ParseResult } from "./parse.js";
import { type Diagnostic, type Span, type XElement, type XNode, type XText, textOffset } from "./tree.js";

export interface Fix {
  label: string;
  from: number;
  to: number;
  insert: string;
}

export interface DraftingDiagnostic extends Diagnostic {
  fixes?: Fix[];
}

const isProvision = (n: XNode): n is XElement => n.kind === "element" && isLevel(n.name);
const child = (e: XElement, name: string) =>
  e.children.find((c): c is XElement => c.kind === "element" && c.name === name);
const provisionsOf = (e: XElement) => e.children.filter(isProvision);

function texts(n: XNode, out: XText[] = []): XText[] {
  if (n.kind === "text") out.push(n);
  else for (const c of n.children) texts(c, out);
  return out;
}

const numSpan = (e: XElement): Span => {
  const t = texts(child(e, "num")!)[0];
  return t.span;
};
const label = (e: XElement) => `${e.name === "section" ? "§ " : ""}${child(e, "num")?.attrs.value ?? ""}`;
const describe = (e: XElement) => (e.name === "section" ? `section ${label(e)}` : `${e.name} (${label(e)})`);

const STATUS_TEXT = /^(?:to \([A-Za-z0-9]+\) )?(Repealed|Omitted|Reserved|Transferred|Renumbered)\b/;
/** A provision that only records that it was repealed, omitted, reserved or moved. */
function statusOnly(e: XElement): boolean {
  const body = e.children.find((c): c is XElement => c.kind === "element" && (c.name === "content" || c.name === "heading"));
  const t = body ? texts(body)[0] : undefined;
  return !!t && STATUS_TEXT.test(t.text) && !provisionsOf(e).length;
}

/** Text nodes outside footnotes and footnote references: what a list item's punctuation is read from. */
function ownTexts(n: XNode, out: XText[] = []): XText[] {
  if (n.kind === "text") out.push(n);
  else if (n.name !== "footnote" && n.name !== "ref") for (const c of n.children) ownTexts(c, out);
  return out;
}

/** The last text a reader meets in a provision: its continuation, else its last subdivision's, else its body. */
function lastText(e: XElement): XText | null {
  for (let i = e.children.length - 1; i >= 0; i--) {
    const c: XNode = e.children[i];
    if (c.kind !== "element") continue;
    if (c.name === "continuation" || c.name === "content" || c.name === "heading") {
      const t = ownTexts(c).filter((x) => /\S/.test(x.text));
      return t[t.length - 1] ?? null;
    }
    if (isLevel(c.name)) return lastText(c);
  }
  return null;
}

/** Text with trailing white space removed, and the offset in the input where it ends. */
function trimmedEnd(t: XText): { text: string; end: number; last: number } {
  const text = t.text.replace(/\s+$/, "");
  return { text, end: textOffset(t, text.length), last: textOffset(t, Math.max(text.length - 1, 0)) };
}

/** Above this many characters a document gets a `large-document` warning. */
export const DOC_WARN = 2_000_000;
/** The editor refuses a load or an edit that would make the document longer than this. */
export const DOC_MAX = 10_000_000;

export function draftingChecks(result: ParseResult): DraftingDiagnostic[] {
  const out: DraftingDiagnostic[] = [];
  const n = result.input.length;
  if (n > DOC_WARN) {
    const eol = result.input.indexOf("\n");
    out.push({
      severity: "warning",
      code: "large-document",
      message: `This document is ${n.toLocaleString("en-US")} characters. Typing slows above ${DOC_WARN.toLocaleString("en-US")}; open a chapter or a section instead`,
      span: [0, eol < 0 ? n : eol],
    });
  }
  const bill = isBillRoot(result.sections[0]);
  for (const section of bill ? billSections(result.sections[0]) : result.sections) {
    structure(section, out);
    // A bill's instructions name provisions of the law they amend, not of the bill.
    if (!bill || !hasAmendment(section)) references(section, out);
    for (const t of texts(section)) characters(t, out);
    balance(section, out);
    notes(section, out);
  }
  if (bill) {
    for (const t of texts(result.sections[0])) if (!billSections(result.sections[0]).length || outsideSections(result.sections[0], t)) characters(t, out);
    const root = result.sections[0];
    if (isAmendmentRoot(root)) {
      out.push(...amendmentChecks(root, (result as AmendmentParseResult).amendment));
      // Sections an instruction inserts are checked as a bill's sections are.
      for (const c of inserted(root)) out.push(...billChecks(el("bill", {}, c.children)));
      // Carried out against the measure, when its text is open. Page-and-line places are checked against the print above.
      const t = amendmentTarget();
      if (t.measure) {
        const placed = new Set((result as AmendmentParseResult).amendment.instructions.filter((i) => i.at).map((i) => i.span[0]));
        const r = executeAmendment(result.input, t.measure.input, t.print, t.label ?? "The measure");
        out.push(...outcomeFindings(r.outcomes.filter((o) => !(t.print && placed.has(o.span[0])))));
      }
    } else {
      out.push(...billChecks(root));
      // Carried out against the sections of the Code the editor has looked up.
      if (lawCitations(result.input).some(([title, section]) => lawSource(title, section) !== undefined)) out.push(...outcomeFindings(executeBill(result.input, lawSource).outcomes));
    }
  }
  ambiguity(result, out);
  for (const f of bill ? [] : profileFindings(result.sections)) {
    const t = texts(f.element)[0];
    if (t) out.push({ severity: "info", code: "profile", message: f.message, span: t.span });
  }
  return out.sort((a, b) => a.span[0] - b.span[0]);
}

/** The amendmentContent elements of an amendment. */
function inserted(e: XElement, out: XElement[] = []): XElement[] {
  for (const c of e.children) if (c.kind === "element") (c.name === "amendmentContent" ? out.push(c) : inserted(c, out));
  return out;
}

function structure(e: XElement, out: DraftingDiagnostic[]) {
  const kids = provisionsOf(e);

  // Duplicate designators.
  const seen = new Map<string, XElement>();
  for (const k of kids) {
    const key = `${k.name} ${label(k)}`;
    if (seen.has(key)) {
      out.push({ severity: "error", code: "duplicate-designator", message: `A second ${describe(k)} in ${describe(e)}`, span: numSpan(k) });
    } else seen.set(key, k);
  }

  // One subdivision only.
  if (kids.length === 1) {
    out.push({
      severity: "warning",
      code: "single-subdivision",
      message: `${describe(kids[0])} is the only subdivision of ${describe(e)}`,
      span: numSpan(kids[0]),
    });
  }

  // Empty provision.
  if (e.name !== "section" && e.children.every((c) => c.kind === "element" && (c.name === "num" || c.name === "heading"))) {
    out.push({ severity: "warning", code: "empty-provision", message: `${describe(e)} has no text and no subdivisions`, span: numSpan(e) });
  }

  const chapeau = child(e, "chapeau");
  if (chapeau && kids.length) {
    // A chapeau introduces its list with a dash.
    const t = texts(chapeau);
    const last = trimmedEnd(t[t.length - 1]);
    if (!/[—:]$/.test(last.text)) {
      const m = /[;,.]$/.exec(last.text);
      out.push({
        severity: "warning",
        code: "chapeau-dash",
        message: `The text before ${describe(kids[0])} does not end with a dash (—) or a colon`,
        span: [last.last, last.end],
        fixes: [{ label: m ? `Replace “${m[0]}” with “—”` : "Add “—”", from: m ? last.last : last.end, to: last.end, insert: "—" }],
      });
    }
    // A dash continues the sentence into the list; a colon introduces a list of sentences.
    if (last.text.endsWith("—")) series(kids, out);
  }

  // Headings on some siblings and not others.
  const live = kids.filter((k) => !statusOnly(k));
  const headed = live.filter((k) => child(k, "heading"));
  if (headed.length && headed.length < live.length) {
    for (const k of live) {
      if (!child(k, "heading")) {
        out.push({
          severity: "warning",
          code: "heading-mismatch",
          message: `${describe(k)} has no heading; ${headed.length} of the ${live.length} provisions at its level have one`,
          span: numSpan(k),
        });
      }
    }
  }

  for (const k of kids) structure(k, out);
}

/**
 * A list that continues its chapeau's sentence. Two styles are in the Code: `;`
 * after each item and `; and` or `; or` after the one before the last; or a
 * sentence ending in `.` for every item (the style of the codified titles). The
 * style most of the list's items use is the one checked.
 */
function series(kids: XElement[], out: DraftingDiagnostic[]) {
  const items = kids
    .slice(0, -1)
    .filter((k) => !statusOnly(k))
    .map((k) => ({ k, t: lastText(k), penultimate: k === kids[kids.length - 2] }))
    .filter((x): x is { k: XElement; t: XText; penultimate: boolean } => x.t !== null)
    .map((x) => ({ ...x, ...trimmedEnd(x.t) }));
  if (!items.length) return;
  const periods = items.filter((x) => x.text.endsWith(".")).length;
  if (periods * 2 > items.length) {
    for (const x of items) {
      if (x.text.endsWith(".") || x.text.endsWith("—")) continue;
      const tail = /[;,:]$/.exec(x.text);
      out.push({
        severity: "warning",
        code: "series-punctuation",
        message: `${describe(x.k)} does not end with “.”, as ${periods} of the ${items.length} items before the last in its list do`,
        span: [x.last, x.end],
        fixes: [{ label: tail ? `Replace “${tail[0]}” with “.”` : "Add “.”", from: tail ? x.last : x.end, to: x.end, insert: "." }],
      });
    }
    return;
  }
  for (const { k, text, end, last, penultimate } of items) {
    const conj = /[;,]\s+(and|or|and\/or|but)$/.exec(text);
    if (penultimate) {
      if (conj || text.endsWith("—")) continue;
      const fixes: Fix[] = [];
      const tail = /[;,.]$/.exec(text);
      const from = tail ? last : end;
      for (const w of ["and", "or"]) fixes.push({ label: `End with “; ${w}”`, from, to: end, insert: `; ${w}` });
      out.push({
        severity: "warning",
        code: "series-punctuation",
        message: `${describe(k)} comes before the last item of its list and does not end with “; and” or “; or”`,
        span: [last, end],
        fixes,
      });
    } else if (conj) {
      out.push({
        severity: "warning",
        code: "series-punctuation",
        message: `${describe(k)} ends with “${conj[0]}” but is not the item before the last`,
        span: [end - conj[0].length, end],
        fixes: [{ label: "End with “;”", from: end - conj[0].length, to: end, insert: ";" }],
      });
    } else if (!/[;,—]$/.test(text)) {
      const tail = /[.:]$/.exec(text);
      out.push({
        severity: "warning",
        code: "series-punctuation",
        message: `${describe(k)} is an item of a list and does not end with “;”`,
        span: [last, end],
        fixes: [{ label: tail ? `Replace “${tail[0]}” with “;”` : "Add “;”", from: tail ? last : end, to: end, insert: ";" }],
      });
    }
  }
}

const LEVEL_WORDS = LEVELS.join("|");
const REF_RE = new RegExp(`\\b(${LEVEL_WORDS})s? ((?:\\([A-Za-z0-9]+\\))+)`, "g");
const OF_RE = new RegExp(`^ of (?:(this section)|(${LEVEL_WORDS}) ((?:\\([A-Za-z0-9]+\\))+)|(section|title|chapter|subchapter|part|subpart|division|subdivision|article|such|that|the|this|any|each|an?)\\b)`);
const designatorsIn = (s: string) => [...s.matchAll(/\(([A-Za-z0-9]+)\)/g)].map((m) => m[1]);

/** Internal references (`subsection (g)`, `paragraph (2) of subsection (b)`) to provisions the section does not have. */
function references(section: XElement, out: DraftingDiagnostic[]) {
  const all: XElement[] = [];
  const walk = (e: XElement) => {
    for (const k of provisionsOf(e)) {
      all.push(k);
      walk(k);
    }
  };
  walk(section);

  /**
   * `subsection (a)(1)` names subsection (a) and then its (1); `paragraph (b)(1)`
   * names the paragraph (1) of subsection (b). Both readings are tried.
   */
  const resolvePath = (level: Level, path: string[], within: XElement[]): XElement[] => {
    const down = (start: XElement[]) => {
      let found = start.filter((e) => label(e) === path[0]);
      for (const d of path.slice(1)) found = found.flatMap((e) => provisionsOf(e).filter((k) => label(k) === d));
      return found;
    };
    const first = down(within.filter((e) => e.name === level));
    if (first.length || path.length === 1) return first;
    const top = LEVELS.indexOf(level) - (path.length - 1);
    return top >= 0 ? down(within.filter((e) => e.name === LEVELS[top])).filter((e) => e.name === level) : [];
  };
  const descendants = (e: XElement): XElement[] => provisionsOf(e).flatMap((k) => [k, ...descendants(k)]);

  for (const t of texts(section)) {
    if (inApparatus(section, t)) continue;
    const quoted = quotedRanges(t.text);
    for (const m of t.text.matchAll(REF_RE)) {
      const at = m.index ?? 0;
      if (quoted.some(([a, b]) => at >= a && at < b)) continue;
      // `paragraphs (1) and (2)`: only the first designator run is read.
      let level = m[1] as Level;
      let path = designatorsIn(m[2]);
      let scope: XElement[] = all;
      // `paragraphs (1) and (2)`, `paragraph (8), (9), or (10)`: the further designators are passed over.
      const more = /^(?:,? (?:and |or |through |to )?(?:\([A-Za-z0-9]+\))+)*/.exec(t.text.slice(at + m[0].length))![0];
      const of = OF_RE.exec(t.text.slice(at + m[0].length + more.length));
      if (of) {
        if (of[4]) continue; // another section, title, Act or an unspecified provision
        if (of[2]) {
          // `paragraph (3) of subsection (a) of section 1055`: another section.
          const after = t.text.slice(at + m[0].length + more.length + of[0].length);
          const further = /^(?:,? (?:and |or )?(?:\([A-Za-z0-9]+\))+)*/.exec(after)![0];
          const next = OF_RE.exec(after.slice(further.length));
          if (next?.[4]) continue;
          const outer = resolvePath(of[2] as Level, designatorsIn(of[3]), all);
          if (!outer.length) {
            level = of[2] as Level;
            path = designatorsIn(of[3]);
          } else scope = outer.flatMap(descendants);
        }
      }
      if (!resolvePath(level, path, scope).length) {
        const cited = `${level} ${path.map((d) => `(${d})`).join("")}`;
        out.push({
          severity: "warning",
          code: "dangling-reference",
          message: `This section has no ${cited}`,
          span: [textOffset(t, at), textOffset(t, at + m[0].length)],
        });
      }
    }
  }
}

/** Text of the source credit or the notes, which cite other laws' provisions. */
function inApparatus(section: XElement, t: XText): boolean {
  return ["sourceCredit", "notes"].some((name) => {
    const e = child(section, name);
    return !!e && texts(e).includes(t);
  });
}

const CREDIT_LINE = /^\(.*(?:Stat\.|Pub\. L\.|R\.S\.|ch\. \d).*\)$/;

/** Notes: a topic OLRC does not use, a note with no text, a source credit typed after the notes. */
function notes(section: XElement, out: DraftingDiagnostic[]) {
  const ns = child(section, "notes");
  if (!ns) return;
  const credit = child(section, "sourceCredit");
  const all = ns.children.filter((c): c is XElement => c.kind === "element");
  for (const [i, note] of all.entries()) {
    const heading = child(note, "heading");
    const ps = note.children.filter((c): c is XElement => c.kind === "element" && c.name === "p");
    const first = texts(note)[0];
    const at: Span = first ? [first.span[0], first.span[0]] : [0, 0];
    const topic = note.attrs.topic;
    if (topic && !TOPICS.has(topic) && first) {
      out.push({ severity: "info", code: "note-topic", message: `{${topic}} is not a note topic OLRC uses`, span: heading ? texts(heading)[0].span : at });
    }
    // A heading alone over notes of its topic is a subheading (Historical and Revision Notes).
    if (note.attrs.role !== "crossHeading" && ps.length === 0 && heading && all[i + 1]?.attrs.topic !== topic) {
      out.push({ severity: "info", code: "empty-note", message: "A note with a heading and no text", span: texts(heading)[0].span });
    }
    if (!credit) {
      for (const p of ps) {
        const t = texts(p);
        const line = t.map((x) => x.text).join("");
        if (t.length && CREDIT_LINE.test(line)) {
          out.push({
            severity: "warning",
            code: "credit-after-notes",
            message: "This looks like the section's source credit; it goes before the notes, or it is read as a note paragraph",
            span: [t[0].span[0], t[t.length - 1].span[1]],
          });
        }
      }
    }
  }
}

/** Ranges of a string inside curly double quotation marks. */
function quotedRanges(s: string): [number, number][] {
  const out: [number, number][] = [];
  let open = -1;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "“" && open < 0) open = i;
    else if (s[i] === "”" && open >= 0) {
      out.push([open, i + 1]);
      open = -1;
    }
  }
  return out;
}

function characters(t: XText, out: DraftingDiagnostic[]) {
  const o = (i: number) => textOffset(t, i);
  const text = t.text;

  // Straight quotation marks.
  const curled = curly(text);
  for (const m of text.matchAll(/["']/g)) {
    const at = o(m.index ?? 0);
    out.push({
      severity: "info",
      code: "straight-quotes",
      message: "A straight quotation mark or apostrophe; the Code prints curly ones",
      span: [at, at + 1],
      fixes: [{ label: `Use ${curled[m.index ?? 0]} instead`, from: at, to: at + 1, insert: curled[m.index ?? 0] }],
    });
  }

  // A hyphen in a law number.
  for (const m of text.matchAll(/\b(Pub\. L\.|Public Law|Private Law|Priv\. L\.) (\d+)-(\d+)/g)) {
    const at = o((m.index ?? 0) + m[1].length + 1 + m[2].length);
    out.push({
      severity: "info",
      code: "law-number-dash",
      message: "A law number is written with an en dash (–)",
      span: [at, at + 1],
      fixes: [{ label: "Use “–”", from: at, to: at + 1, insert: "–" }],
    });
  }

  // Doubled spaces between words.
  for (const m of text.matchAll(/(?<=\S) {2,}(?=\S)/g)) {
    const at = o(m.index ?? 0);
    const end = o((m.index ?? 0) + m[0].length);
    out.push({
      severity: "info",
      code: "double-space",
      message: "More than one space between words",
      span: [at, end],
      fixes: [{ label: "Use one space", from: at, to: end, insert: " " }],
    });
  }
}

const LINE_ELEMENTS = new Set(["content", "chapeau", "continuation", "p", "heading", "sourceCredit"]);

/** Curly quotation marks and parentheses that do not pair up within one typed line. */
function balance(section: XElement, out: DraftingDiagnostic[]) {
  const lines: XText[][] = [];
  // A quoted block's lines open with “ and only its last closes; the block is read as a whole elsewhere.
  const quoted = new Set<XText>();
  const mark = (e: XElement) => {
    for (const c of e.children) {
      if (c.kind !== "element") continue;
      if (c.name === "quotedContent") texts(c).forEach((t) => quoted.add(t));
      else mark(c);
    }
  };
  mark(section);
  const walk = (e: XElement) => {
    // Notes quote amended text that opens in one paragraph and closes in a later one.
    if (e.name === "notes" || e.name === "quotedContent") return;
    if (LINE_ELEMENTS.has(e.name) && !e.children.some((c) => c.kind === "element" && c.name === "p")) {
      lines.push(texts(e).filter((t) => !quoted.has(t)));
      return;
    }
    for (const c of e.children) if (c.kind === "element") walk(c);
  };
  walk(section);
  const pairs: [string, string, string][] = [
    ["“", "”", "quotation mark"],
    ["(", ")", "parenthesis"],
  ];
  for (const nodes of lines) {
    const chars: { ch: string; at: number }[] = [];
    for (const t of nodes) for (let i = 0; i < t.text.length; i++) chars.push({ ch: t.text[i], at: textOffset(t, i) });
    for (const [open, close, name] of pairs) {
      const stack: number[] = [];
      let stray = -1;
      for (const { ch, at } of chars) {
        if (ch === open) stack.push(at);
        else if (ch === close) {
          if (stack.length) stack.pop();
          else if (stray < 0) stray = at;
        }
      }
      const at = stray >= 0 ? stray : stack[0];
      if (at !== undefined) {
        out.push({
          severity: "warning",
          code: "unbalanced",
          message: stray >= 0 ? `A closing ${name} (${close}) with no opening one on this line` : `An opening ${name} (${open}) that is not closed on this line`,
          span: [at, at + 1],
        });
      }
    }
  }
}

/** Straight quotation marks to curly ones: opening after a space, a dash, an opening bracket or the start. */
export function curly(s: string): string {
  return s.replace(/["']/g, (q, i: number) => {
    const before = i === 0 ? " " : s[i - 1];
    const opening = /[\s(\[—–-]/.test(before) || (before === "“" && q === "'");
    if (q === '"') return opening ? "“" : "”";
    return opening ? "‘" : "’";
  });
}

/** Offers the other readings of an ambiguous designator as a level override. */
function ambiguity(result: ParseResult, out: DraftingDiagnostic[]) {
  for (const p of result.provisions) {
    if (!p.alternatives.length) continue;
    const num = texts(child(p.element, "num")!)[0];
    out.push({
      severity: "info",
      code: "ambiguous",
      message: `(${p.designator}) is read as a ${p.level}; it could also be a ${p.alternatives.map((a) => a.level).join(" or ")}`,
      span: num.span,
      fixes: [
        { label: `Keep as ${p.level}`, from: num.span[0], to: num.span[0], insert: `{${p.level}}` },
        ...p.alternatives.map((a) => ({ label: `Make it a ${a.level}`, from: num.span[0], to: num.span[0], insert: `{${a.level}}` })),
      ],
    });
  }
}
