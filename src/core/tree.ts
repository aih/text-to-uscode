/** The tree the parser builds: USLM elements whose text nodes carry their source range. */

/** A range of the input in UTF-16 code units, start inclusive, end exclusive. */
export type Span = readonly [number, number];

export interface XText {
  kind: "text";
  text: string;
  span: Span;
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
  | "continuation"; // one or more ^ and the space after them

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

export function el(name: string, attrs: Record<string, string>, children: XNode[] = []): XElement {
  return { kind: "element", name, attrs, children };
}

export function txt(text: string, span: Span): XText {
  return { kind: "text", text, span };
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
