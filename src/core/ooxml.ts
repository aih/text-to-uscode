/**
 * A reader for the parts of a .docx the editor needs: the body's paragraphs as
 * runs of text with their formatting, tracked insertions and deletions,
 * comments, text boxes, and the editor's own custom XML part. It unzips with
 * fflate and parses with xmldom, so it runs in a worker or in Node.
 */

import { DOMParser } from "@xmldom/xmldom";
import { strFromU8, unzipSync } from "fflate";

export const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
/** The namespace of the editor's custom XML part. */
export const DRAFT_NS = "urn:aih:text-to-uscode:draft:1";

export interface DocxRun {
  text: string;
  italic?: boolean;
  bold?: boolean;
  smallCaps?: boolean;
  /** Inside a tracked insertion (`w:ins`) or deletion (`w:del`). */
  change?: "ins" | "del";
}

export interface DocxParagraph {
  /** `w:pStyle`, when the paragraph has one. */
  style?: string;
  runs: DocxRun[];
  /** The paragraph mark itself is a tracked insertion or deletion. */
  mark?: "ins" | "del";
  /** Word's automatic list label, when the paragraph is in a numbered list (`w:numPr`). */
  numbered?: { numId: string; level: number };
}

export interface DocxContent {
  paragraphs: DocxParagraph[];
  /** Comments' text, in the order of `comments.xml`. */
  comments: string[];
  /** Text boxes and other drawings with text in them (`w:txbxContent`). */
  textBoxes: number;
  /** Tables in the body. Their cells' paragraphs are read as paragraphs. */
  tables: number;
  /** The editor's custom XML part, when the file has one. */
  draft?: DraftPart;
  /** Every part name in the package. */
  parts: string[];
  /** Numbering definitions: for a list's numId and level, its `w:lvlText` and `w:numFmt`. */
  numbering: Map<string, { format: string; text: string; start: number }[]>;
}

export interface DraftPart {
  version: string;
  kind: string;
  title: string;
  /** The typed text the file was written from. */
  text: string;
  /** SHA-256 of `text` (UTF-8), hex. */
  sha256: string;
  /** The USLM document the file was written from. */
  uslm: string;
  /** For each body paragraph: [line start in `text`, then pairs of (source offset, length) of its visible characters]. */
  map: number[][];
  /** SHA-256 of the body's visible text as written, paragraphs joined with `\n`. */
  visibleSha256: string;
}

const elements = (n: Node): Element[] => Array.from(n.childNodes).filter((c): c is Element => c.nodeType === 1);
const local = (e: Element) => e.localName ?? e.nodeName.replace(/^.*:/, "");
const wAttr = (e: Element, name: string) => e.getAttributeNS(W_NS, name) ?? e.getAttribute(`w:${name}`);

/** An on/off property (`<w:i/>`, `<w:i w:val="0"/>`). */
function onOff(props: Element | undefined, name: string): boolean | undefined {
  const e = props ? elements(props).find((k) => local(k) === name) : undefined;
  if (!e) return undefined;
  const v = wAttr(e, "val");
  return !(v === "0" || v === "false" || v === "off");
}

function parse(xml: string): Document {
  return new DOMParser().parseFromString(xml, "text/xml") as unknown as Document;
}

/** Reads a .docx package. Throws when it is not a zip or has no `word/document.xml`. */
export function readDocx(bytes: Uint8Array): DocxContent {
  const files = unzipSync(bytes);
  const part = (name: string) => (files[name] ? strFromU8(files[name]) : undefined);
  const main = part("word/document.xml");
  if (!main) throw new Error("This file has no word/document.xml; it is not a Word document");

  const styles = new Map<string, { italic?: boolean; bold?: boolean; smallCaps?: boolean }>();
  const stylesXml = part("word/styles.xml");
  if (stylesXml) {
    for (const s of Array.from(parse(stylesXml).getElementsByTagNameNS(W_NS, "style"))) {
      const rPr = elements(s).find((k) => local(k) === "rPr");
      const id = wAttr(s, "styleId");
      if (id && rPr) styles.set(id, { italic: onOff(rPr, "i"), bold: onOff(rPr, "b"), smallCaps: onOff(rPr, "smallCaps") });
    }
  }

  const numbering = new Map<string, { format: string; text: string; start: number }[]>();
  const numXml = part("word/numbering.xml");
  if (numXml) {
    const doc = parse(numXml);
    const abstract = new Map<string, { format: string; text: string; start: number }[]>();
    for (const a of Array.from(doc.getElementsByTagNameNS(W_NS, "abstractNum"))) {
      const levels = elements(a)
        .filter((k) => local(k) === "lvl")
        .map((l) => {
          const get = (n: string) => elements(l).find((k) => local(k) === n);
          return {
            format: (get("numFmt") && wAttr(get("numFmt")!, "val")) || "decimal",
            text: (get("lvlText") && wAttr(get("lvlText")!, "val")) || "",
            start: Number((get("start") && wAttr(get("start")!, "val")) || 1),
          };
        });
      abstract.set(wAttr(a, "abstractNumId") ?? "", levels);
    }
    for (const n of Array.from(doc.getElementsByTagNameNS(W_NS, "num"))) {
      const ref = elements(n).find((k) => local(k) === "abstractNumId");
      numbering.set(wAttr(n, "numId") ?? "", abstract.get(ref ? (wAttr(ref, "val") ?? "") : "") ?? []);
    }
  }

  const doc = parse(main);
  const body = doc.getElementsByTagNameNS(W_NS, "body")[0];
  const paragraphs: DocxParagraph[] = [];
  let textBoxes = 0;
  let tables = 0;

  const paragraph = (p: Element) => {
    const pPr = elements(p).find((k) => local(k) === "pPr");
    const styleEl = pPr && elements(pPr).find((k) => local(k) === "pStyle");
    const style = styleEl ? (wAttr(styleEl, "val") ?? undefined) : undefined;
    const base = (style && styles.get(style)) || {};
    const out: DocxParagraph = { style, runs: [] };
    const rPrMark = pPr && elements(pPr).find((k) => local(k) === "rPr");
    if (rPrMark) {
      if (elements(rPrMark).some((k) => local(k) === "ins")) out.mark = "ins";
      if (elements(rPrMark).some((k) => local(k) === "del")) out.mark = "del";
    }
    const numPr = pPr && elements(pPr).find((k) => local(k) === "numPr");
    if (numPr) {
      const id = elements(numPr).find((k) => local(k) === "numId");
      const lvl = elements(numPr).find((k) => local(k) === "ilvl");
      const numId = id ? (wAttr(id, "val") ?? "") : "";
      if (numId && numId !== "0") out.numbered = { numId, level: Number(lvl ? wAttr(lvl, "val") : 0) || 0 };
    }
    const walk = (e: Element, change?: "ins" | "del") => {
      for (const k of elements(e)) {
        const n = local(k);
        if (n === "r") run(k, change);
        else if (n === "ins" || n === "del") walk(k, n);
        else if (n === "hyperlink" || n === "smartTag" || n === "sdt" || n === "sdtContent" || n === "fldSimple" || n === "customXml") walk(k, change);
      }
    };
    const run = (r: Element, change?: "ins" | "del") => {
      const rPr = elements(r).find((k) => local(k) === "rPr");
      const rStyle = rPr && elements(rPr).find((k) => local(k) === "rStyle");
      const rs = (rStyle && styles.get(wAttr(rStyle, "val") ?? "")) || {};
      const fmt = {
        italic: onOff(rPr, "i") ?? rs.italic ?? base.italic,
        bold: onOff(rPr, "b") ?? rs.bold ?? base.bold,
        smallCaps: onOff(rPr, "smallCaps") ?? rs.smallCaps ?? base.smallCaps,
      };
      for (const k of elements(r)) {
        const n = local(k);
        let text = "";
        if (n === "t" || n === "delText") text = k.textContent ?? "";
        else if (n === "tab") text = "\t";
        else if (n === "br" || n === "cr") text = "\n";
        else if (n === "noBreakHyphen") text = "‑";
        else if (n === "softHyphen") continue;
        else if (n === "sym") text = String.fromCharCode(Number.parseInt(wAttr(k, "char") ?? "20", 16));
        else if (n === "drawing" || n === "pict" || n === "object") {
          if (k.getElementsByTagNameNS(W_NS, "txbxContent").length) textBoxes++;
          continue;
        } else continue;
        if (!text) continue;
        const last = out.runs[out.runs.length - 1];
        const clean = Object.fromEntries(Object.entries(fmt).filter(([, v]) => v)) as Omit<DocxRun, "text">;
        if (change) clean.change = change;
        if (last && JSON.stringify({ ...last, text: "" }) === JSON.stringify({ ...clean, text: "" })) last.text += text;
        else out.runs.push({ text, ...clean });
      }
    };
    walk(p);
    paragraphs.push(out);
  };

  const block = (e: Element) => {
    for (const k of elements(e)) {
      const n = local(k);
      if (n === "p") paragraph(k);
      else if (n === "tbl") {
        tables++;
        for (const p of Array.from(k.getElementsByTagNameNS(W_NS, "p"))) paragraph(p);
      } else if (n === "sdt" || n === "sdtContent" || n === "customXml") block(k);
    }
  };
  if (body) block(body);

  const comments: string[] = [];
  const commentsXml = part("word/comments.xml");
  if (commentsXml) {
    for (const c of Array.from(parse(commentsXml).getElementsByTagNameNS(W_NS, "comment"))) {
      comments.push(Array.from(c.getElementsByTagNameNS(W_NS, "t")).map((t) => t.textContent ?? "").join(""));
    }
  }

  let draft: DraftPart | undefined;
  for (const name of Object.keys(files)) {
    if (!/^customXml\/item\d+\.xml$/.test(name)) continue;
    const d = readDraft(strFromU8(files[name]));
    if (d) draft = d;
  }
  return { paragraphs, comments, textBoxes, tables, draft, parts: Object.keys(files), numbering };
}

/** The editor's custom XML part, or undefined for any other XML. */
export function readDraft(xml: string): DraftPart | undefined {
  const doc = parse(xml);
  const root = doc.documentElement;
  if (!root || root.namespaceURI !== DRAFT_NS) return undefined;
  const child = (n: string) => elements(root).find((k) => local(k) === n);
  const text = child("text");
  const uslm = child("uslm");
  const map = child("map");
  if (!text || !uslm || !map) return undefined;
  return {
    version: root.getAttribute("version") ?? "",
    kind: root.getAttribute("kind") ?? "",
    title: root.getAttribute("title") ?? "",
    text: fromBase64(text.textContent ?? ""),
    sha256: text.getAttribute("sha256") ?? "",
    uslm: fromBase64(uslm.textContent ?? ""),
    map: JSON.parse(map.textContent ?? "[]") as number[][],
    visibleSha256: map.getAttribute("visibleSha256") ?? "",
  };
}

/** A paragraph's text as Word shows it, tracked deletions left out. */
export const paragraphText = (p: DocxParagraph) => p.runs.filter((r) => r.change !== "del").map((r) => r.text).join("");

export function toBase64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromBase64(s: string): string {
  const bin = atob(s.replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}
