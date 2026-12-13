/** USLM tree → XML text. No whitespace is written between elements. */

import { USLM_NS, type XElement, type XNode } from "./tree.js";

/**
 * U+0085 and U+2028 are line ends to an XML 1.1 reader, and xmldom 0.9 reads them,
 * and U+2029, as line feeds in XML 1.0 too; written as character references they
 * survive any reader.
 */
const lineEnds = (s: string) =>
  s.replace(/\u0085/g, "&#x85;").replace(/\u2028/g, "&#x2028;").replace(/\u2029/g, "&#x2029;");

export function escapeText(s: string): string {
  return lineEnds(s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
}

export function escapeAttr(s: string): string {
  return lineEnds(s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;"));
}

export function serializeNode(n: XNode, rootAttrs: Record<string, string> = {}): string {
  if (n.kind === "text") return escapeText(n.text);
  const attrs = { ...rootAttrs, ...n.attrs };
  const a = Object.entries(attrs)
    .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
    .join("");
  if (n.children.length === 0) return `<${n.name}${a}/>`;
  return `<${n.name}${a}>${n.children.map((c) => serializeNode(c)).join("")}</${n.name}>`;
}

/** The sections as XML, one after another, each carrying the USLM namespace. */
export function serializeSections(sections: readonly XElement[]): string {
  return sections.map((s) => serializeNode(s, { xmlns: USLM_NS })).join("\n");
}

/**
 * A complete USLM document around the sections, for schema validation. The wrapper
 * holds no text of its own except `dc:title`, which is not part of the editor's output.
 */
export function serializeDocument(sections: readonly XElement[], title = "0"): string {
  const body = sections.map((s) => serializeNode(s)).join("");
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<uscDoc xmlns="${USLM_NS}" xmlns:dc="http://purl.org/dc/elements/1.1/" identifier="/us/usc/t${escapeAttr(title)}">` +
    `<meta><dc:title>Title ${escapeText(title)}</dc:title></meta><main>${body}</main></uscDoc>\n`
  );
}
