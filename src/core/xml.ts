/** Reading OLRC's XML and putting two section trees in one comparable form. */

import { DOMParser, XMLSerializer } from "@xmldom/xmldom";

export function parseXml(xml: string): Document {
  const errors: string[] = [];
  const doc = new DOMParser({
    onError: (level: string, msg: string) => {
      if (level !== "warning") errors.push(msg);
    },
  }).parseFromString(xml, "text/xml");
  if (errors.length) throw new Error(errors[0]);
  return doc as unknown as Document;
}

/** Sections that carry an `@identifier`; a section quoted inside an amendment has none. */
export function codeSections(doc: Document): Element[] {
  const all = Array.from(doc.getElementsByTagNameNS("http://schemas.gpo.gov/xml/uslm", "section"));
  return all.filter((s) => s.hasAttribute("identifier"));
}

const DROP_ATTRS = new Set(["id", "idref", "style", "class", "xmlns"]);

/**
 * A section as a canonical string: `id`, `idref`, `style` and
 * `class` removed (a footnote reference and its footnote pair up by position);
 * `inline` elements inside a heading replaced by their content, since OLRC marks
 * small-capital runs with them in more than one arrangement; attributes sorted;
 * whitespace-only text directly under the section, `notes` or a `note` removed. Text is otherwise
 * compared exactly.
 *
 * A table is compared by its content: its caption, rows and cells with their
 * text, `i`, `br` and footnotes. The column group, the layout attributes
 * `stubHierarchy`, `leaders` and `leaderAlign`, `inline` wrappers in cells and the
 * caption, and white space between rows are left out.
 */
const XHTML = "http://www.w3.org/1999/xhtml";
const TABLE_LAYOUT_ATTRS = new Set(["stubHierarchy", "leaders", "leaderAlign"]);
const TABLE_FRAME = new Set(["table", "caption", "thead", "tbody", "tfoot", "tr"]);
export function canonical(section: Element): string {
  const walk = (n: Node, underSection: boolean, inHeading = false, inTable = false): string => {
    if (n.nodeType === 3 || n.nodeType === 4) {
      const t = (n as Text).data;
      if (underSection && !/\S/.test(t)) return "";
      return t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    }
    if (n.nodeType !== 1) return "";
    const e = n as Element;
    const name = e.localName;
    const xhtml = e.namespaceURI === XHTML;
    if (xhtml && name === "colgroup") return "";
    if (name === "inline" && (inHeading || inTable)) {
      let inner = "";
      for (let c = e.firstChild; c; c = c.nextSibling) inner += walk(c, false, inHeading, inTable);
      return inner;
    }
    const table = inTable || (xhtml && name === "table");
    const attrs = Array.from(e.attributes)
      .filter((a) => !DROP_ATTRS.has(a.name) && !a.name.startsWith("xmlns") && !(table && TABLE_LAYOUT_ATTRS.has(a.name)))
      .map((a) => `${a.name}="${a.value}"`)
      .sort()
      .join(" ");
    let inner = "";
    for (let c = e.firstChild; c; c = c.nextSibling) {
      inner += walk(c, name === "section" || name === "notes" || name === "note" || (xhtml && TABLE_FRAME.has(name)), inHeading || name === "heading", table);
    }
    return `<${name}${attrs ? " " + attrs : ""}>${inner}</${name}>`;
  };
  return walk(section, false);
}

export function serialize(n: Node): string {
  return new XMLSerializer().serializeToString(n as never);
}
