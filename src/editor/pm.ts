/**
 * The WYSIWYG view's document: the parser's USLM tree as a ProseMirror document.
 *
 * Elements whose children are only text and inline elements become textblocks
 * (`tb`); elements that hold other elements become boxes (`box`). Inline elements
 * inside a textblock become marks. Each textblock records, for every run of its
 * text, where that run sits in the typed source (`segs`), so a position in the
 * view converts to a source offset and back. The typed source stays the document
 * of record: edits made here are converted to source edits and the view is rebuilt
 * from a fresh parse.
 */

import { type Node as PMNode, Schema } from "prosemirror-model";
import { depthOf, isLevel } from "../core/designators.js";
import type { ProvisionInfo } from "../core/parse.js";
import { type XElement, type XNode, piecesOf } from "../core/tree.js";

/** [offset in the textblock, offset in the source, length] */
export type Seg = [number, number, number];

export const schema = new Schema({
  nodes: {
    doc: { content: "box*" },
    box: {
      content: "(box | tb)*",
      attrs: { tag: { default: "section" }, identifier: { default: "" }, status: { default: "" }, depth: { default: 0 }, note: { default: "" } },
      toDOM: (n) => [
        "div",
        {
          class: `uslm-box uslm-${n.attrs.tag}${n.attrs.status ? " is-" + n.attrs.status : ""}${n.attrs.note ? " is-ambiguous" : ""}`,
          "data-depth": String(n.attrs.depth),
          "data-identifier": n.attrs.identifier,
          title: n.attrs.note || null,
        },
        0,
      ],
    },
    tb: {
      content: "text*",
      marks: "_",
      attrs: { tag: { default: "content" }, segs: { default: [] } },
      toDOM: (n) => ["div", { class: `uslm-tb uslm-${n.attrs.tag}` }, 0],
    },
    text: {},
  },
  marks: {
    inl: {
      attrs: { tag: { default: "inline" }, cls: { default: "" } },
      // Inline elements nest (italics inside a footnote), so marks of this type coexist.
      excludes: "",
      toDOM: (m) => ["span", { class: `uslm-${m.attrs.tag} ${m.attrs.cls}`.trim() }, 0],
    },
  },
});

/** Elements that sit inside a line of text. */
const INLINE = new Set(["inline", "i", "b", "sup", "sub", "ref", "date", "term", "shortTitle", "span", "footnote", "quotedContent"]);

/** Text, or an inline element holding only such; a footnote's own num counts as inline. */
function inlineOk(n: XNode, parent: string): boolean {
  if (n.kind === "text") return true;
  if (!INLINE.has(n.name) && !(n.name === "num" && parent === "footnote")) return false;
  return n.children.every((c) => inlineOk(c, n.name));
}

function isTextLike(e: XElement): boolean {
  return e.children.length > 0 && e.children.every((c) => inlineOk(c, e.name));
}

/** Build the view document from parsed sections. */
export function toDoc(sections: readonly XElement[], provisions: readonly ProvisionInfo[]): PMNode {
  const notes = new Map<XElement, string>();
  for (const p of provisions) {
    if (p.alternatives.length) {
      notes.set(p.element, `(${p.designator}) read as ${p.level}; also possible: ${p.alternatives.map((a) => a.level).join(", ")}`);
    }
  }

  const textblock = (e: XElement, tag = e.name): PMNode => {
    const segs: Seg[] = [];
    const nodes: PMNode[] = [];
    let off = 0;
    const walk = (n: XNode, marks: ReturnType<typeof schema.marks.inl.create>[]) => {
      if (n.kind === "text") {
        let k = off;
        for (const [ps, pe] of piecesOf(n)) {
          segs.push([k, ps, pe - ps]);
          k += pe - ps;
        }
        nodes.push(schema.text(n.text, marks));
        off += n.text.length;
      } else {
        const m = schema.marks.inl.create({ tag: n.name, cls: n.attrs.class ?? "" });
        n.children.forEach((c) => walk(c, [...marks, m]));
      }
    };
    e.children.forEach((c) => walk(c, []));
    return schema.nodes.tb.create({ tag, segs }, nodes);
  };

  const box = (e: XElement): PMNode => {
    const kids: PMNode[] = [];
    for (const c of e.children) {
      if (c.kind !== "element") continue;
      if (c.name === "note") kids.push(box(c));
      else if (isTextLike(c)) kids.push(textblock(c));
      else if (c.children.every((g) => g.kind === "element" && g.name === "p")) {
        // A block of several lines: one textblock per p, tagged with the block's name.
        for (const p of c.children) kids.push(textblock(p as XElement, c.name));
      } else kids.push(box(c));
    }
    const depth = e.name === "section" ? 0 : isLevel(e.name) ? depthOf(e.name) : 0;
    return schema.nodes.box.create(
      { tag: e.name, identifier: e.attrs.identifier ?? "", status: e.attrs.status ?? e.attrs.role ?? "", depth, note: notes.get(e) ?? "" },
      kids,
    );
  };

  return schema.nodes.doc.create(null, sections.map(box));
}

/** Source offset of a document position inside a textblock, or null. */
export function toSource(doc: PMNode, pos: number): number | null {
  const $p = doc.resolve(pos);
  if (!$p.parent.isTextblock) return null;
  const segs = $p.parent.attrs.segs as Seg[];
  if (segs.length === 0) return null;
  const k = $p.parentOffset;
  for (const [o, s, l] of segs) if (k >= o && k <= o + l) return s + (k - o);
  const last = segs[segs.length - 1];
  return last[1] + last[2];
}

/**
 * The document position for a source offset: inside the textblock that holds it
 * (`exact`), else the start of the next one, else the end of the document.
 */
export function fromSource(doc: PMNode, offset: number): { pos: number; exact: boolean } {
  let best: number | null = null;
  let after: { src: number; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (best !== null) return false;
    if (!node.isTextblock) return true;
    for (const [o, s, l] of node.attrs.segs as Seg[]) {
      if (offset >= s && offset <= s + l) {
        best = pos + 1 + o + (offset - s);
        return false;
      }
      if (s > offset && (!after || s < after.src)) after = { src: s, pos: pos + 1 + o };
    }
    return false;
  });
  if (best !== null) return { pos: best, exact: true };
  if (after) return { pos: (after as { pos: number }).pos, exact: false };
  return { pos: Math.max(0, doc.content.size - 1), exact: false };
}
