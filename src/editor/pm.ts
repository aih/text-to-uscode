/**
 * The WYSIWYG view's document: the parser's USLM tree as a ProseMirror document.
 *
 * Elements whose children are only text and inline elements become textblocks
 * (`tb`); elements that hold other elements become boxes (`box`). Inline elements
 * inside a textblock become marks. Each textblock records, for every run of its
 * text, where that run sits in the typed source (`segs`, relative to `Layout.bases`), so a position in the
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
          class: `uslm-box uslm-${n.attrs.tag.replace(/^[A-Za-z]+:/, "")}${n.attrs.status ? " is-" + n.attrs.status : ""}${n.attrs.note ? " is-ambiguous" : ""}`,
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
      toDOM: (n) => ["div", { class: `uslm-tb uslm-${n.attrs.tag.replace(/^[A-Za-z]+:/, "")}` }, 0],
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
const INLINE = new Set(["inline", "i", "b", "sup", "sub", "ref", "date", "term", "shortTitle", "span", "footnote", "quotedContent", "br", "amendingAction", "quotedText", "proviso"]);

/** Text, or an inline element holding only such; a footnote's own num counts as inline. */
function inlineOk(n: XNode, parent: string): boolean {
  if (n.kind === "text") return true;
  if (!INLINE.has(n.name) && !(n.name === "num" && parent === "footnote")) return false;
  return n.children.every((c) => inlineOk(c, n.name));
}

function isTextLike(e: XElement): boolean {
  return e.children.length > 0 && e.children.every((c) => inlineOk(c, e.name));
}

/** Where each textblock of a view document sits, in document order. */
interface Layout {
  /** Document position of each textblock (before its opening token). */
  starts: number[];
  /** Source offset that the textblock's `segs` are relative to. */
  bases: number[];
  /** The textblocks, for their segs and sizes. */
  nodes: PMNode[];
}

const layouts = new WeakMap<PMNode, Layout>();

/** Nodes of the previous document by content, for reuse: an unchanged node keeps its DOM. */
let pool = new Map<string, PMNode>();
const ids = new WeakMap<PMNode, number>();
let nextId = 0;
const idOf = (n: PMNode) => {
  let id = ids.get(n);
  if (id === undefined) ids.set(n, (id = nextId++));
  return id;
};

/**
 * Build the view document from parsed sections.
 *
 * A textblock's `segs` are relative to the source offset of its first run, which
 * is kept outside the node (`Layout.bases`). A textblock whose text, marks and
 * relative segs match one of the previous document is that same node object, and
 * so is a box whose attributes and children all match. ProseMirror then redraws
 * only what changed, wherever in the text the edit was.
 */
export function toDoc(
  sections: readonly XElement[],
  provisions: readonly ProvisionInfo[],
  origins?: readonly { local: XElement; by: number }[],
): PMNode {
  const notes = new Map<XElement, string>();
  for (const p of provisions) {
    if (p.alternatives.length) {
      notes.set(p.element, `(${p.designator}) read as ${p.level}; also possible: ${p.alternatives.map((a) => a.level).join(", ")}`);
    }
  }
  const next = new Map<string, PMNode>();
  const reuse = (key: string, make: () => PMNode): PMNode => {
    const n = next.get(key) ?? pool.get(key) ?? make();
    next.set(key, n);
    return n;
  };
  const bases: number[] = [];

  const textblock = (e: XElement, tag = e.name): PMNode => {
    const runs: [number, number, number][] = [];
    const parts: { text: string; marks: { tag: string; cls: string }[] }[] = [];
    let off = 0;
    // A line break in a table cell: the text after it carries a `line` mark of its own, drawn as a block.
    let breaks = 0;
    const walk = (n: XNode, outer: { tag: string; cls: string }[]) => {
      const marks = breaks ? [...outer, { tag: "line", cls: `line-${breaks}` }] : outer;
      if (n.kind === "element" && n.name === "br") {
        breaks++;
        return;
      }
      if (n.kind === "text") {
        let k = off;
        for (const [ps, pe] of piecesOf(n)) {
          runs.push([k, ps, pe - ps]);
          k += pe - ps;
        }
        parts.push({ text: n.text, marks });
        off += n.text.length;
      } else {
        const m = { tag: n.name, cls: n.attrs.class ?? "" };
        n.children.forEach((c) => walk(c, [...outer, m]));
      }
    };
    e.children.forEach((c) => walk(c, []));
    const base = runs.length ? runs[0][1] : (bases[bases.length - 1] ?? 0);
    bases.push(base);
    const segs: Seg[] = runs.map(([k, s, l]) => [k, s - base, l]);
    const key = `t\u0000${tag}\u0000${segs.join(";")}\u0000${parts.map((p) => `${p.marks.map((m) => m.tag + "." + m.cls).join(",")}\u0001${p.text}`).join("\u0002")}`;
    return reuse(key, () =>
      schema.nodes.tb.create(
        { tag, segs },
        parts.map((p) => schema.text(p.text, p.marks.map((m) => schema.marks.inl.create(m)))),
      ),
    );
  };

  const box = (e: XElement): PMNode => {
    const kids: PMNode[] = [];
    // Text beside a block (an instruction's words around a quoted block): each run of inline nodes is a textblock.
    const mixed = e.children.some((c) => c.kind === "text" && /\S/.test(c.text));
    let run: XNode[] = [];
    const flush = () => {
      if (run.some((n) => n.kind === "element" || /\S/.test(n.text))) kids.push(textblock({ kind: "element", name: e.name, attrs: {}, children: run }));
      run = [];
    };
    for (const c of e.children) {
      if (mixed && inlineOk(c, e.name)) {
        run.push(c);
        continue;
      }
      if (mixed) flush();
      if (c.kind !== "element") continue;
      if (c.name === "note") kids.push(box(c));
      else if (isTextLike(c)) kids.push(textblock(c));
      else if (c.children.length > 0 && c.children.every((g) => g.kind === "element" && g.name === "p")) {
        // A block of several lines: one textblock per p, tagged with the block's name.
        for (const p of c.children) kids.push(textblock(p as XElement, c.name));
      } else kids.push(box(c));
    }
    if (mixed) flush();
    const depth = e.name === "section" ? 0 : isLevel(e.name) ? depthOf(e.name) : 0;
    const attrs = { tag: e.name, identifier: e.attrs.identifier ?? "", status: e.attrs.status ?? e.attrs.role ?? "", depth, note: notes.get(e) ?? "" };
    const key = `b\u0000${JSON.stringify(attrs)}\u0000${kids.map(idOf).join(",")}`;
    return reuse(key, () => schema.nodes.box.create(attrs, kids));
  };

  // Each section's box with its textblocks' bases and positions inside it; a
  // section whose piece was not parsed again is taken whole from the cache.
  const boxes: PMNode[] = [];
  const starts: number[] = [];
  const nodes: PMNode[] = [];
  const allBases: number[] = [];
  let pos = 0;
  sections.forEach((sec, i) => {
    const origin = origins?.[i];
    let built = origin ? sectionCache.get(origin.local) : undefined;
    if (!built) {
      bases.length = 0;
      const node = box(sec);
      const own: Layout = { starts: [], bases: [...bases], nodes: [] };
      node.descendants((n, p) => {
        if (!n.isTextblock) return true;
        own.starts.push(p + 1);
        own.nodes.push(n);
        return false;
      });
      const by = origin?.by ?? 0;
      built = { node, layout: { ...own, bases: own.bases.map((b) => b - by) } };
      if (origin) sectionCache.set(origin.local, built);
    }
    const by = origin?.by ?? 0;
    boxes.push(built.node);
    for (let k = 0; k < built.layout.nodes.length; k++) {
      starts.push(pos + built.layout.starts[k]);
      allBases.push(built.layout.bases[k] + by);
      nodes.push(built.layout.nodes[k]);
    }
    pos += built.node.nodeSize;
  });
  const doc = schema.nodes.doc.create(null, boxes);
  pool = next;
  layouts.set(doc, { starts, bases: allBases, nodes });
  return doc;
}

/** Section boxes by the section as its piece was parsed; entries go when the parser drops the piece. */
const sectionCache = new WeakMap<XElement, { node: PMNode; layout: Layout }>();

/** The layout of a document `toDoc` built; null for any other. */
function layoutOf(doc: PMNode): Layout | null {
  return layouts.get(doc) ?? null;
}

/** Index of the last entry of a sorted array at or below `x`; -1 if none. */
function lastAtOrBelow(a: number[], x: number): number {
  let lo = 0;
  let hi = a.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] <= x) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Source offset of a document position inside a textblock, or null. */
export function toSource(doc: PMNode, pos: number): number | null {
  const layout = layoutOf(doc);
  if (!layout) return null;
  const i = lastAtOrBelow(layout.starts, pos - 1);
  if (i < 0) return null;
  const node = layout.nodes[i];
  const k = pos - layout.starts[i] - 1;
  if (k < 0 || k > node.content.size) return null;
  const segs = node.attrs.segs as Seg[];
  if (segs.length === 0) return null;
  const base = layout.bases[i];
  for (const [o, s, l] of segs) if (k >= o && k <= o + l) return base + s + (k - o);
  const last = segs[segs.length - 1];
  return base + last[1] + last[2];
}

/**
 * The document position for a source offset: inside the textblock that holds it
 * (`exact`), else the start of the next one, else the end of the document.
 */
export function fromSource(doc: PMNode, offset: number): { pos: number; exact: boolean } {
  const end = { pos: Math.max(0, doc.content.size - 1), exact: false };
  const layout = layoutOf(doc);
  if (!layout || layout.nodes.length === 0) return end;
  const { starts, bases, nodes } = layout;
  // Textblocks are in source order; one that ends exactly at `offset` may come just before.
  const i = lastAtOrBelow(bases, offset);
  for (let j = Math.max(0, i - 1); j <= i + 1 && j < nodes.length; j++) {
    for (const [o, s, l] of nodes[j].attrs.segs as Seg[]) {
      const at = bases[j] + s;
      if (offset >= at && offset <= at + l) return { pos: starts[j] + 1 + o + (offset - at), exact: true };
    }
  }
  for (let j = Math.max(0, i); j < nodes.length; j++) {
    for (const [o, s] of nodes[j].attrs.segs as Seg[]) {
      if (bases[j] + s > offset) return { pos: starts[j] + 1 + o, exact: false };
    }
  }
  return end;
}
