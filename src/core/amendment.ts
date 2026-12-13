/**
 * Typed text of an amendment → USLM 2 `amendment`.
 *
 * An amendment is typed as it prints:
 *
 *   AMENDMENT TO H.R. 2347                         amendPreface: docTitle (also AMENDMENT IN THE NATURE
 *                                                  OF A SUBSTITUTE TO …, AMENDMENT TO THE AMENDMENT …)
 *   OFFERED BY MS. SPONSOR OF OHIO                 amendPreface: p (any line before the first instruction)
 *   Page 2, line 6, strike “X” and insert “Y”.     amendMain: amendmentInstruction
 *   At the end of section 2, add the following:    an instruction whose inserted text follows
 *   (c) New text.                                  amendmentContent: the lines up to the next instruction,
 *                                                  read as bill text (sections, titles, or provisions)
 *   Amend the title so as to read: “A bill to …”.  officialTitleAmendment
 *
 * A Senate amendment begins `SA 1234. Mr. … as follows:`; its instructions begin `On page 2, line 6, …`.
 * An instruction line begins with `Page`, `On page`, `At the end of`, `At the appropriate place`,
 * `After`, `Before`, `In`, `Strike`, `Insert`, `Add`, `Redesignate` or `Amend`.
 *
 * The places an instruction names are read into `AmendmentInfo.instructions`, for the checks in
 * `amendmentChecks`: by page and line against a print of the bill (`PrintLines`), by structure against
 * the bill's typed text.
 */

import { BILL_SECTION_RE, type ParseOptions, type ParseResult, type ProvisionInfo, parse } from "./parse.js";
import { DC_NS, UNIT_RE, markBill, parseBill, sliceText } from "./bill.js";
import { newFootnoteTable, parseInline } from "./inline.js";
import { serializeNode } from "./serialize.js";
import { type Diagnostic, type Span, type Token, type XElement, type XNode, USLM_NS, el, txt } from "./tree.js";
import type { Level } from "./designators.js";
import { type PrintLines, normalizePrint, textFrom } from "./printlines.js";

export interface Place {
  page: number;
  line: number;
}

export interface InstructionInfo {
  /** The instruction's line in the typed text. */
  span: Span;
  text: string;
  /** Page and line the instruction starts at, and where `and all that follows through` ends. */
  at?: Place;
  through?: Place;
  /** `strike “X”`: the quoted words, as typed, with the span of the words. */
  strike?: { text: string; span: Span };
  /** `the first place it appears` and the like. */
  occurrence?: string;
  /** Structural places: `section 5`, `title I`, `subsection (b) of section 3`. */
  structure: { unit: string; designator: string; span: Span }[];
  /** `strike all after the enacting clause`: an amendment in the nature of a substitute. */
  substitute?: boolean;
}

export interface AmendmentInfo {
  /** The measure the amendment is to, `H.R. 2347`, and its identifier. */
  target?: string;
  targetIdentifier?: string;
  degree: "first" | "second";
  chamber?: "house" | "senate";
  number?: string;
  instructions: InstructionInfo[];
  /** The title amendment's own text, when there is one. */
  titleAmendment?: { text: string; span: Span };
}

export interface AmendmentParseResult extends ParseResult {
  amendment: AmendmentInfo;
}

const HEADING_RE = /^AMENDMENT (?:IN THE NATURE OF A SUBSTITUTE )?TO (?:THE AMENDMENT (?:IN THE NATURE OF A SUBSTITUTE )?)?(?:OFFERED BY .*|(H\. ?R\. |S\. |H\. ?RES\. |S\. ?RES\. |H\. ?J\. ?RES\. |S\. ?J\. ?RES\. |H\. ?CON\. ?RES\. |S\. ?CON\. ?RES\. )(\d+)\b.*)$/;
const SENATE_RE = /^SA (\d+)\. /;
export const INSTRUCTION_RE = /^(?:On page|Page|At the end of|At the appropriate place|After|Before|In (?:section|title|subsection|paragraph|division|subtitle|the)|Strike|Insert|Add|Redesignate|Amend the title|Beginning on page)\b/;
export const TITLE_AMENDMENT_RE = /^Amend the title\b/;
const PLACE_RE = /\b[Pp]age (\d+), (?:beginning (?:on|in) )?line (\d+)/y;
const THROUGH_RE = /\bthrough (?:page (\d+), )?line (\d+)/;
const STRIKE_RE = /\bstrike “([^”]*)”/;
const OCCURRENCE_RE = /\b(?:the (?:first|second|third|last) place (?:it|such term) appears|each place (?:it|such term) appears)\b/;
const STRUCTURE_RE = /\b(division|title|subtitle|part|chapter|section|subsection|paragraph|subparagraph|clause) ((?:\(?[A-Za-z0-9]+\)?)(?:\([A-Za-z0-9]+\))*)/g;
const LEVEL_WORDS: Record<string, Level> = {
  subsection: "subsection",
  paragraph: "paragraph",
  subparagraph: "subparagraph",
  clause: "clause",
  subclause: "subclause",
  item: "item",
};
const TYPES: Record<string, string> = { "H.R.": "hr", "S.": "s", "H.RES.": "hres", "S.RES.": "sres", "H.J.RES.": "hjres", "S.J.RES.": "sjres", "H.CON.RES.": "hconres", "S.CON.RES.": "sconres" };

export function parseAmendment(input: string, options: ParseOptions = {}): AmendmentParseResult {
  const tokens: Token[] = [];
  const diagnostics: Diagnostic[] = [];
  const provisions: ProvisionInfo[] = [];
  const footnotes = newFootnoteTable();
  const inline = (text: string, at: number): XNode[] => parseInline(text, at, tokens, footnotes);

  const lines: Span[] = [];
  const breaks: Span[] = [];
  {
    let start = 0;
    for (const m of input.matchAll(/\r\n|\n|\r/g)) {
      const i = m.index ?? 0;
      lines.push([start, i]);
      breaks.push([i, i + m[0].length]);
      start = i + m[0].length;
    }
    lines.push([start, input.length]);
  }
  const lineText = (k: number) => {
    const raw = input.slice(lines[k][0], lines[k][1]);
    const ind = /^[ \t]*/.exec(raw)![0].length;
    return { pos: lines[k][0] + ind, text: raw.slice(ind), ind };
  };

  const info: AmendmentInfo = { degree: "first", instructions: [] };
  const root = el("amendment", { "xmlns:dc": DC_NS }, [el("amendMeta", {})]);
  const preface = el("amendPreface", {});
  const main = el("amendMain", { amendmentInstructionLineNumbering: "off" });
  let titleAmendment: XElement | null = null;
  let current: XElement | null = null; // the open instruction's content
  let phase: "preface" | "body" = "preface";

  const indentToken = (k: number) => {
    const { ind } = lineText(k);
    if (ind) tokens.push({ kind: "indent", span: [lines[k][0], lines[k][0] + ind] });
  };

  for (let k = 0; k < lines.length; k++) {
    const { pos, text } = lineText(k);
    if (k > 0) tokens.push({ kind: "newline", span: breaks[k - 1] });
    if (!text) {
      indentToken(k);
      continue;
    }
    const instruction = INSTRUCTION_RE.test(text);
    if (phase === "preface" && !instruction) {
      indentToken(k);
      let m: RegExpExecArray | null;
      if ((m = HEADING_RE.exec(text))) {
        info.chamber = "house";
        if (/TO THE AMENDMENT/.test(text)) info.degree = "second";
        if (m[1]) {
          info.target = `${m[1].trim()} ${m[2]}`;
          info.targetIdentifier = `/us/bill/${options.title && /^\d+$/.test(options.title) ? options.title : "0"}/${TYPES[m[1].replace(/ /g, "")] ?? "hr"}/${m[2]}`;
        }
        preface.children.push(el("docTitle", {}, inline(text, pos)));
      } else if ((m = SENATE_RE.exec(text))) {
        info.chamber = "senate";
        info.number = m[1];
        const t = /to the (?:bill|resolution|joint resolution|concurrent resolution) ((?:H\. ?R\.|S\.|H\. ?RES\.|S\. ?RES\.|H\. ?J\. ?RES\.|S\. ?J\. ?RES\.) ?\d+)/.exec(text);
        if (t) info.target = t[1];
        if (/to (?:the )?amendment/i.test(text)) info.degree = "second";
        preface.children.push(el("p", {}, inline(text, pos)));
      } else preface.children.push(el("p", {}, inline(text, pos)));
      continue;
    }
    phase = "body";

    if (instruction) {
      indentToken(k);
      const nodes = inline(text, pos);
      // A title amendment comes last: the amendment's other text precedes it in the document.
      if (TITLE_AMENDMENT_RE.test(text) && lines.slice(k + 1).every((_, j) => !lineText(k + 1 + j).text)) {
        titleAmendment = el("officialTitleAmendment", {}, titleParts(nodes));
        info.titleAmendment = { text, span: [pos, pos + text.length] };
        current = null;
        continue;
      }
      current = el("content", {}, nodes);
      main.children.push(el("amendmentInstruction", {}, [current]));
      info.instructions.push(readInstruction(text, pos));
      // Inserted text: the lines after `following:` up to the next instruction.
      if (/following:\s*$/.test(text)) {
        let end = k;
        while (end + 1 < lines.length && !INSTRUCTION_RE.test(lineText(end + 1).text)) end++;
        if (end > k) {
          tokens.push({ kind: "newline", span: breaks[k] });
          const start = lines[k + 1][0];
          const stop = lines[end][1];
          const content = inserted(input.slice(start, stop), start, levelOf(text));
          current.children.push(content);
          k = end;
        }
      }
      continue;
    }
    // Any other line after the first instruction: text of its own instruction.
    indentToken(k);
    main.children.push(el("amendmentInstruction", {}, [(current = el("content", {}, inline(text, pos)))]));
  }

  /** Inserted text, parsed as bill text with no identifiers. */
  function inserted(text: string, at: number, level?: Level): XElement {
    const first = text.replace(/^[ \t]+/, "");
    const shift = (s: Span): Span => [s[0] + at, s[1] + at];
    const move = (n: XNode): void => {
      if (n.kind === "text") {
        (n as { span: Span }).span = shift(n.span);
        if (n.pieces) n.pieces = n.pieces.map(shift);
      } else {
        delete n.attrs.identifier;
        n.children.forEach(move);
      }
    };
    const sub: ParseResult =
      BILL_SECTION_RE.test(first) || UNIT_RE.test(first)
        ? parseBill(text, { kind: "bill" })
        : parse(text, { mode: "bill", quoted: { level } });
    const holder = sub.sections[0];
    const kids =
      holder.name === "bill"
        ? (holder.children.find((c): c is XElement => c.kind === "element" && c.name === "main")?.children ?? [])
        : holder.children;
    kids.forEach(move);
    tokens.push(...sub.tokens.map((t) => ({ kind: t.kind, span: shift(t.span) })));
    diagnostics.push(...sub.diagnostics.map((d) => ({ ...d, span: shift(d.span) })));
    provisions.push(...sub.provisions.map((p) => ({ ...p, line: shift(p.line), quoted: true })));
    return el("amendmentContent", {}, kids);
  }

  if (preface.children.length) root.children.push(preface);
  root.children.push(main);
  if (titleAmendment) root.children.push(titleAmendment);
  markBill(main);
  return { input, sections: [root], tokens, diagnostics, provisions, amendment: info };
}

/** `Amend the title so as to read: “A bill to …”.`: the words inside the outer quotation marks are the officialTitle. */
function titleParts(nodes: XNode[]): XNode[] {
  if (nodes.length !== 1 || nodes[0].kind !== "text") return nodes;
  const t = nodes[0];
  const a = t.text.indexOf("“");
  const b = t.text.lastIndexOf("”");
  if (a < 0 || b <= a + 1 || !/read:?\s*$/.test(t.text.slice(0, a))) return nodes;
  return [sliceText(t, 0, a + 1), el("officialTitle", {}, [sliceText(t, a + 1, b)]), sliceText(t, b, t.text.length)];
}

/** The level an instruction places its inserted provisions at: `after subsection (b)` → subsection. */
function levelOf(text: string): Level | undefined {
  const m = /\b(?:after|before|end of|redesignate|add the following new|insert the following new) (subsection|paragraph|subparagraph|clause|subclause|item)\b/i.exec(text);
  if (m) return LEVEL_WORDS[m[1].toLowerCase()];
  // `At the end of section 2, add`: a subsection.
  if (/\bend of section\b/i.test(text)) return "subsection";
  if (/\bend of subsection\b/i.test(text)) return "paragraph";
  if (/\bend of paragraph\b/i.test(text)) return "subparagraph";
  return undefined;
}

export function readInstruction(text: string, pos: number): InstructionInfo {
  const out: InstructionInfo = { span: [pos, pos + text.length], text, structure: [] };
  const lead = /^(?:On |Beginning on )?/.exec(text)![0].length;
  PLACE_RE.lastIndex = lead;
  const m = PLACE_RE.exec(text) ?? (() => {
    PLACE_RE.lastIndex = 0;
    const r = /\b[Pp]age (\d+), (?:beginning (?:on|in) )?line (\d+)/.exec(text);
    return r && r.index < 20 ? r : null;
  })();
  if (m) out.at = { page: Number(m[1]), line: Number(m[2]) };
  const t = THROUGH_RE.exec(text);
  if (t && out.at) out.through = { page: t[1] ? Number(t[1]) : out.at.page, line: Number(t[2]) };
  const s = STRIKE_RE.exec(text);
  if (s) out.strike = { text: s[1], span: [pos + s.index + s[0].indexOf("“") + 1, pos + s.index + s[0].length - 1] };
  const o = OCCURRENCE_RE.exec(text);
  if (o) out.occurrence = o[0];
  if (/\bstrike all after the (?:enacting|resolving) clause\b/i.test(text)) out.substitute = true;
  if (!out.at) {
    for (const p of text.matchAll(STRUCTURE_RE)) {
      // A place in the bill, not a citation of another law: stop at `of the … Act`, `of title 18`.
      const after = text.slice((p.index ?? 0) + p[0].length);
      if (/^ of (?:the [A-Z]|title \d|such|that)/.test(after)) break;
      if (/^ (?:U\.S\.C\.|of the Internal)/.test(after)) break;
      out.structure.push({ unit: p[1], designator: p[2], span: [pos + (p.index ?? 0), pos + (p.index ?? 0) + p[0].length] });
    }
  }
  return out;
}

/** A whole USLM 2 document for the amendment, with its `amendMeta`. */
export function serializeAmendmentDocument(root: XElement, info: AmendmentInfo): string {
  const meta = el("amendMeta", {}, [
    el("dc:type", {}, [txt(info.chamber === "senate" ? "Senate Amendment" : "House Amendment", [0, 0])]),
    ...(info.number ? [el("amendmentNumber", {}, [txt(info.number, [0, 0])])] : []),
    el("amendDegree", {}, [txt(info.degree, [0, 0])]),
    el("amendStage", {}, [txt("proposed", [0, 0])]),
  ]);
  const children = root.children.map((c) => (c.kind === "element" && c.name === "amendMeta" ? meta : c));
  const doc = el("amendment", { xmlns: USLM_NS, ...root.attrs }, children);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serializeNode(doc)}\n`;
}

export const isAmendmentRoot = (e: XElement | undefined) => !!e && e.name === "amendment";

/** What an amendment is checked against: a print of the measure it amends, and the measure's typed text. */
export interface AmendmentTarget {
  print?: PrintLines;
  /** The measure's parse, for structural places. */
  measure?: ParseResult;
  /** A name for the print in messages (`H. R. 2347, introduced`). */
  label?: string;
}

let target: AmendmentTarget = {};
/** Sets what amendments are checked against, until it is set again. */
export function setAmendmentTarget(t: AmendmentTarget) {
  target = t;
}
export const amendmentTarget = () => target;

interface Finding extends Diagnostic {
  fixes?: { label: string; from: number; to: number; insert: string }[];
}

const before = (a: Place, b: Place) => a.page < b.page || (a.page === b.page && a.line < b.line);
/** A unit's own designator: `101(a)` → `101`, `(b)` → `b`. */
const DESIGNATOR = (d: string) => (/^\(/.test(d) ? d.replace(/^\(([^)]*)\).*$/, "$1") : d.replace(/\(.*$/, ""));

/** Checks of an amendment's instructions, against `amendmentTarget()` where one is set. */
export function amendmentChecks(root: XElement, info: AmendmentInfo, t: AmendmentTarget = target): Finding[] {
  const out: Finding[] = [];
  const placed = info.instructions.filter((i) => i.at);
  for (let k = 1; k < placed.length; k++) {
    if (before(placed[k].at!, placed[k - 1].at!))
      out.push({ severity: "warning", code: "instruction-order", message: `Page ${placed[k].at!.page}, line ${placed[k].at!.line} comes before page ${placed[k - 1].at!.page}, line ${placed[k - 1].at!.line} in the bill; instructions go in the order of the text they amend`, span: placed[k].span });
  }
  for (const i of placed) {
    if (i.through && !before(i.at!, i.through))
      out.push({ severity: "error", code: "through-before-start", message: `“through page ${i.through.page}, line ${i.through.line}” does not come after page ${i.at!.page}, line ${i.at!.line}`, span: i.span });
  }
  if (info.titleAmendment && /\b(?:striking|strike|inserting|insert)\b/.test(info.titleAmendment.text))
    out.push({ severity: "warning", code: "title-amendment", message: "A title amendment restates the whole title (“Amend the title so as to read: …”) rather than striking and inserting", span: info.titleAmendment.span });

  if (placed.length && !t.print)
    out.push({ severity: "info", code: "no-print", message: "Page and line places are not checked: open the PDF print of the measure this amends (File › Open the measure being amended…)", span: placed[0].span });
  if (t.print) {
    for (const i of placed) {
      const lines = t.print.pages.get(i.at!.page);
      if (!lines?.has(i.at!.line)) {
        out.push({ severity: "error", code: "no-such-line", message: `${t.label ?? "The print"} has no page ${i.at!.page}, line ${i.at!.line}`, span: i.span });
        continue;
      }
      if (i.through && !t.print.pages.get(i.through.page)?.has(i.through.line))
        out.push({ severity: "error", code: "no-such-line", message: `${t.label ?? "The print"} has no page ${i.through.page}, line ${i.through.line}`, span: i.span });
      if (!i.strike) continue;
      const { text, starts } = textFrom(t.print, i.at!.page, i.at!.line);
      const lineEnd = starts[1]?.at ?? text.length;
      const words = normalizePrint(i.strike.text);
      const at: number[] = [];
      for (let k = text.indexOf(words); k >= 0; k = text.indexOf(words, k + 1)) if (k < lineEnd) at.push(k);
      if (!at.length) {
        const elsewhere = text.indexOf(words) >= 0;
        out.push({
          severity: "warning",
          code: "strike-not-found",
          message: `“${i.strike.text}” does not begin on page ${i.at!.page}, line ${i.at!.line}${elsewhere ? "; it begins on a later line" : ""}`,
          span: i.strike.span,
        });
      } else if (at.length > 1 && !i.occurrence)
        out.push({ severity: "warning", code: "strike-ambiguous", message: `“${i.strike.text}” begins ${at.length} times on page ${i.at!.page}, line ${i.at!.line}; say which (“the first place it appears”)`, span: i.strike.span });
    }
  }
  if (t.measure) {
    const units = new Map<string, Set<string>>();
    const walk = (e: XElement) => {
      for (const c of e.children) {
        if (c.kind !== "element" || c.name === "quotedContent" || c.name === "amendmentContent") continue;
        const num = c.children.find((n): n is XElement => n.kind === "element" && n.name === "num");
        if (num?.attrs.value) (units.get(c.name) ?? units.set(c.name, new Set()).get(c.name)!).add(num.attrs.value);
        walk(c);
      }
    };
    for (const s of t.measure.sections) walk(s);
    for (const i of info.instructions) {
      const first = i.structure[0];
      if (!first || !["division", "title", "subtitle", "part", "chapter", "section"].includes(first.unit)) continue;
      if (!units.get(first.unit)?.has(DESIGNATOR(first.designator)))
        out.push({ severity: "warning", code: "no-such-place", message: `${t.label ?? "The measure"} has no ${first.unit} ${first.designator}`, span: first.span });
    }
  }
  return out;
}
