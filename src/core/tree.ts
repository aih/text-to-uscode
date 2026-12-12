/** The tree the parser builds: USLM elements whose text nodes carry their source range. */

/** A range of the input in UTF-16 code units, start inclusive, end exclusive. */
export type Span = readonly [number, number];

export interface XText {
  kind: "text";
  text: string;
  /** From the start of the first piece to the end of the last. */
  span: Span;
  /**
   * The input ranges the text is made of, in order, when there is more than one:
   * an escape's backslash is a token between two pieces of one text node.
   */
  pieces?: Span[];
}

export interface XElement {
  kind: "element";
  name: string;
  attrs: Record<string, string>;
  children: XNode[];
}

export type XNode = XText | XElement;

/**
 * A range of the input that is markup and is not carried into any text node.
 * The closed list of kinds is the whole of what the parser may drop.
 */
export type TokenKind =
  | "newline" // a line break: \n, \r\n or \r
  | "indent" // spaces or tabs at the start of a line
  | "override" // a level override such as {clause}
  | "continuation" // one or more ^ and the space after them
  | "italic" // the * that open and close italics
  | "footnote" // the [^ and ] around a footnote or footnote reference
  | "escape" // the backslash before an escaped * [ ] { } or \
  | "quote" // the { and } around quoted content
  | "note" // the ## or ### that opens a note, and the {topic} after it
  | "table"; // a table line's |, |^ or |= and the space after it, the " | " between cells, and \n in a cell

export interface Token {
  kind: TokenKind;
  span: Span;
}

export type Severity = "error" | "warning" | "info";

export interface Diagnostic {
  severity: Severity;
  code: string;
  message: string;
  span: Span;
}

export const USLM_NS = "http://schemas.gpo.gov/xml/uslm";
export const XHTML_NS = "http://www.w3.org/1999/xhtml";

export function el(name: string, attrs: Record<string, string>, children: XNode[] = []): XElement {
  return { kind: "element", name, attrs, children };
}

export function txt(text: string, span: Span, pieces?: Span[]): XText {
  return pieces && pieces.length > 1 ? { kind: "text", text, span, pieces } : { kind: "text", text, span };
}

/** The input ranges of a text node. */
export const piecesOf = (t: XText): Span[] => t.pieces ?? [t.span];

/** Input offset of the code unit at index `i` of a text node's text; `i` may be the text's length. */
export function textOffset(t: XText, i: number): number {
  let k = i;
  const ps = piecesOf(t);
  for (const [s, e] of ps) {
    if (k < e - s) return s + k;
    k -= e - s;
  }
  return ps[ps.length - 1][1] + k;
}

/** Text nodes in document order. */
export function textNodes(nodes: readonly XNode[]): XText[] {
  const out: XText[] = [];
  const walk = (n: XNode) => {
    if (n.kind === "text") out.push(n);
    else n.children.forEach(walk);
  };
  nodes.forEach(walk);
  return out;
}
