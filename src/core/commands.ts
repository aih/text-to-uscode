/**
 * Structural editing commands, as edits to the typed text.
 *
 * Each command reads the parse of the current text and the cursor's offset and
 * returns one replacement of the text, plus the range to select afterwards. The
 * typed text stays the document of record: a command is the same edit a drafter
 * could have typed. Where the designator a command writes would be read at a
 * different level than intended, the command writes a level override
 * (`{subsection}`) before it.
 */

import { LEVELS, type Level, depthOf, orderAt, toRoman } from "./designators.js";
import { type ParseResult, type ProvisionInfo, parse } from "./parse.js";
import { type XElement, textNodes } from "./tree.js";

export interface CommandEdit {
  from: number;
  to: number;
  insert: string;
  /** Range to select in the text after the edit. */
  select: [number, number];
}

export type CommandResult = CommandEdit | { error: string };

export type CommandName = "sibling" | "child" | "indent" | "outdent" | "heading" | "italic" | "footnote";

export const COMMANDS: { name: CommandName; label: string; key: string; title: string }[] = [
  { name: "sibling", label: "New provision", key: "Mod-Enter", title: "Add the next provision at the cursor's level, after its subdivisions" },
  { name: "child", label: "New subdivision", key: "Shift-Mod-Enter", title: "Add a subdivision one level down, after any it already has" },
  { name: "indent", label: "Indent", key: "Mod-]", title: "Make the provision a subdivision of the one before it" },
  { name: "outdent", label: "Outdent", key: "Mod-[", title: "Make the provision the next one at its parent's level" },
  { name: "heading", label: "Heading", key: "Shift-Mod-h", title: "Give the provision a heading" },
  { name: "italic", label: "Italic", key: "Mod-i", title: "Set the selection in italics" },
  { name: "footnote", label: "Footnote", key: "Shift-Mod-f", title: "Add a footnote at the cursor" },
];

/** The designator after `d` at `level`: `a`→`b`, `z`→`aa`, `9`→`10`, `9A`→`10`, `iv`→`v`, `aa`→`bb`. */
export function nextDesignator(level: Level, d: string): string | null {
  const o = orderAt(level, d);
  if (!o) return null;
  const n = o[0] + 1;
  const letters = (k: number, lower: boolean, repeat?: number) => {
    const ch = String.fromCharCode((lower ? 97 : 65) + ((k - 1) % 26));
    return ch.repeat(repeat ?? Math.floor((k - 1) / 26) + 1);
  };
  switch (level) {
    case "subsection":
      return letters(n, true);
    case "paragraph":
      return String(n);
    case "subparagraph":
      return letters(n, false);
    case "clause":
      return toRoman(n);
    case "subclause":
      return toRoman(n).toUpperCase();
    case "item":
      return n > 26 ? null : letters(n, true, 2);
    case "subitem":
      return n > 26 ? null : letters(n, false, 2);
    case "subsubitem":
      return n > 26 ? null : letters(n, true, 3);
  }
}

export const FIRST: Record<Level, string> = {
  subsection: "a",
  paragraph: "1",
  subparagraph: "A",
  clause: "i",
  subclause: "I",
  item: "aa",
  subitem: "AA",
  subsubitem: "aaa",
};

interface Node {
  info: ProvisionInfo;
  depth: number;
  section: number;
  parent: number; // index into provisions, -1 for the section
}

interface Outline {
  nodes: Node[];
  /** Offsets where a section's lines begin, in order. */
  sectionStarts: number[];
  /** Offsets where text that closes a section's provisions begins (source credits). */
  closers: number[];
}

const lineStart = (s: string, at: number) => s.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (s: string, at: number) => {
  const i = s.indexOf("\n", at);
  return i < 0 ? s.length : i;
};

function firstOffset(e: XElement): number | null {
  const t = textNodes([e]);
  return t.length ? t[0].span[0] : null;
}

function outline(r: ParseResult): Outline {
  const sectionStarts = r.sections.map((s) => lineStart(r.input, firstOffset(s) ?? 0));
  const closers: number[] = [];
  const walk = (e: XElement) => {
    if (e.name === "sourceCredit" || e.name === "notes") {
      const o = firstOffset(e);
      if (o !== null) closers.push(lineStart(r.input, o));
      return;
    }
    for (const c of e.children) if (c.kind === "element") walk(c);
  };
  r.sections.forEach(walk);
  const nodes: Node[] = [];
  for (const info of r.provisions) {
    const at = info.line[0];
    let section = 0;
    sectionStarts.forEach((s, i) => {
      if (s <= at) section = i;
    });
    const depth = depthOf(info.level);
    let parent = -1;
    for (let j = nodes.length - 1; j >= 0 && nodes[j].section === section; j--) {
      if (nodes[j].depth < depth) {
        parent = j;
        break;
      }
    }
    nodes.push({ info, depth, section, parent });
  }
  return { nodes, sectionStarts, closers };
}

/** The provision whose lines hold `at`: the last one starting at or before it in the same section. */
function provisionAt(o: Outline, at: number): number {
  let section = 0;
  o.sectionStarts.forEach((s, i) => {
    if (s <= at) section = i;
  });
  let found = -1;
  o.nodes.forEach((n, i) => {
    if (n.section === section && n.info.line[0] <= at) found = i;
  });
  return found;
}

/** Offset just past the last character of provision `i` and everything under it. */
function subtreeEnd(r: ParseResult, o: Outline, i: number): number {
  const n = o.nodes[i];
  const bounds = [r.input.length];
  for (let j = i + 1; j < o.nodes.length; j++) {
    const m = o.nodes[j];
    if (m.section !== n.section || m.depth <= n.depth) {
      bounds.push(m.info.line[0]);
      break;
    }
  }
  for (const s of o.sectionStarts) if (s > n.info.line[0]) bounds.push(s);
  for (const c of o.closers) if (c > n.info.line[0]) bounds.push(c);
  let end = Math.min(...bounds);
  while (end > n.info.line[1] && /\s/.test(r.input[end - 1])) end--;
  return Math.max(end, n.info.line[1]);
}

const children = (o: Outline, i: number) => o.nodes.map((n, j) => [n, j] as const).filter(([n]) => n.parent === i && n.section === o.nodes[i].section);

/** Range of a provision's override and designator in its line: `{clause}(i)` or `(a)`. */
function designatorRange(s: string, info: ProvisionInfo): [number, number] | null {
  const line = s.slice(info.line[0], info.line[1]);
  const m = /^([ \t]*)((?:\{[a-z]+\})?\(\*?[A-Za-z0-9]+\*?\))/.exec(line);
  return m ? [info.line[0] + m[1].length, info.line[0] + m[1].length + m[2].length] : null;
}

/**
 * Writes `(d)` for a provision meant to be at `level`, as `{level}(d)` when the text
 * with the plain designator would read it otherwise. `place` builds the edit from
 * the designator text.
 */
function withLevel(r: ParseResult, level: Level, d: string, place: (designator: string) => CommandEdit): CommandEdit {
  const plain = place(`(${d})`);
  const text = r.input.slice(0, plain.from) + plain.insert + r.input.slice(plain.to);
  const at = plain.select[0];
  const again = parse(text);
  const p = again.provisions.find((q) => q.line[0] <= at && at <= q.line[1]);
  if (p && p.level === level && p.designator === d) return plain;
  return place(`{${level}}(${d})`);
}

function sibling(r: ParseResult, o: Outline, at: number): CommandResult {
  const i = provisionAt(o, at);
  if (i < 0) return { error: "Put the cursor in a provision such as (a) or (1)." };
  const n = o.nodes[i];
  const d = nextDesignator(n.info.level, n.info.designator);
  if (!d) return { error: `No designator follows (${n.info.designator}) at the ${n.info.level} level.` };
  const end = subtreeEnd(r, o, i);
  return withLevel(r, n.info.level, d, (des) => {
    const insert = `\n${des} `;
    return { from: end, to: end, insert, select: [end + insert.length, end + insert.length] };
  });
}

function child(r: ParseResult, o: Outline, at: number): CommandResult {
  const i = provisionAt(o, at);
  const depth = i < 0 ? 0 : o.nodes[i].depth;
  const level = LEVELS[depth];
  if (!level) return { error: "A subsubitem has no level below it." };
  const kids = i < 0 ? [] : children(o, i);
  const last = kids.length ? kids[kids.length - 1] : null;
  if (last && last[0].info.level !== level) return { error: `The subdivisions of this provision are at the ${last[0].info.level} level.` };
  const d = last ? nextDesignator(level, last[0].info.designator) : FIRST[level];
  if (!d) return { error: `No designator follows (${last![0].info.designator}).` };
  let end: number;
  if (last) end = subtreeEnd(r, o, last[1]);
  else if (i >= 0) end = o.nodes[i].info.line[1];
  else {
    // The cursor is on a section line with no provisions yet: after the section's first line.
    end = lineEnd(r.input, lineStart(r.input, at));
  }
  return withLevel(r, level, d, (des) => {
    const insert = `\n${des} `;
    return { from: end, to: end, insert, select: [end + insert.length, end + insert.length] };
  });
}

function relabel(r: ParseResult, i: number, o: Outline, level: Level, d: string): CommandResult {
  const n = o.nodes[i];
  const range = designatorRange(r.input, n.info);
  if (!range) return { error: "This provision's designator could not be found in its line." };
  const [a, b] = range;
  return withLevel(r, level, d, (des) => ({ from: a, to: b, insert: des, select: [a + des.length + 1, a + des.length + 1] }));
}

function indent(r: ParseResult, o: Outline, at: number): CommandResult {
  const i = provisionAt(o, at);
  if (i < 0) return { error: "Put the cursor in a provision such as (a) or (1)." };
  const n = o.nodes[i];
  if (children(o, i).length) return { error: "Indent works on a provision without subdivisions." };
  const prev = o.nodes.slice(0, i).map((m, j) => [m, j] as const).reverse().find(([m]) => m.parent === n.parent && m.section === n.section);
  if (!prev || prev[0].info.level !== n.info.level) return { error: "There is no provision before this one at its level to indent under." };
  const level = LEVELS[n.depth];
  if (!level) return { error: "A subsubitem has no level below it." };
  const kids = children(o, prev[1]);
  const last = kids.length ? kids[kids.length - 1][0] : null;
  if (last && last.info.level !== level) return { error: `The provision before this one has subdivisions at the ${last.info.level} level.` };
  const d = last ? nextDesignator(level, last.info.designator) : FIRST[level];
  if (!d) return { error: "No designator is left at that level." };
  return relabel(r, i, o, level, d);
}

function outdent(r: ParseResult, o: Outline, at: number): CommandResult {
  const i = provisionAt(o, at);
  if (i < 0) return { error: "Put the cursor in a provision such as (a) or (1)." };
  const n = o.nodes[i];
  if (n.parent < 0) return { error: "This provision is already at the top level of its section." };
  if (children(o, i).length) return { error: "Outdent works on a provision without subdivisions." };
  const siblings = children(o, n.parent);
  if (siblings[siblings.length - 1][1] !== i) return { error: "Outdent works on the last subdivision of its parent." };
  const parent = o.nodes[n.parent];
  const d = nextDesignator(parent.info.level, parent.info.designator);
  if (!d) return { error: "No designator follows the parent's." };
  return relabel(r, i, o, parent.info.level, d);
}

function heading(r: ParseResult, o: Outline, at: number): CommandResult {
  const i = provisionAt(o, at);
  if (i < 0) return { error: "Put the cursor in a provision such as (a) or (1)." };
  const n = o.nodes[i];
  if (n.info.element.children.some((c) => c.kind === "element" && c.name === "heading")) return { error: "This provision already has a heading." };
  const range = designatorRange(r.input, n.info);
  if (!range) return { error: "This provision's designator could not be found in its line." };
  let from = range[1];
  if (/[    ]/.test(r.input[from] ?? "")) from++;
  const word = "Heading";
  const insert = `${word}.—`;
  return { from, to: from, insert, select: [from, from + word.length] };
}

function italic(r: ParseResult, from: number, to: number): CommandResult {
  const sel = r.input.slice(from, to);
  if (sel.includes("\n")) return { error: "Italics stay within one line." };
  if (!sel) return { from, to, insert: "*text*", select: [from + 1, from + 5] };
  const trimmed = sel.trim();
  if (!trimmed) return { error: "Select some words to set in italics." };
  const a = from + sel.indexOf(trimmed);
  const b = a + trimmed.length;
  return { from: a, to: b, insert: `*${trimmed}*`, select: [a + 1, b + 1] };
}

function footnote(r: ParseResult, o: Outline, at: number): CommandResult {
  let section = 0;
  o.sectionStarts.forEach((s, i) => {
    if (s <= at) section = i;
  });
  const start = o.sectionStarts[section] ?? 0;
  const end = o.sectionStarts[section + 1] ?? r.input.length;
  let max = 0;
  for (const m of r.input.slice(start, end).matchAll(/\[\^(\d+)/g)) max = Math.max(max, Number(m[1]));
  const label = String(max + 1);
  const note = "Footnote text.";
  const insert = `[^${label} ${note}]`;
  const a = at + 3 + label.length;
  return { from: at, to: at, insert, select: [a, a + note.length] };
}

/** Runs a command against the text `r.input` with the selection `from`–`to`. */
export function runCommand(name: CommandName, r: ParseResult, from: number, to = from): CommandResult {
  const o = outline(r);
  const at = Math.min(from, to);
  switch (name) {
    case "sibling":
      return sibling(r, o, at);
    case "child":
      return child(r, o, at);
    case "indent":
      return indent(r, o, at);
    case "outdent":
      return outdent(r, o, at);
    case "heading":
      return heading(r, o, at);
    case "italic":
      return italic(r, Math.min(from, to), Math.max(from, to));
    case "footnote":
      return footnote(r, o, Math.max(from, to));
  }
}

