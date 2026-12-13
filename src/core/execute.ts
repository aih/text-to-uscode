/**
 * Executing amending instructions: a bill's instructions against the sections of the US Code
 * they amend, and an amendment's instructions against the measure it amends.
 *
 * Both work on typed text. A target is found in the parse of the text it amends
 * (a section and its designators, a unit and its designator, or a page and line of
 * the measure's print), and an instruction's actions become edits of that text:
 *
 *   striking “X” [and all that follows through “Y”] [OCCURRENCE] [and inserting “Z” | the following: BLOCK]
 *   striking the period at the end and inserting “; and”
 *   inserting “Z” after|before “X”
 *   inserting after|before subparagraph (D) the following: BLOCK
 *   adding at the end the following: BLOCK
 *   striking subsection (c) [and inserting the following: BLOCK]
 *   redesignating paragraphs (3) and (4) as paragraphs (4) and (5), respectively
 *   is amended to read as follows: BLOCK
 *   is repealed
 *
 * The amendment forms (`strike`, `insert`, `add`, `redesignate`) are read the same way.
 * A quoted block's lines lose the `“` that begins each line and the `”` that closes the
 * last. Each instruction has an `Outcome`; an instruction that cannot be carried out
 * changes nothing and says why.
 */

import { INSTRUCTION_RE, TITLE_AMENDMENT_RE, readInstruction } from "./amendment.js";
import { detectKind } from "./bill.js";
import { isLevel } from "./designators.js";
import { parseMeasure } from "./document.js";
import { parse } from "./parse.js";
import { type PrintLines, normalizePrint, textFrom } from "./printlines.js";
import { type Span, type XElement, type XNode, piecesOf } from "./tree.js";

export interface Outcome {
  /** Where the instruction is in the text that gives it. */
  span: Span;
  ok: boolean;
  /** What was done, or why nothing was. */
  message: string;
  code: "applied" | "no-target" | "not-in-library" | "not-found" | "ambiguous" | "not-read";
  /** The amended text's key (`1/7`, `measure`). */
  target?: string;
}

export interface Amended {
  /** `1/7` for 1 U.S.C. 7; `measure` for the measure an amendment amends. */
  key: string;
  /** `1 U.S.C. 7`, `H.R. 9001`. */
  label: string;
  /** `code` for a section of the Code; the measure's kind otherwise. */
  kind: "code" | "bill" | "resolution";
  title?: string;
  before: string;
  after: string;
}

export interface Execution {
  amended: Amended[];
  outcomes: Outcome[];
}

/**
 * The typed text of a section of the Code: a string, `null` when the section library
 * does not hold it, `undefined` when it has not been looked up.
 */
export type LawSource = (title: string, section: string) => string | null | undefined;

let lawSections: Record<string, string | null> = {};
/** The sections of the Code the checks execute a bill's instructions against, by `title/section`, until set again. */
export function setLaw(sections: Record<string, string | null>) {
  lawSections = sections;
}
/** The sections `setLaw` gave. */
export const lawSource: LawSource = (title, section) => {
  const k = `${title}/${section}`;
  return k in lawSections ? lawSections[k] : undefined;
};

const SEVERITY: Record<Exclude<Outcome["code"], "applied">, ["warning" | "info", string]> = {
  "no-target": ["warning", "no-such-provision"],
  "not-found": ["warning", "strike-not-found"],
  ambiguous: ["warning", "strike-ambiguous"],
  "not-in-library": ["info", "law-not-in-library"],
  "not-read": ["info", "instruction-not-read"],
};

/** An instruction that could not be carried out, as a finding at the instruction. */
export function outcomeFindings(outcomes: readonly Outcome[]): { severity: "warning" | "info"; code: string; message: string; span: Span }[] {
  return outcomes.filter((o) => !o.ok).map((o) => {
    const [severity, code] = SEVERITY[o.code as Exclude<Outcome["code"], "applied">];
    return { severity, code: `${code}`, message: o.message, span: o.span };
  });
}

// ---------------------------------------------------------------------------
// Reading actions

type Occurrence = "first" | "second" | "third" | "fourth" | "last" | "each";

interface Strike {
  text: string;
  through?: string;
  occurrence?: Occurrence;
  /** `the period at the end`, `“and” at the end`: the last place, at the end of the provision. */
  atEnd?: boolean;
}

type Action =
  | { kind: "strike"; strike: Strike; insert?: string }
  | { kind: "insert"; where: "after" | "before"; anchor: Strike; insert: string }
  | { kind: "insertProvision"; where: "after" | "before"; steps: string[]; insert: string }
  | { kind: "add"; insert: string }
  | { kind: "strikeProvision"; steps: string[]; insert?: string }
  | { kind: "redesignate"; pairs: [string[], string][] }
  | { kind: "substitute"; insert: string }
  | { kind: "repeal" };

const LEVEL_WORD = "(?:subsection|paragraph|subparagraph|clause|subclause|item|subitem)s?";
const DESIGNATORS = "\\([A-Za-z0-9]+\\)(?:\\([A-Za-z0-9]+\\))*";
const Q = "“([^”]*)”";
const OCC = "(each place (?:it|such term|such terms|they) appears?|the (first|second|third|fourth|last) place (?:it|such term) appears|at the end)";
const FOLLOWING = "the following(?: new [a-z ]+)?:";

const VERB_RE = /\b(?:by )?(striking|strike|inserting|insert|adding|add|redesignating|redesignate)\b/g;
const STRIKE_RE = new RegExp(
  `^(?:by )?(?:striking|strike) (?:the (period|comma|semicolon) at the end|${Q}(?: and all that follows through ${Q})?)(?: ${OCC})?(?:,? and (?:inserting|insert) (?:${Q}|(${FOLLOWING})))?`,
);
const STRIKE_PROVISION_RE = new RegExp(`^(?:by )?(?:striking|strike) (${LEVEL_WORD}) (${DESIGNATORS})(?:,? and (?:inserting|insert) (${FOLLOWING}))?`);
/** `strike section 102`: the place the instruction names, struck whole. */
const STRIKE_PLACE_RE = new RegExp(`^(?:by )?(?:striking|strike) (?:division|title|subtitle|part|subpart|chapter|subchapter|section) [\\w.–-]+(?:\\([A-Za-z0-9]+\\))*(?:,? and (?:inserting|insert) (${FOLLOWING}))?`);
const INSERT_RE = new RegExp(`^(?:by )?(?:inserting|insert) ${Q} (after|before) ${Q}(?: ${OCC})?`);
const INSERT_PROVISION_RE = new RegExp(`^(?:by )?(?:inserting|insert) (after|before) (${LEVEL_WORD}) (${DESIGNATORS}),? ${FOLLOWING}`);
const ADD_RE = new RegExp(`^(?:by )?(?:adding|add)(?: at the end)? ${FOLLOWING}`);
const REDESIGNATE_RE = new RegExp(
  `^(?:by )?(?:redesignating|redesignate) (?:${LEVEL_WORD}) ((?:${DESIGNATORS})(?:,? (?:and )?(?:${DESIGNATORS}))*) as (?:${LEVEL_WORD}) ((?:${DESIGNATORS})(?:,? (?:and )?(?:${DESIGNATORS}))*)`,
);
const PUNCTUATION: Record<string, string> = { period: ".", comma: ",", semicolon: ";" };

/** `(a)(2)` → `["a", "2"]`. */
const designators = (s: string) => [...s.matchAll(/\(([A-Za-z0-9]+)\)/g)].map((m) => m[1]);
const listOf = (s: string) => [...s.matchAll(new RegExp(DESIGNATORS, "g"))].map((m) => designators(m[0]));

function occurrence(m: string | undefined, ord: string | undefined): { occurrence?: Occurrence; atEnd?: boolean } {
  if (!m) return {};
  if (m === "at the end") return { occurrence: "last", atEnd: true };
  if (m.startsWith("each")) return { occurrence: "each" };
  return { occurrence: ord as Occurrence };
}

/**
 * The actions in an instruction's text. `blocks` are the quoted blocks (or inserted
 * text) the instruction introduces, taken in order by the actions that end `following:`.
 */
function readActions(line: string, blocks: string[]): { actions: Action[]; unread: boolean } {
  const text = line.replace(/^(Strike|Insert|Add|Redesignate)\b/, (v) => v.toLowerCase());
  const actions: Action[] = [];
  const take = () => blocks.shift() ?? "";
  let unread = false;
  if (/\bis (?:hereby )?repealed\b/.test(text)) return { actions: [{ kind: "repeal" }], unread };
  if (/\b(?:is|are) (?:further )?amended to read as follows:\s*$|\bto read as follows:\s*$/.test(text)) return { actions: [{ kind: "substitute", insert: take() }], unread };
  // Quoted words are skipped when looking for the next verb.
  const masked = text.replace(/“[^”]*”/g, (q) => "“" + " ".repeat(q.length - 2) + "”");
  VERB_RE.lastIndex = 0;
  let from = 0;
  for (let m = VERB_RE.exec(masked); m; m = VERB_RE.exec(masked)) {
    if (m.index < from) continue;
    const rest = text.slice(m.index);
    let r: RegExpExecArray | null;
    if ((r = STRIKE_PLACE_RE.exec(rest))) {
      actions.push({ kind: "strikeProvision", steps: [], insert: r[1] ? take() : undefined });
    } else if ((r = STRIKE_PROVISION_RE.exec(rest))) {
      actions.push({ kind: "strikeProvision", steps: designators(r[2]), insert: r[3] ? take() : undefined });
    } else if ((r = STRIKE_RE.exec(rest))) {
      const strike: Strike = r[1] ? { text: PUNCTUATION[r[1]], occurrence: "last", atEnd: true } : { text: r[2], through: r[3], ...occurrence(r[4], r[5]) };
      actions.push({ kind: "strike", strike, insert: r[6] !== undefined ? r[6] : r[7] ? take() : undefined });
    } else if ((r = INSERT_PROVISION_RE.exec(rest))) {
      actions.push({ kind: "insertProvision", where: r[1] as "after" | "before", steps: designators(r[3]), insert: take() });
    } else if ((r = INSERT_RE.exec(rest))) {
      actions.push({ kind: "insert", insert: r[1], where: r[2] as "after" | "before", anchor: { text: r[3], ...occurrence(r[4], r[5]) } });
    } else if ((r = ADD_RE.exec(rest))) {
      actions.push({ kind: "add", insert: take() });
    } else if ((r = REDESIGNATE_RE.exec(rest))) {
      const a = listOf(r[1]);
      const b = listOf(r[2]);
      if (a.length !== b.length) unread = true;
      else actions.push({ kind: "redesignate", pairs: a.map((d, i) => [d, b[i][b[i].length - 1]]) });
    } else {
      // `inserting` and `striking` inside a phrase already read, or a form not read.
      if (!/^(?:by )?(?:inserting|insert)\b/.test(rest) || !actions.length) unread = true;
      continue;
    }
    from = m.index + r[0].length;
    VERB_RE.lastIndex = from;
  }
  return { actions, unread: unread && !actions.length };
}

/** A quoted block as lines of the law: the `“` at the start of each line and the closing `”` removed. */
export function unquote(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/).map((l) => l.replace(/^[ \t]+/, ""));
  const out = lines.map((l) => l.replace(/^“/, ""));
  const k = out.length - 1;
  out[k] = out[k].replace(/”[^“”]{0,12}$/, "");
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Finding targets in a parse

const SKIP = new Set(["quotedContent", "sourceCredit", "notes", "note", "amendmentContent", "toc"]);

const kid = (e: XElement, name: string) => e.children.find((c): c is XElement => c.kind === "element" && c.name === name);

/** The text spans of an element, without its source credit and notes. */
function spansOf(e: XElement, out: Span[] = []): Span[] {
  for (const c of e.children) {
    if (c.kind === "text") out.push(...piecesOf(c));
    else if (c.name !== "sourceCredit" && c.name !== "notes") spansOf(c, out);
  }
  return out;
}

const lineStart = (s: string, i: number) => s.lastIndexOf("\n", i - 1) + 1;
const lineEnd = (s: string, i: number) => {
  const k = s.indexOf("\n", i);
  return k < 0 ? s.length : k;
};

/** The lines an element's text is on: from the start of its first line to the end of its last. */
function rangeOf(e: XElement, input: string): [number, number] | null {
  const spans = spansOf(e);
  if (!spans.length) return null;
  const a = Math.min(...spans.map((s) => s[0]));
  const b = Math.max(...spans.map((s) => s[1]));
  return [lineStart(input, a), lineEnd(input, Math.max(a, b - 1))];
}

const numOf = (e: XElement) => kid(e, "num")?.attrs.value;

/** The nearest descendant provision whose designator is `d`, breadth first. */
function findBelow(e: XElement, d: string, names?: (name: string) => boolean): XElement | undefined {
  let level: XElement[] = [e];
  while (level.length) {
    const next: XElement[] = [];
    for (const x of level)
      for (const c of x.children) {
        if (c.kind !== "element" || SKIP.has(c.name)) continue;
        if ((names ? names(c.name) : isLevel(c.name) || c.name === "section") && c !== e && numOf(c) === d) return c;
        next.push(c);
      }
    level = next;
  }
  return undefined;
}

function findPath(start: XElement, steps: string[]): XElement | undefined {
  let e: XElement | undefined = start;
  for (const d of steps) {
    e = e && findBelow(e, d);
    if (!e) return undefined;
  }
  return e;
}

// ---------------------------------------------------------------------------
// Applying an action to a text

interface Place {
  /** The text the action edits. */
  text: string;
  /** The element it applies to in `parse(text)`. */
  element: XElement;
  /** `1 U.S.C. 7(b)` in messages. */
  label: string;
}

type Applied = { ok: true; text: string; message: string } | { ok: false; code: Outcome["code"]; message: string };

function positions(hay: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  for (let k = hay.indexOf(needle); k >= 0; k = hay.indexOf(needle, k + 1)) out.push(k);
  return out;
}

const ORDINAL: Record<string, number> = { first: 0, second: 1, third: 2, fourth: 3 };

/** Where a struck or anchoring phrase is: [from, to) ranges in the text. */
function locate(text: string, range: [number, number], s: Strike, label: string): { at: [number, number][] } | { code: Outcome["code"]; message: string } {
  const body = text.slice(range[0], range[1]);
  let at = positions(body, s.text);
  if (s.atEnd) {
    const end = body.replace(/\s+$/, "").length;
    at = at.filter((k) => k + s.text.length === end || body.slice(k + s.text.length, end).trim() === "");
  }
  if (!at.length) return { code: "not-found", message: `“${s.text}” does not appear${s.atEnd ? " at the end of" : " in"} ${label}` };
  let chosen: number[];
  if (s.occurrence === "each") chosen = at;
  else if (s.occurrence === "last") chosen = [at[at.length - 1]];
  else if (s.occurrence) {
    const k = ORDINAL[s.occurrence];
    if (k >= at.length) return { code: "not-found", message: `“${s.text}” appears ${at.length} time${at.length > 1 ? "s" : ""} in ${label}, not ${at.length + 1}` };
    chosen = [at[k]];
  } else if (at.length > 1) return { code: "ambiguous", message: `“${s.text}” appears ${at.length} times in ${label}; say which (“each place it appears”, “the first place it appears”)` };
  else chosen = at;
  const out: [number, number][] = [];
  for (const k of chosen) {
    let end = k + s.text.length;
    if (s.through) {
      const t = body.indexOf(s.through, end);
      if (t < 0) return { code: "not-found", message: `“${s.through}” does not follow “${s.text}” in ${label}` };
      end = t + s.through.length;
    }
    out.push([range[0] + k, range[0] + end]);
  }
  return { at: out };
}

function edit(text: string, edits: { from: number; to: number; insert: string }[]): string {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

const describe = (a: Action): string => {
  switch (a.kind) {
    case "strike":
      return a.insert === undefined ? `struck “${a.strike.text}”` : a.insert.includes("\n") ? `struck “${a.strike.text}” and inserted ${a.insert.split("\n").length} lines` : `struck “${a.strike.text}” and inserted “${a.insert}”`;
    case "insert":
      return `inserted “${a.insert}” ${a.where} “${a.anchor.text}”`;
    case "insertProvision":
      return `inserted ${a.insert.split("\n").length} line${a.insert.includes("\n") ? "s" : ""} ${a.where} (${a.steps.join(")(")})`;
    case "add":
      return `added ${a.insert.split("\n").length} line${a.insert.includes("\n") ? "s" : ""} at the end`;
    case "strikeProvision":
      if (!a.steps.length) return a.insert === undefined ? "struck" : "replaced";
      return a.insert === undefined ? `struck (${a.steps.join(")(")})` : `replaced (${a.steps.join(")(")})`;
    case "redesignate":
      return `redesignated ${a.pairs.map(([f, t]) => `(${f[f.length - 1]}) as (${t})`).join(", ")}`;
    case "substitute":
      return "replaced the text";
    case "repeal":
      return "repealed";
  }
};

function apply(p: Place, a: Action): Applied {
  const { text, element, label } = p;
  const range = rangeOf(element, text);
  if (!range) return { ok: false, code: "no-target", message: `${label} has no text` };
  const done = (t: string): Applied => ({ ok: true, text: t, message: `${label}: ${describe(a)}` });
  switch (a.kind) {
    case "strike": {
      const r = locate(text, range, a.strike, label);
      if (!("at" in r)) return { ok: false, ...r };
      return done(edit(text, r.at.map(([from, to]) => ({ from, to, insert: a.insert ?? "" }))));
    }
    case "insert": {
      const r = locate(text, range, a.anchor, label);
      if (!("at" in r)) return { ok: false, ...r };
      return done(edit(text, r.at.map(([from, to]) => (a.where === "after" ? { from: to, to, insert: a.insert } : { from, to: from, insert: a.insert }))));
    }
    case "add":
      return done(edit(text, [{ from: range[1], to: range[1], insert: "\n" + a.insert }]));
    case "insertProvision":
    case "strikeProvision": {
      const target = a.steps.length ? findPath(element, a.steps) : element;
      const where = `(${a.steps.join(")(")})`;
      if (!target) return { ok: false, code: "no-target", message: `${label} has no ${where}` };
      const r = rangeOf(target, text)!;
      if (a.kind === "insertProvision")
        return done(edit(text, [a.where === "after" ? { from: r[1], to: r[1], insert: "\n" + a.insert } : { from: r[0], to: r[0], insert: a.insert + "\n" }]));
      if (a.insert !== undefined) return done(edit(text, [{ from: r[0], to: r[1], insert: a.insert }]));
      return done(edit(text, [{ from: r[0], to: Math.min(text.length, r[1] + 1), insert: "" }]));
    }
    case "redesignate": {
      const edits: { from: number; to: number; insert: string }[] = [];
      for (const [from, to] of a.pairs) {
        const target = findPath(element, from);
        if (!target) return { ok: false, code: "no-target", message: `${label} has no (${from.join(")(")})` };
        const num = kid(target, "num");
        const span = num && spansOf(num)[0];
        const d = from[from.length - 1];
        const k = span ? text.indexOf(`(${d})`, span[0]) : -1;
        if (!span || k < 0 || k > span[1]) return { ok: false, code: "no-target", message: `${label}: the designator (${d}) is not where it was expected` };
        edits.push({ from: k + 1, to: k + 1 + d.length, insert: to });
      }
      return done(edit(text, edits));
    }
    case "substitute":
      return done(edit(text, [{ from: range[0], to: range[1], insert: a.insert }]));
    case "repeal": {
      const num = numOf(element);
      return done(edit(text, [{ from: range[0], to: range[1], insert: element.name === "section" ? `§ ${num}. Repealed.` : `(${num}) Repealed.` }]));
    }
  }
}

// ---------------------------------------------------------------------------
// A bill's instructions against the Code

/** `26 U.S.C. 104(a)(2)`, or `section 7(b) of title 1, United States Code`. */
const USC_RE = /\b(\d+[a-z]?) U\.S\.C\. (\d[\w–-]*?)((?:\([A-Za-z0-9]+\))*)(?=[\s,;:.)]|$)/;
const TITLE_RE = /\b[Ss]ection (\d[\w–-]*?)((?:\([A-Za-z0-9]+\))*) of title (\d+[a-z]?), United States Code\b/;
const AMENDED_RE = /\b(?:is|are) (?:hereby )?(?:further )?(?:amended|repealed)\b/;
const IN_RE = new RegExp(`(?:^|[\\s,—])(?:in|of) (${LEVEL_WORD}) (${DESIGNATORS})`, "g");

interface LawTarget {
  title: string;
  section: string;
  steps: string[];
}

/** The section of the Code an instruction line names as the one it amends. */
function lawTarget(text: string): LawTarget | undefined {
  const head = text.split(AMENDED_RE)[0];
  if (head === text) return undefined;
  const m = USC_RE.exec(head);
  if (m) return { title: m[1], section: m[2], steps: designators(m[3]) };
  const t = TITLE_RE.exec(head);
  if (t) return { title: t[3], section: t[1], steps: designators(t[2]) };
  return undefined;
}

/** Narrows a target by `in subparagraph (A)` before the instruction's first verb. */
function narrowed(text: string, steps: string[]): string[] {
  const masked = text.replace(/“[^”]*”/g, (q) => "“" + " ".repeat(q.length - 2) + "”");
  VERB_RE.lastIndex = 0;
  const v = VERB_RE.exec(masked);
  const head = masked.slice(0, v ? v.index : masked.length);
  let out = steps;
  IN_RE.lastIndex = 0;
  for (const m of head.matchAll(IN_RE)) {
    const level = m[1].replace(/s$/, "");
    const depth = ["subsection", "paragraph", "subparagraph", "clause", "subclause", "item", "subitem"].indexOf(level) + 1;
    const ds = designators(m[2]);
    out = [...out.slice(0, Math.max(0, Math.min(out.length, depth - 1))), ...ds];
  }
  return out;
}

const PROVISION = (name: string) => isLevel(name) || name === "section";

/** An element's own text: its text nodes outside its designator and heading, the provisions under it and quoted blocks. */
function ownText(e: XElement): { text: string; start: number; blocks: XElement[] } {
  let text = "";
  let start = -1;
  const blocks: XElement[] = [];
  const walk = (n: XNode) => {
    if (n.kind === "text") {
      if (start < 0) start = n.span[0];
      text += n.text;
      return;
    }
    if (n.name === "quotedContent") {
      blocks.push(n);
      return;
    }
    if (n !== e && PROVISION(n.name)) return;
    if (n.name === "inline" && n.attrs.role === "after-quoted-block") return;
    // The provision's own designator and heading are not part of the instruction.
    if ((n.name === "num" || n.name === "heading") && e.children.includes(n)) return;
    n.children.forEach(walk);
  };
  walk(e);
  return { text, start, blocks };
}

/** The sections of the Code a measure's instructions amend, as `[title, section]`. */
export function lawCitations(input: string): [string, string][] {
  const out = new Map<string, [string, string]>();
  for (const line of input.split(/\r\n|\n|\r/)) {
    if (/^\s*“/.test(line)) continue;
    const t = lawTarget(line);
    if (t) out.set(`${t.title}/${t.section}`, [t.title, t.section]);
  }
  return [...out.values()];
}

/** Carries out a bill's instructions on the sections of the Code that `law` gives. */
export function executeBill(input: string, law: LawSource): Execution {
  const kind = detectKind(input);
  const result = parseMeasure(input, kind === "code" || kind === "amendment" ? "bill" : kind);
  const texts = new Map<string, { before: string; after: string; title: string }>();
  const outcomes: Outcome[] = [];
  const raw = (q: XElement) => {
    const spans = spansOf(q);
    if (!spans.length) return "";
    const a = Math.min(...spans.map((s) => s[0]));
    const b = Math.max(...spans.map((s) => s[1]));
    return unquote(input.slice(lineStart(input, a), b));
  };

  const walk = (e: XElement, ctx: LawTarget | undefined) => {
    if (e.name === "quotedContent") return;
    let here = ctx;
    if (PROVISION(e.name)) {
      const own = ownText(e);
      const named = lawTarget(own.text);
      if (named) here = named;
      if (here) {
        const steps = narrowed(own.text, here.steps);
        const read = readActions(own.text, own.blocks.map(raw));
        const span: Span = [own.start, own.start + own.text.length];
        if (read.actions.length || read.unread) run({ ...here, steps }, read.actions, read.unread, span);
        // Lines under a chapeau (`is amended—`) take the narrowed target.
        here = { ...here, steps };
      }
    }
    for (const c of e.children) if (c.kind === "element") walk(c, here);
  };

  const run = (t: LawTarget, actions: Action[], unread: boolean, span: Span) => {
    const key = `${t.title}/${t.section}`;
    const label = `${t.title} U.S.C. ${t.section}${t.steps.map((d) => `(${d})`).join("")}`;
    if (unread) {
      outcomes.push({ span, ok: false, code: "not-read", message: `This instruction to ${label} is in a form the editor does not carry out`, target: key });
      return;
    }
    let entry = texts.get(key);
    if (!entry) {
      const text = law(t.title, t.section);
      if (text === undefined) return;
      if (text === null) {
        outcomes.push({ span, ok: false, code: "not-in-library", message: `${t.title} U.S.C. ${t.section} is not in the section library; the instruction is not checked against the law`, target: key });
        return;
      }
      entry = { before: text, after: text, title: t.title };
      texts.set(key, entry);
    }
    for (const a of actions) {
      const parsed = parse(entry.after, { title: t.title });
      const section = parsed.sections.find((s) => numOf(s) === t.section) ?? parsed.sections[0];
      const element = section && (t.steps.length ? findPath(section, t.steps) : section);
      if (!element) {
        outcomes.push({ span, ok: false, code: "no-target", message: `${t.title} U.S.C. ${t.section} has no ${t.steps.map((d) => `(${d})`).join("")}`, target: key });
        return;
      }
      const r = apply({ text: entry.after, element, label }, a);
      if (!r.ok) {
        outcomes.push({ span, ok: false, code: r.code, message: r.message, target: key });
        return;
      }
      entry.after = r.text;
      outcomes.push({ span, ok: true, code: "applied", message: r.message, target: key });
    }
  };

  walk(result.sections[0], undefined);
  const amended = [...texts].map(([key, v]): Amended => {
    const [title, section] = key.split("/");
    return { key, label: `${title} U.S.C. ${section}`, kind: "code", title: v.title, before: v.before, after: v.after };
  });
  return { amended, outcomes };
}

// ---------------------------------------------------------------------------
// An amendment's instructions against the measure

const UNIT_NAMES = new Set(["division", "title", "subtitle", "part", "subpart", "chapter", "subchapter"]);

/** The element a structural place names: `section 101(a)`, `title I`, `subsection (b) of section 3`. */
function measurePlace(root: XElement, structure: { unit: string; designator: string }[]): XElement | undefined {
  // Outermost first: `subsection (b) of section 3` is written innermost first.
  const order = [...structure].sort((a, b) => rank(a.unit) - rank(b.unit));
  let e: XElement | undefined = root;
  for (const s of order) {
    if (!e) return undefined;
    const d = s.designator;
    if (UNIT_NAMES.has(s.unit) || s.unit === "section") {
      const own = d.replace(/\(.*$/, "").replace(/^\((.*)\)$/, "$1");
      e = findBelow(e, own, (n) => n === s.unit);
      const rest = designators(d.slice(d.indexOf("(") >= 0 && !d.startsWith("(") ? d.indexOf("(") : d.length));
      if (e && rest.length) e = findPath(e, rest);
    } else e = findPath(e, designators(d));
  }
  return e;
}

const RANKS = ["division", "title", "subtitle", "part", "subpart", "chapter", "subchapter", "section", "subsection", "paragraph", "subparagraph", "clause", "subclause", "item", "subitem"];
const rank = (u: string) => RANKS.indexOf(u);

/** Collapses white space and maps a print's quotation marks, keeping each character's offset in the text. */
function normalized(s: string): { text: string; at: number[] } {
  let text = "";
  const at: number[] = [];
  let space = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (/\s/.test(c)) {
      space = true;
      continue;
    }
    if (space && text) {
      text += " ";
      at.push(i);
    }
    space = false;
    text += c;
    at.push(i);
  }
  return { text, at };
}

/** The words of an instruction that gives a page and line, found in the measure's text near what the print shows on that line. */
function byPage(measure: string, print: PrintLines | undefined, page: number, line: number, words: string): { at: number } | { code: Outcome["code"]; message: string } {
  const all = positions(measure, words);
  if (!all.length) return { code: "not-found", message: `“${words}” does not appear in the measure` };
  if (!print) {
    if (all.length === 1) return { at: all[0] };
    return { code: "ambiguous", message: `“${words}” appears ${all.length} times in the measure; open its print to find page ${page}, line ${line}` };
  }
  if (!print.pages.get(page)?.has(line)) return { code: "no-target", message: `The print has no page ${page}, line ${line}` };
  const { text, starts } = textFrom(print, page, line, 2);
  const lineEnd = starts[1]?.at ?? text.length;
  const w = normalizePrint(words);
  const k = text.indexOf(w);
  if (k < 0 || k >= lineEnd) return { code: "not-found", message: `“${words}” does not begin on page ${page}, line ${line}` };
  const before = text.slice(Math.max(0, k - 60), k);
  const after = text.slice(k + w.length, k + w.length + 60);
  const n = normalized(measure);
  const score = (p: number) => {
    const i = n.at.findIndex((x) => x >= p);
    let s = 0;
    for (let j = 1; j <= before.length && i - j >= 0 && n.text[i - j] === before[before.length - j]; j++) s++;
    const e = n.at.findIndex((x) => x >= p + words.length);
    for (let j = 0; j < after.length && e >= 0 && e + j < n.text.length && n.text[e + j] === after[j]; j++) s++;
    return s;
  };
  const scored = all.map((p) => ({ p, s: score(p) })).sort((a, b) => b.s - a.s);
  if (scored.length > 1 && scored[0].s === scored[1].s) return { code: "ambiguous", message: `“${words}” could be any of ${scored.filter((x) => x.s === scored[0].s).length} places in the measure` };
  return { at: scored[0].p };
}

/** Carries out an amendment's instructions on the typed text of the measure it amends. */
export function executeAmendment(input: string, measure: string, print?: PrintLines, label = "The measure"): Execution {
  const outcomes: Outcome[] = [];
  const lines = input.split("\n");
  const kind = detectKind(measure);
  const measureKind = kind === "resolution" ? "resolution" : "bill";
  let after = measure;
  let pos = 0;
  const starts = lines.map((l) => {
    const s = pos;
    pos += l.length + 1;
    return s;
  });
  for (let k = 0; k < lines.length; k++) {
    const raw = lines[k];
    const text = raw.replace(/^[ \t]+/, "");
    if (!INSTRUCTION_RE.test(text)) continue;
    const at = starts[k] + raw.length - text.length;
    const span: Span = [at, at + text.length];
    let block = "";
    if (/following:\s*$/.test(text)) {
      let end = k;
      while (end + 1 < lines.length && !INSTRUCTION_RE.test(lines[end + 1].replace(/^[ \t]+/, ""))) end++;
      block = lines
        .slice(k + 1, end + 1)
        .map((l) => l.replace(/^[ \t]+/, ""))
        .join("\n");
      k = end;
    }
    const fail = (code: Outcome["code"], message: string) => outcomes.push({ span, ok: false, code, message, target: "measure" });
    const result = parseMeasure(after, measureKind);
    const root = result.sections[0];

    if (TITLE_AMENDMENT_RE.test(text)) {
      const m = /“(.*)”/.exec(text);
      const title = findTitle(root);
      const r = title && rangeOf(title, after);
      if (!m || !r) {
        fail("no-target", `${label} has no official title to replace`);
        continue;
      }
      const words = m[1].replace(/^An? (?:bill|Act|joint resolution|concurrent resolution|resolution) (\w)/i, (_x, c: string) => c.toUpperCase());
      after = edit(after, [{ from: r[0], to: r[1], insert: words }]);
      outcomes.push({ span, ok: true, code: "applied", message: `${label}: replaced the official title`, target: "measure" });
      continue;
    }
    const info = readInstruction(text, at);
    if (info.substitute) {
      const formula = findTitle(root, "enactingFormula") ?? findTitle(root, "resolvingClause");
      const r = formula && rangeOf(formula, after);
      if (!r) {
        fail("no-target", `${label} has no enacting clause`);
        continue;
      }
      after = after.slice(0, r[1]) + "\n" + block;
      outcomes.push({ span, ok: true, code: "applied", message: `${label}: replaced all after the enacting clause`, target: "measure" });
      continue;
    }
    const blocks = block ? [block] : [];
    const read = readActions(text, blocks);
    if (!read.actions.length) {
      fail("not-read", "This instruction is in a form the editor does not carry out");
      continue;
    }
    let element: XElement | undefined = root;
    let where = label;
    if (info.at) {
      where = `page ${info.at.page}, line ${info.at.line}`;
      // A page and line: the struck or anchoring words, placed by the print.
      const first = read.actions[0];
      if (read.actions.length > 1 || info.through || (first.kind !== "strike" && first.kind !== "insert")) {
        fail("not-read", "Of the instructions that give a page and line, the editor carries out one strike or insert of quoted words");
        continue;
      }
      const a = first;
      const words = a.kind === "strike" ? a.strike.text : a.anchor.text;
      const found = byPage(after, print, info.at.page, info.at.line, words);
      if (!("at" in found)) {
        fail(found.code, found.message);
        continue;
      }
      const p = found.at;
      const s = a.kind === "strike" ? a.strike : a.anchor;
      const end = s.through ? after.indexOf(s.through, p + words.length) : p + words.length;
      if (end < 0) {
        fail("not-found", `“${s.through}” does not follow “${words}”`);
        continue;
      }
      const to = s.through ? end + s.through.length : end;
      after =
        a.kind === "strike"
          ? edit(after, [{ from: p, to, insert: a.insert ?? "" }])
          : edit(after, [a.where === "after" ? { from: to, to, insert: a.insert } : { from: p, to: p, insert: a.insert }]);
      outcomes.push({ span, ok: true, code: "applied", message: `${label}, ${where}${print ? "" : " (placed by its words: no print open)"}: ${describe(a)}`, target: "measure" });
      continue;
    }
    if (info.structure.length) {
      element = measurePlace(root, info.structure);
      where = info.structure.map((s) => `${s.unit} ${s.designator}`).join(" of ");
      if (!element) {
        fail("no-target", `${label} has no ${where}`);
        continue;
      }
    }
    for (const a of read.actions) {
      const fresh = parseMeasure(after, measureKind).sections[0];
      const target = info.structure.length ? measurePlace(fresh, info.structure) : fresh;
      const r = apply({ text: after, element: target!, label: `${label}, ${where}` }, a);
      if (!r.ok) {
        fail(r.code, r.message);
        break;
      }
      after = r.text;
      outcomes.push({ span, ok: true, code: "applied", message: r.message, target: "measure" });
    }
  }
  return { amended: [{ key: "measure", label, kind: measureKind, before: measure, after }], outcomes };
}

function findTitle(root: XElement, name = "officialTitle"): XElement | undefined {
  for (const c of root.children) {
    if (c.kind !== "element" || SKIP.has(c.name)) continue;
    if (c.name === name) return c;
    const f = findTitle(c, name);
    if (f) return f;
  }
  return undefined;
}
