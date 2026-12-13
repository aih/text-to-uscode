/**
 * Parsing one section at a time, reusing the parse of every section whose text
 * did not change.
 *
 * The input is cut before each section line (`§ 2.`, `§§ 4 to 4b.`, `[§ 3.`), the
 * lines `parse` itself opens a section on. Each piece is parsed alone, with the
 * number of sections before it (footnote ids count sections), and its ranges are
 * moved to where the piece sits in the whole input. A piece whose text and
 * section count are unchanged is not parsed again.
 *
 * The result equals `parse(input, options)`; tests/incremental.test.ts checks
 * that on generated documents and on the samples.
 */

import { detectKind } from "./bill.js";
import { parseMeasure } from "./document.js";
import { type ParseOptions, type ParseResult, type ProvisionInfo, SECTION_RE, SECTIONS_RE, parse } from "./parse.js";
import type { Span, XElement, XNode } from "./tree.js";

/** Offsets where the pieces begin: 0, then the start of every section line after the first line. */
export function sectionCuts(input: string): number[] {
  const cuts = [0];
  const re = /[^\r\n]*(?:\r\n|\n|\r|$)/g;
  for (const m of input.matchAll(re)) {
    const start = m.index ?? 0;
    if (start === 0 || m[0] === "") continue;
    const text = m[0].replace(/[\r\n]+$/, "").replace(/^[ \t]+/, "");
    if (SECTION_RE.test(text) || SECTIONS_RE.test(text)) cuts.push(start);
  }
  return cuts;
}

const shiftSpan = (s: Span, by: number): Span => [s[0] + by, s[1] + by];

/** A copy of a piece's result with every range moved by `by`. */
function shifted(r: ParseResult, by: number): ParseResult {
  if (by === 0) return r;
  const copies = new Map<XElement, XElement>();
  const copy = (n: XNode): XNode => {
    if (n.kind === "text") {
      const t = { ...n, span: shiftSpan(n.span, by) };
      if (n.pieces) t.pieces = n.pieces.map((p) => shiftSpan(p, by));
      return t;
    }
    const e: XElement = { kind: "element", name: n.name, attrs: n.attrs, children: n.children.map(copy) };
    copies.set(n, e);
    return e;
  };
  const sections = r.sections.map((s) => copy(s) as XElement);
  return {
    input: r.input,
    sections,
    tokens: r.tokens.map((t) => ({ kind: t.kind, span: shiftSpan(t.span, by) })),
    diagnostics: r.diagnostics.map((d) => ({ ...d, span: shiftSpan(d.span, by) })),
    provisions: r.provisions.map(
      (p): ProvisionInfo => ({ ...p, element: copies.get(p.element) ?? p.element, line: shiftSpan(p.line, by) }),
    ),
  };
}

export interface IncrementalStats {
  pieces: number;
  parsed: number;
}

export class IncrementalParser {
  /** Unshifted results by piece text and section count, from the last call only. */
  private cache = new Map<string, ParseResult>();
  /** Shifted results from the last call, by piece text, section count and offset. */
  private placed = new Map<string, ParseResult>();
  private title: string | undefined;
  last: IncrementalStats = { pieces: 0, parsed: 0 };
  /**
   * For each section of the last result, the section as its piece was parsed
   * (unshifted) and the shift applied. The same piece text gives the same
   * object from call to call, so a consumer can cache work by it.
   */
  origins: { local: XElement; by: number }[] = [];

  parse(input: string, options: ParseOptions = {}): ParseResult {
    // A bill or resolution is parsed whole: its sections are not cut at `§` lines.
    if (options.mode !== "code" && detectKind(input) !== "code") {
      const kind = detectKind(input);
      const r = parseMeasure(input, kind as Exclude<typeof kind, "code">, options);
      this.cache.clear();
      this.placed.clear();
      this.last = { pieces: 1, parsed: 1 };
      this.origins = r.sections.map((local) => ({ local, by: 0 }));
      return r;
    }
    if (options.title !== this.title) {
      this.cache.clear();
      this.placed.clear();
      this.title = options.title;
    }
    const cuts = sectionCuts(input);
    const cache = new Map<string, ParseResult>();
    const placed = new Map<string, ParseResult>();
    const parts: ParseResult[] = [];
    const origins: { local: XElement; by: number }[] = [];
    let base = 0;
    let parsed = 0;
    for (let i = 0; i < cuts.length; i++) {
      const start = cuts[i];
      const text = input.slice(start, cuts[i + 1] ?? input.length);
      const key = `${base}\u0000${text}`;
      const at = `${start}\u0000${key}`;
      let part = this.placed.get(at);
      let local = this.cache.get(key);
      if (!local) {
        local = parse(text, { ...options, sectionBase: base });
        parsed++;
      }
      cache.set(key, local);
      part ??= shifted(local, start);
      placed.set(at, part);
      parts.push(part);
      for (const sec of local.sections) origins.push({ local: sec, by: start });
      base += local.sections.length;
    }
    this.cache = cache;
    this.placed = placed;
    this.last = { pieces: cuts.length, parsed };
    this.origins = origins;
    return {
      input,
      sections: parts.flatMap((p) => p.sections),
      tokens: parts.flatMap((p) => p.tokens),
      diagnostics: parts.flatMap((p) => p.diagnostics),
      provisions: parts.flatMap((p) => p.provisions),
    };
  }
}
