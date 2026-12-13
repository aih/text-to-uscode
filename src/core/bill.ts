/**
 * Typed text of a bill or resolution → USLM 2 `bill` or `resolution`.
 *
 * The lines around the sections are read here; the sections themselves, their
 * provisions and their quoted blocks are read by `parse` in bill mode. A bill is
 * typed as it prints:
 *
 *   119th CONGRESS                      preface: congress
 *   1st Session                         preface: session
 *   H. R. 2347                          preface: dc:type and docNumber
 *   IN THE HOUSE OF REPRESENTATIVES     preface: currentChamber
 *   March 25, 2025                      preface: an action's date
 *   Ms. Sponsor introduced …            preface: an action's description (any other line before the title)
 *   A BILL                              longTitle: docTitle (A BILL, AN ACT, JOINT RESOLUTION,
 *                                       CONCURRENT RESOLUTION, RESOLUTION)
 *   To amend the Internal Revenue …     longTitle: officialTitle (the line after the docTitle)
 *   Be it enacted by the Senate …       enactingFormula
 *   Whereas …                           preamble: a recital
 *   Resolved, That …                    resolvingClause `Resolved, `; the rest begins the text
 *   DIVISION A—…  TITLE I—…  Subtitle A—…  PART I—…  Subpart A—…  CHAPTER 1—…  Subchapter A—…
 *                                       a hierarchical level: num up to and with the dash, heading after it
 *   SECTION 1. SHORT TITLE.             a section (parse.ts, bill mode)
 *   Sec. 1. Short title.                after a line naming a table of contents and ending in `:`,
 *                                       an entry of the table (`toc`, `referenceItem`)
 *
 * Every input code unit is in one text node or one token, as in `parse`; the
 * check in `check.ts` holds for a bill as for a section. After parsing, words of
 * the bill's own text are marked without changing it: amending actions (`is
 * amended`, `striking`, `inserting`, …), quoted text in an instruction, a short
 * title, and citations of the US Code and of Public Laws.
 */

import { type ParseOptions, type ParseResult, type ProvisionInfo, BILL_SECTION_RE, parse } from "./parse.js";
import { newFootnoteTable, parseInline } from "./inline.js";
import { serializeNode } from "./serialize.js";
import { type Diagnostic, type Span, type Token, type XElement, type XNode, type XText, USLM_NS, el, piecesOf, txt } from "./tree.js";

export const DC_NS = "http://purl.org/dc/elements/1.1/";

export type DocumentKind = "code" | "bill" | "resolution" | "amendment";

/** What the preface says about the measure; empty fields where the text gives none. */
export interface BillInfo {
  kind: "bill" | "resolution";
  congress?: string;
  session?: string;
  /** `hr`, `s`, `hres`, `sres`, `hjres`, `sjres`, `hconres`, `sconres`. */
  type?: string;
  number?: string;
  /** `/us/bill/119/hr/2347`; a measure with no number has number 0. */
  identifier: string;
}

export interface BillParseResult extends ParseResult {
  bill: BillInfo;
}

const CONGRESS_RE = /^(\d+)(?:st|nd|rd|th|d|ST|ND|RD|TH|D) CONGRESS$/;
const SESSION_RE = /^(\d)(?:st|nd|rd|d|ST|ND|RD|D) (?:Session|SESSION)$/;
const NUMBER_RE = /^(H\. ?R\.|S\.|H\. ?RES\.|S\. ?RES\.|H\. ?J\. ?RES\.|S\. ?J\. ?RES\.|H\. ?CON\. ?RES\.|S\. ?CON\. ?RES\.)( ?)(\d+|_+)?$/;
const CHAMBER_RE = /^IN THE (?:HOUSE OF REPRESENTATIVES|SENATE OF THE UNITED STATES)$/;
const DATE_RE = /^(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}$/;
export const DOC_TITLE_RE = /^(?:A BILL|AN ACT|JOINT RESOLUTION|CONCURRENT RESOLUTION|RESOLUTION)$/;
const ENACT_RE = /^\*?Be it enacted\b/;
/** The clause may be in italics, as enrolled measures print it: `*Resolved by …,* That`. */
const RESOLVED_RE = /^(?:Resolved(?: by [^,*]{1,120})?, |\*Resolved(?: by [^,*]{1,120})?,\* )/;
const WHEREAS_RE = /^(?:Whereas\b|Now, therefore,)/;
/** `TITLE I—GENERAL PROVISIONS`, `Subtitle A—Heading`, `TITLE II` with no heading. */
export const UNIT_RE = /^(DIVISION|TITLE|Subtitle|PART|Subpart|CHAPTER|Subchapter) ([A-Z0-9]+[a-zA-Z0-9]*)(—|$)/;
/** `{major} `, `{intermediate} `, `{small} ` before an appropriations heading. */
const APPROP_RE = /^\{(major|intermediate|small)\} /;
/** A line in capitals outside any section: an appropriations heading of the major level. */
const APPROP_CAPS_RE = /^[A-Z][A-Z ,'’&—-]*[A-Z]$/;
const TOC_LEAD_RE = /table of contents.*:$/i;
/** A section headed `TABLE OF CONTENTS.` with its entries straight after. */
const TOC_HEADING_RE = /^(?:SECTION|SEC\.) \d+[A-Za-z]*\. TABLE OF CONTENTS\.$/;
const TOC_LINE_RE = /^(?:(Sec\. \d+[A-Za-z]*\.|Sec\. __\.) |(?:DIVISION|TITLE|Title|Subtitle|PART|Subpart|CHAPTER|Subchapter) [A-Z0-9]+[a-zA-Z0-9]*—)/;

const UNITS: Record<string, { name: string; code: string; rank: number }> = {
  DIVISION: { name: "division", code: "d", rank: 0 },
  TITLE: { name: "title", code: "t", rank: 1 },
  Subtitle: { name: "subtitle", code: "st", rank: 2 },
  PART: { name: "part", code: "pt", rank: 3 },
  Subpart: { name: "subpart", code: "spt", rank: 4 },
  CHAPTER: { name: "chapter", code: "ch", rank: 5 },
  Subchapter: { name: "subchapter", code: "sch", rank: 6 },
};

const TYPES: Record<string, string> = {
  "H.R.": "hr",
  "S.": "s",
  "H.RES.": "hres",
  "S.RES.": "sres",
  "H.J.RES.": "hjres",
  "S.J.RES.": "sjres",
  "H.CON.RES.": "hconres",
  "S.CON.RES.": "sconres",
};

/** Which kind of document typed text is, from its first lines. */
export function detectKind(text: string): DocumentKind {
  const head = text.slice(0, 4000).split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean).slice(0, 40);
  if (!head.length || head[0].startsWith("§") || head[0].startsWith("[§")) return "code";
  if (head.some((l) => /^AMENDMENT (?:TO|IN THE NATURE OF A SUBSTITUTE)\b/.test(l) || /^SA \d+\. /.test(l))) return "amendment";
  if (head.some((l) => /^(?:JOINT |CONCURRENT )?RESOLUTION$/.test(l) || RESOLVED_RE.test(l) || /^H\. ?(?:J\. ?|CON\. ?)?RES\.|^S\. ?(?:J\. ?|CON\. ?)?RES\./.test(l))) return "resolution";
  if (head.some((l) => CONGRESS_RE.test(l) || DOC_TITLE_RE.test(l) || ENACT_RE.test(l) || /^(?:SECTION|SEC\.) \d/.test(l) || UNIT_RE.test(l))) return "bill";
  return "code";
}

/** Parse a bill or resolution. `sections` is the one root element, `bill` or `resolution`. */
export function parseBill(input: string, options: ParseOptions & { kind?: "bill" | "resolution" } = {}): BillParseResult {
  const tokens: Token[] = [];
  const diagnostics: Diagnostic[] = [];
  const provisions: ProvisionInfo[] = [];
  const footnotes = newFootnoteTable();
  const inline = (text: string, at: number): XNode[] => parseInline(text, at, tokens, footnotes);

  const lines: Span[] = [];
  {
    let start = 0;
    for (const m of input.matchAll(/\r\n|\n|\r/g)) {
      const i = m.index ?? 0;
      lines.push([start, i]);
      tokens.push({ kind: "newline", span: [i, i + m[0].length] });
      start = i + m[0].length;
    }
    lines.push([start, input.length]);
  }
  const lineText = (k: number) => {
    const raw = input.slice(lines[k][0], lines[k][1]);
    const ind = /^[ \t]*/.exec(raw)![0].length;
    return { pos: lines[k][0] + ind, text: raw.slice(ind), ind };
  };
  const indentToken = (k: number) => {
    const { ind } = lineText(k);
    if (ind) tokens.push({ kind: "indent", span: [lines[k][0], lines[k][0] + ind] });
  };

  // First pass over the preface, to know the measure's identifier before anything is numbered.
  const info: BillInfo = { kind: options.kind ?? "bill", identifier: "" };
  for (let k = 0; k < lines.length; k++) {
    const { text } = lineText(k);
    if (DOC_TITLE_RE.test(text) || ENACT_RE.test(text) || BILL_SECTION_RE.test(text) || UNIT_RE.test(text)) break;
    let m: RegExpExecArray | null;
    if ((m = CONGRESS_RE.exec(text))) info.congress = m[1];
    else if ((m = SESSION_RE.exec(text))) info.session = m[1];
    else if ((m = NUMBER_RE.exec(text))) {
      info.type = TYPES[m[1].replace(/ /g, "")];
      if (m[3] && !/^_/.test(m[3])) info.number = m[3];
    }
  }
  if (!options.kind && info.type && /res$/.test(info.type)) info.kind = "resolution";
  info.identifier = `/us/bill/${info.congress ?? "0"}/${info.type ?? (info.kind === "resolution" ? "hres" : "hr")}/${info.number ?? "0"}`;

  const root = el(info.kind, { "xmlns:dc": DC_NS });
  const preface = el("preface", {});
  const main = el("main", {});
  let longTitle: XElement | null = null;
  let preamble: XElement | null = null;
  let action: XElement | null = null;
  /** Open hierarchical levels, outermost first. */
  const units: { element: XElement; rank: number }[] = [];
  const container = () => (units.length ? units[units.length - 1].element : main);
  const containerId = () => (units.length ? units[units.length - 1].element.attrs.identifier : info.identifier);

  /** A run of lines `parse` reads: [start of its first line, end of its last line]. */
  let run: { start: number; end: number } | null = null;
  const flush = () => {
    if (!run) return;
    const { start, end } = run;
    run = null;
    for (let k = tokens.length - 1; k >= 0; k--) {
      const t = tokens[k];
      if (t.kind === "newline" && t.span[0] >= start && t.span[1] <= end) tokens.splice(k, 1);
    }
    const sub = parse(input.slice(start, end), { mode: "bill", identifierBase: containerId(), sectionBase: sectionCount });
    const shift = (s: Span): Span => [s[0] + start, s[1] + start];
    const move = (n: XNode): void => {
      if (n.kind === "text") {
        (n as { span: Span }).span = shift(n.span);
        if (n.pieces) n.pieces = n.pieces.map(shift);
      } else n.children.forEach(move);
    };
    sub.sections.forEach(move);
    sectionCount += sub.sections.length;
    tokens.push(...sub.tokens.map((t) => ({ kind: t.kind, span: shift(t.span) })));
    diagnostics.push(...sub.diagnostics.map((d) => ({ ...d, span: shift(d.span) })));
    provisions.push(...sub.provisions.map((p) => ({ ...p, line: shift(p.line) })));
    container().children.push(...sub.sections);
  };
  let sectionCount = options.sectionBase ?? 0;
  const extend = (start: number, end: number) => {
    if (run) run.end = end;
    else run = { start, end };
  };

  let phase: "preface" | "title" | "body" = "preface";
  let tocOpen = false;
  let approp: XElement | null = null;
  let toc: XElement | null = null;

  /** A unit line with no heading: the next line in capitals is its heading. */
  let headless: XElement | null = null;
  for (let k = 0; k < lines.length; k++) {
    const { pos, text } = lineText(k);
    const [lineStart, lineEnd] = lines[k];
    if (!text.length) {
      if (run) {
        // A blank line inside a run is parse's to read, the run's last line too.
        extend(lineStart, lineEnd);
        continue;
      }
      indentToken(k);
      continue;
    }

    if (phase !== "body") {
      let m: RegExpExecArray | null;
      if (phase === "title" && longTitle && longTitle.children.length === 1 && main.children[main.children.length - 1] === longTitle && !ENACT_RE.test(text) && !WHEREAS_RE.test(text) && !RESOLVED_RE.test(text)) {
        indentToken(k);
        longTitle.children.push(el("officialTitle", {}, inline(text, pos)));
        continue;
      }
      if (DOC_TITLE_RE.test(text)) {
        indentToken(k);
        longTitle = el("longTitle", {}, [el("docTitle", {}, inline(text, pos))]);
        main.children.push(longTitle);
        phase = "title";
        continue;
      }
      if (ENACT_RE.test(text)) {
        indentToken(k);
        // `…assembled, That …`: the clause ends at its comma, and the text begins.
        const that = /,\*? That /.exec(text);
        const end = that ? that.index + that[0].length - 5 : text.length;
        main.children.push(el("enactingFormula", {}, inline(text.slice(0, end), pos)));
        phase = "body";
        if (end < text.length) extend(pos + end, lineEnd);
        continue;
      }
      if (WHEREAS_RE.test(text)) {
        indentToken(k);
        if (!preamble) {
          preamble = el("preamble", {});
          main.children.push(preamble);
        }
        preamble.children.push(el("recital", {}, inline(text, pos)));
        continue;
      }
      if ((m = RESOLVED_RE.exec(text))) {
        indentToken(k);
        main.children.push(el("resolvingClause", {}, inline(m[0], pos)));
        phase = "body";
        if (m[0].length < text.length) extend(pos + m[0].length, lineEnd);
        continue;
      }
      // Preface lines come before the long title, the clauses and the preamble.
      if (phase === "preface" && !main.children.length && !UNIT_RE.test(text) && !BILL_SECTION_RE.test(text)) {
        indentToken(k);
        if ((m = CONGRESS_RE.exec(text))) preface.children.push(el("congress", { value: m[1] }, inline(text, pos)));
        else if ((m = SESSION_RE.exec(text))) preface.children.push(el("session", { value: m[1] }, inline(text, pos)));
        else if ((m = NUMBER_RE.exec(text))) {
          const typeEnd = m[1].length + m[2].length;
          preface.children.push(el("dc:type", {}, [txt(text.slice(0, typeEnd), [pos, pos + typeEnd])]));
          if (m[3]) preface.children.push(el("docNumber", {}, [txt(m[3], [pos + typeEnd, pos + text.length])]));
        } else if (CHAMBER_RE.test(text)) preface.children.push(el("currentChamber", {}, inline(text, pos)));
        else if (DATE_RE.test(text)) {
          action = el("action", {}, [el("date", {}, inline(text, pos))]);
          preface.children.push(action);
        } else {
          if (!action || action.children.some((c) => c.kind === "element" && c.name === "actionDescription")) {
            action = el("action", {});
            preface.children.push(action);
          }
          action.children.push(el("actionDescription", {}, inline(text, pos)));
        }
        continue;
      }
      phase = "body";
    }

    // Table of contents entries; a level the table already lists starts the text after it.
    const tocEntry = tocOpen && TOC_LINE_RE.test(text) && !/^(?:SECTION|SEC\.) /.test(text) && !(toc && listed(toc, text));
    if (!tocEntry && tocOpen) {
      tocOpen = false;
      toc = null;
    }
    if (tocEntry) {
      if (!toc) {
        flush();
        toc = el("toc", {});
        // In the host's content, after the sentence that introduces it, as GPO places it.
        const host = tocHost();
        const last = host?.children[host.children.length - 1];
        (last && last.kind === "element" && last.name === "content" ? last : host)?.children.push(toc);
      }
      indentToken(k);
      const sm = /^(Sec\. (?:\d+[A-Za-z]*|__)\. )/.exec(text);
      const um = sm ? null : /^((?:DIVISION|TITLE|Title|Subtitle|PART|Subpart|CHAPTER|Subchapter) [A-Z0-9]+[a-zA-Z0-9]*—)/.exec(text);
      const d = (sm ?? um)![1];
      const word = d.split(" ")[0];
      const role = sm ? "section" : (UNITS[word] ?? UNITS[word.toUpperCase()]).name;
      const item = el("referenceItem", { role }, [el("designator", {}, [txt(d, [pos, pos + d.length])])]);
      if (d.length < text.length) item.children.push(el("label", {}, inline(text.slice(d.length), pos + d.length)));
      toc.children.push(item);
      continue;
    }

    // `TITLE I` alone, then its heading in capitals on the next line, as appropriations Acts print it.
    if (headless && !run && APPROP_CAPS_RE.test(text) && !BILL_SECTION_RE.test(text) && !UNIT_RE.test(text)) {
      indentToken(k);
      headless.children.push(el("heading", {}, inline(text, pos)));
      headless = null;
      continue;
    }
    headless = null;

    // An appropriations heading, and the paragraphs under it up to the next heading, level or section.
    const am = APPROP_RE.exec(text);
    const caps = !am && !run && !BILL_SECTION_RE.test(text) && !UNIT_RE.test(text) && APPROP_CAPS_RE.test(text);
    if (am || caps) {
      flush();
      indentToken(k);
      let at = pos;
      let level = "major";
      if (am) {
        tokens.push({ kind: "override", span: [pos, pos + am[0].length] });
        at += am[0].length;
        level = am[1];
      }
      approp = el("appropriations", { level }, [el("heading", {}, inline(input.slice(at, lineEnd), at))]);
      container().children.push(approp);
      continue;
    }
    if (approp && !BILL_SECTION_RE.test(text) && !UNIT_RE.test(text)) {
      indentToken(k);
      approp.children.push(el("content", {}, inline(text, pos)));
      continue;
    }
    approp = null;

    // A hierarchical level.
    const um = UNIT_RE.exec(text);
    if (um) {
      flush();
      indentToken(k);
      const u = UNITS[um[1]];
      while (units.length && units[units.length - 1].rank >= u.rank) units.pop();
      const numText = um[0];
      const unit = el(u.name, { identifier: `${containerId()}/${u.code}${um[2]}` }, [el("num", { value: um[2] }, [txt(numText, [pos, pos + numText.length])])]);
      if (numText.length < text.length) unit.children.push(el("heading", {}, inline(text.slice(numText.length), pos + numText.length)));
      else headless = unit;
      container().children.push(unit);
      units.push({ element: unit, rank: u.rank });
      continue;
    }

    extend(lineStart, lineEnd);
    if (TOC_LEAD_RE.test(text) || TOC_HEADING_RE.test(text)) {
      tocOpen = true;
      flush();
    }
  }
  flush();

  if (preface.children.length) root.children.push(preface);
  root.children.push(main);
  markBill(root);

  return { input, sections: [root], tokens, diagnostics, provisions, bill: info };

  /** Where a table of contents goes: the innermost last provision of the last section read. */
  function tocHost(): XElement | null {
    const c = container();
    let e: XElement | null = null;
    for (let i = c.children.length - 1; i >= 0; i--) {
      const n = c.children[i];
      if (n.kind === "element" && n.name === "section") {
        e = n;
        break;
      }
    }
    if (!e) return c;
    for (;;) {
      const cur: XElement = e;
      const last: XElement | undefined = [...cur.children].reverse().find((n): n is XElement => n.kind === "element" && LEVEL_NAMES.has(n.name));
      if (!last) return cur;
      e = last;
    }
  }
}

/** Whether a table of contents already has an entry with this line's designator. */
function listed(toc: XElement, text: string): boolean {
  const d = /^\S+ \S+?(?:\.|—)/.exec(text)?.[0];
  return !!d && toc.children.some((c) => c.kind === "element" && c.children[0]?.kind === "element" && flatText(c.children[0].children).startsWith(d));
}

const LEVEL_NAMES = new Set(["subsection", "paragraph", "subparagraph", "clause", "subclause", "item", "subitem", "subsubitem"]);

/** Elements whose own text the marks are applied to. */
const MARKED = new Set(["content", "chapeau", "continuation", "p"]);

const ACTIONS: [RegExp, string][] = [
  [/\b(?:is|are) (?:further )?amended to read as follows\b/y, "substitute"],
  [/\b(?:is|are) (?:further )?amended\b/y, "amend"],
  [/\b(?:is|are) repealed\b/y, "repeal"],
  [/\bstriking(?: out)?\b|\bstrike(?: out)?\b/y, "delete"],
  [/\binserting\b|\binsert\b/y, "insert"],
  [/\badding\b|\badd\b/y, "add"],
  [/\bredesignating\b|\bredesignate\b/y, "redesignate"],
];

/** `26 U.S.C. 104(a)(2)`, `Public Law 115–123`, `Pub. L. 118–1`. */
const CITATION_RE = /\b(\d+) U\.S\.C\. (\d+[A-Za-z]*(?:[–-]\d+[A-Za-z]*)?)((?:\([A-Za-z0-9]+\))*)|\b(?:Public Law|Pub\. L\.) (\d+)[–-](\d+)\b/g;

/** Mark amending actions, quoted text, short titles and citations in the bill's own text. */
export function markBill(root: XElement) {
  const walk = (e: XElement) => {
    if (e.name === "quotedContent") return;
    if (MARKED.has(e.name)) e.children = provisos(markLine(e.children, instructionLike(e)));
    e.children.forEach((c) => c.kind === "element" && walk(c));
  };
  walk(root);
}

const isProvided = (n: XNode) => n.kind === "element" && n.name === "i" && /^\s*Provided\b/.test(flatText(n.children));

/** `*Provided*, That …`: each proviso runs from its italic word to the next one, or to the end of the line. */
function provisos(nodes: XNode[]): XNode[] {
  const first = nodes.findIndex(isProvided);
  if (first < 0) return nodes;
  const out = nodes.slice(0, first);
  let current: XElement | null = null;
  for (const n of nodes.slice(first)) {
    if (isProvided(n) || !current) {
      current = el("proviso", {}, []);
      out.push(current);
    }
    current.children.push(n);
  }
  return out;
}

/** Text of an element's own line, outside nested elements' quoted blocks. */
function flatText(nodes: readonly XNode[]): string {
  return nodes.map((n) => (n.kind === "text" ? n.text : n.name === "quotedContent" ? "" : flatText(n.children))).join("");
}

const INSTRUCTION_RE = /\b(?:amended|striking|strike|inserting|insert|adding|add|redesignating|redesignate|repealed)\b/;
const instructionLike = (e: XElement) => INSTRUCTION_RE.test(flatText(e.children));

function markLine(nodes: XNode[], instruction: boolean): XNode[] {
  const out: XNode[] = [];
  for (const n of nodes) {
    if (n.kind !== "text") {
      out.push(n);
      continue;
    }
    out.push(...markText(n, instruction, out));
  }
  return out;
}

interface Mark {
  start: number;
  end: number;
  make: (inner: XText) => XElement;
}

function markText(t: XText, instruction: boolean, before: readonly XNode[]): XNode[] {
  const s = t.text;
  const marks: Mark[] = [];
  for (const m of s.matchAll(CITATION_RE)) {
    const i = m.index ?? 0;
    const href = m[1]
      ? `/us/usc/t${m[1]}/s${m[2]}${[...m[3].matchAll(/\(([A-Za-z0-9]+)\)/g)].map((p) => `/${p[1]}`).join("")}`
      : `/us/pl/${m[4]}/${m[5]}`;
    marks.push({ start: i, end: i + m[0].length, make: (inner) => el("ref", { href }, [inner]) });
  }
  // Quoted text: “…” on one line. A short title after `cited as`; in an instruction, quoted text.
  for (const m of s.matchAll(/“([^“”]+)”/g)) {
    const i = (m.index ?? 0) + 1;
    const lead = flatText(before) + s.slice(0, i - 1);
    if (/cited as (?:the )?$/.test(lead)) marks.push({ start: i, end: i + m[1].length, make: (inner) => el("shortTitle", { role: "act" }, [inner]) });
    else if (instruction) marks.push({ start: i, end: i + m[1].length, make: (inner) => el("quotedText", {}, [inner]) });
  }
  if (instruction) {
    const inQuote = (i: number) => marks.some((k) => k.start <= i && i < k.end);
    for (let i = 0; i < s.length; i++) {
      if (i > 0 && /\w/.test(s[i - 1])) continue;
      if (inQuote(i)) continue;
      for (const [re, type] of ACTIONS) {
        re.lastIndex = i;
        const m = re.exec(s);
        if (m) {
          marks.push({ start: i, end: i + m[0].length, make: (inner) => el("amendingAction", { type }, [inner]) });
          i += m[0].length - 1;
          break;
        }
      }
    }
  }
  if (!marks.length) return [t];
  marks.sort((a, b) => a.start - b.start);
  const out: XNode[] = [];
  let at = 0;
  for (const k of marks) {
    if (k.start < at) continue; // overlapping marks: the first wins
    if (k.start > at) out.push(sliceText(t, at, k.start));
    out.push(k.make(sliceText(t, k.start, k.end)));
    at = k.end;
  }
  if (at < s.length) out.push(sliceText(t, at, s.length));
  return out;
}

/** Code units [a, b) of a text node as a text node of its own, with its input ranges. */
export function sliceText(t: XText, a: number, b: number): XText {
  const pieces: Span[] = [];
  let k = 0;
  for (const [s, e] of piecesOf(t)) {
    const len = e - s;
    const lo = Math.max(a, k);
    const hi = Math.min(b, k + len);
    if (lo < hi) pieces.push([s + (lo - k), s + (hi - k)]);
    k += len;
  }
  return txt(t.text.slice(a, b), [pieces[0][0], pieces[pieces.length - 1][1]], pieces);
}

/** The bill's sections in document order, through every hierarchical level, outside quoted blocks. */
export function billSections(root: XElement): XElement[] {
  const out: XElement[] = [];
  const walk = (e: XElement) => {
    for (const c of e.children) {
      if (c.kind !== "element") continue;
      if (c.name === "section") out.push(c);
      else if (c.name !== "quotedContent" && !LEVEL_NAMES.has(c.name)) walk(c);
    }
  };
  walk(root);
  return out;
}

export const isBillRoot = (e: XElement | undefined): boolean => !!e && (e.name === "bill" || e.name === "resolution" || e.name === "amendment");

/** A whole USLM 2 document for a bill or resolution: the root with a `meta` block. Its text is not the typed text's. */
export function serializeBillDocument(root: XElement, info: BillInfo): string {
  const kinds: Record<string, string> = { hr: "House Bill", s: "Senate Bill", hres: "House Simple Resolution", sres: "Senate Simple Resolution", hjres: "House Joint Resolution", sjres: "Senate Joint Resolution", hconres: "House Concurrent Resolution", sconres: "Senate Concurrent Resolution" };
  const meta = el("meta", {}, [
    el("dc:type", {}, [txt(kinds[info.type ?? ""] ?? (info.kind === "resolution" ? "Resolution" : "Bill"), [0, 0])]),
    ...(info.number ? [el("docNumber", {}, [txt(info.number, [0, 0])])] : []),
    ...(info.congress ? [el("congress", {}, [txt(info.congress, [0, 0])])] : []),
    ...(info.session ? [el("session", {}, [txt(info.session, [0, 0])])] : []),
  ]);
  const doc = el(root.name, { xmlns: USLM_NS, ...root.attrs, identifier: info.identifier }, [meta, ...root.children]);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serializeNode(doc)}\n`;
}

/** Whether a section carries an amending instruction or a quoted block. */
export function hasAmendment(section: XElement): boolean {
  const walk = (n: XNode): boolean => n.kind === "element" && (n.name === "amendingAction" || n.name === "quotedContent" || n.children.some(walk));
  return walk(section);
}

/** Whether a text node lies outside every section of the bill. */
export function outsideSections(root: XElement, t: XText): boolean {
  const inside = (n: XNode, under: boolean): boolean | null => {
    if (n === t) return under;
    if (n.kind !== "element") return null;
    for (const c of n.children) {
      const r = inside(c, under || n.name === "section");
      if (r !== null) return r;
    }
    return null;
  };
  return inside(root, false) === false;
}

interface BillFinding extends Diagnostic {
  fixes?: { label: string; from: number; to: number; insert: string }[];
}

const childEl = (e: XElement, name: string) => e.children.find((c): c is XElement => c.kind === "element" && c.name === name);
const textsOf = (n: XNode, out: XText[] = []): XText[] => {
  if (n.kind === "text") out.push(n);
  else for (const c of n.children) textsOf(c, out);
  return out;
};
const spanOf = (e: XElement): Span => {
  const t = textsOf(e);
  return t.length ? [t[0].span[0], t[t.length - 1].span[1]] : [0, 0];
};
const normal = (s: string) => s.replace(/[\s.—]+$/g, "").replace(/\s+/g, " ").toLowerCase();

/** Checks of a bill's own form: section numbers, headings, the table of contents, the enacting clause and the long title. */
export function billChecks(root: XElement): BillFinding[] {
  const out: BillFinding[] = [];
  const sections = billSections(root);

  // Section numbers: unassigned, repeated, out of order, skipped.
  const seen = new Map<string, XElement>();
  let previous: { n: number; parent: XElement | null } | null = null;
  const parentOf = new Map<XElement, XElement>();
  const index = (e: XElement) => e.children.forEach((c) => c.kind === "element" && (parentOf.set(c, e), index(c)));
  index(root);
  for (const s of sections) {
    const num = childEl(s, "num");
    if (!num) continue;
    const value = num.attrs.value;
    if (!value) {
      out.push({ severity: "info", code: "section-unnumbered", message: "This section has no number yet", span: spanOf(num) });
      continue;
    }
    if (seen.has(value)) out.push({ severity: "error", code: "duplicate-section", message: `A second section ${value} in this bill`, span: spanOf(num) });
    seen.set(value, s);
    const n = Number.parseInt(value, 10);
    if (Number.isNaN(n)) continue;
    const parent = parentOf.get(s) ?? null;
    if (previous) {
      if (n < previous.n) out.push({ severity: "warning", code: "section-order", message: `Section ${value} follows section ${previous.n}`, span: spanOf(num) });
      else if (n > previous.n + 1 && parent === previous.parent && /^\d+$/.test(value))
        out.push({ severity: "info", code: "section-gap", message: `Section ${value} follows section ${previous.n}; no section between them`, span: spanOf(num) });
    }
    previous = { n, parent };
  }

  // Headings: either every section has one or none does.
  const headed = sections.filter((s) => childEl(s, "heading"));
  if (headed.length && headed.length < sections.length) {
    for (const s of sections)
      if (!childEl(s, "heading") && childEl(s, "num"))
        out.push({ severity: "info", code: "section-heading", message: "Other sections of this bill have a heading; this one has none", span: spanOf(childEl(s, "num")!) });
  }

  // The table of contents against the sections and units it lists.
  const tocs: XElement[] = [];
  const findTocs = (e: XElement) => e.children.forEach((c) => c.kind === "element" && c.name !== "quotedContent" && (c.name === "toc" ? tocs.push(c) : findTocs(c)));
  findTocs(root);
  const bySection = new Map(sections.map((s) => [childEl(s, "num")?.attrs.value ?? "", s]));
  for (const toc of tocs) {
    const listedNums = new Set<string>();
    for (const item of toc.children) {
      if (item.kind !== "element" || item.attrs.role !== "section") continue;
      const text = flatText(item.children);
      const m = /^Sec\. (\d+[A-Za-z]*(?:–\d+[A-Za-z]*)?|__)\. ?(.*)$/.exec(text);
      if (!m) continue;
      listedNums.add(m[1]);
      const s = bySection.get(m[1]);
      if (!s) {
        if (m[1] !== "__") out.push({ severity: "warning", code: "toc-mismatch", message: `The table of contents lists section ${m[1]}; the bill has no such section`, span: spanOf(item) });
        continue;
      }
      const heading = childEl(s, "heading");
      if (heading && m[2] && normal(flatText(heading.children)) !== normal(m[2]))
        out.push({ severity: "warning", code: "toc-mismatch", message: `The table of contents reads “${m[2].replace(/\.$/, "")}”; section ${m[1]}’s heading reads “${flatText(heading.children).trim()}”`, span: spanOf(item) });
    }
    for (const s of sections) {
      const v = childEl(s, "num")?.attrs.value;
      if (v && !listedNums.has(v)) out.push({ severity: "warning", code: "toc-mismatch", message: `Section ${v} is not in the table of contents`, span: spanOf(childEl(s, "num")!) });
    }
  }

  // The enacting clause and the long title.
  const formula = findFirst(root, "enactingFormula");
  if (root.name === "bill" && formula) {
    const t = textsOf(formula)[0];
    const standard = "Be it enacted by the Senate and House of Representatives of the United States of America in Congress assembled,";
    if (t && t.text.trim() !== standard && !t.text.startsWith(standard))
      out.push({
        severity: "info",
        code: "enacting-clause",
        message: "The enacting clause differs from 1 U.S.C. 101’s wording",
        span: t.span,
        fixes: t.pieces ? undefined : [{ label: "Use 1 U.S.C. 101’s wording", from: t.span[0], to: t.span[1], insert: standard }],
      });
  }
  const official = findFirst(root, "officialTitle");
  if (official) {
    const text = flatText(official.children).trim();
    if (text && !/^(?:To|Making|Providing|Authorizing|Expressing|Recognizing|Supporting|Designating|Honoring|Condemning|Commemorating|Proposing|Amending|Relating|Requesting|Congratulating|Calling|Affirming|Directing|Disapproving|Electing|Establishing|Raising|Permitting|Celebrating|Encouraging|Reaffirming|Acknowledging|Urging)\b/.test(text))
      out.push({ severity: "info", code: "official-title", message: "A long title usually begins “To” and a verb", span: spanOf(official) });
    if (text && !/\.$/.test(text) && root.name === "bill") out.push({ severity: "info", code: "official-title", message: "A bill’s long title ends with a period", span: spanOf(official) });
  }

  // A quoted block closes with ” and the instruction's own punctuation: ”. or ”; or ”; and.
  const blocks = (e: XElement) => {
    e.children.forEach((c, k) => {
      if (c.kind !== "element") return;
      if (c.name !== "quotedContent") return blocks(c);
      const next = e.children[k + 1];
      const after = next?.kind === "element" && next.attrs.role === "after-quoted-block" ? flatText(next.children) : "";
      const last = textsOf(c).at(-1);
      if (!last || !last.text.endsWith("”")) return;
      if (!/^[.;,:]/.test(after))
        out.push({ severity: "warning", code: "quote-punctuation", message: "Nothing follows the closing ” of this quoted block; an instruction ends “”.”, or “”;” within a list", span: [last.span[1] - 1, last.span[1]] });
    });
  };
  blocks(root);
  return out;
}

function findFirst(e: XElement, name: string): XElement | null {
  for (const c of e.children) {
    if (c.kind !== "element") continue;
    if (c.name === name) return c;
    if (c.name === "quotedContent") continue;
    const r = findFirst(c, name);
    if (r) return r;
  }
  return null;
}
