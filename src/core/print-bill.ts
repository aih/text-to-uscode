/**
 * A USLM bill or resolution (GovInfo's `BILLS/uslm` files) → typed text, for the
 * round-trip corpus in `bill-corpus.ts`.
 *
 * One line per printed paragraph: the preface's parts, the document title and the
 * official title, the enacting or resolving clause with an unnumbered first section
 * run into it, each recital, each unit and section line (`SEC. 2. HEADING.`,
 * `DIVISION A—HEADING`), each provision (`(a) Heading.—Text`), each table of
 * contents entry, each appropriations heading (`{intermediate} `, `{small} `), and
 * a quoted block's provisions with their `“`. White space inside a line is collapsed
 * to one space. Italics are `*…*`; the parser marks references, quoted text,
 * amending actions and short titles again from the words. Elements the typed text
 * has no form for are printed as their text and named in `unsupported`.
 */

import { escapeInline } from "./inline.js";
import { isLevel } from "./designators.js";

export interface BillPrint {
  text: string;
  kind: "bill" | "resolution";
  unsupported: string[];
}

const UNITS = new Set(["division", "title", "subtitle", "part", "subpart", "chapter", "subchapter"]);
const INLINE_PLAIN = new Set(["ref", "quotedText", "amendingAction", "shortTitle", "term", "date", "inline", "span", "b", "proviso", "del", "ins", "headingText"]);
const SKIPPED = new Set(["meta", "signatures", "endorsement", "attestation", "distributionCode"]);

const kids = (e: Element): Element[] => {
  const out: Element[] = [];
  for (let c = e.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) out.push(c as Element);
  return out;
};
const name = (e: Element) => e.localName ?? e.nodeName;
const squash = (s: string) => s.replace(/\s+/g, " ");

export function printBill(root: Element): BillPrint {
  const lines: string[] = [];
  const unsupported = new Set<string>();

  /** Inline text: italics as `*…*`, every other element as its text. */
  const inl = (e: Element, italic = false): string => {
    let s = "";
    for (let c = e.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 || c.nodeType === 4) s += escapeInline((c as Text).data);
      else if (c.nodeType === 1) {
        const k = c as Element;
        const n = name(k);
        if (n === "i" && !italic) {
          const inner = inl(k, true);
          s += inner.trim() ? (/^\s/.test(inner) ? " " : "") + "*" + inner.trim() + "*" + (/\s$/.test(inner) ? " " : "") : inner;
        } else if (n === "quotedContent") {
          unsupported.add("quotedContent-inline");
          s += inl(k, italic);
        } else if (n === "toc") {
          // Printed after its line.
        } else {
          if (!INLINE_PLAIN.has(n) && n !== "i") unsupported.add(n);
          s += inl(k, italic);
        }
      }
    }
    return s;
  };
  const line = (s: string) => {
    const t = squash(s).trim();
    if (t) lines.push(t);
  };

  /** A provision's lines, and its quoted blocks' and table of contents' lines after the line that holds them. */
  const block = (e: Element, head: string, quoted: boolean) => {
    let current = head;
    const flush = () => {
      line(current);
      current = "";
    };
    for (const c of kids(e)) {
      const n = name(c);
      if (n === "num") continue;
      if (n === "heading") {
        const h = squash(inl(c)).trim();
        const isLevelHead = isLevel(name(e));
        // `(a) Heading.—Text`: the heading runs into the text.
        current = isLevelHead ? `${current.trimEnd()} ${h}` : `${current.trimEnd()}${current && !/—$/.test(current.trimEnd()) ? " " : ""}${h}`;
        if (!isLevelHead) flush();
        continue;
      }
      if (n === "content" || n === "chapeau" || n === "continuation" || n === "proviso") {
        const pieces = contentPieces(c);
        current = joinRun(current, pieces[0]);
        for (const p of pieces.slice(1)) {
          if (typeof p === "string") current = joinRun(current, p);
          else if (p.kind === "quote") {
            flush();
            quotedBlock(p.el);
            // The words after the block close its last line.
            current = lines.pop() ?? "";
          } else {
            flush();
            for (const item of kids(p.el)) {
              const d = kids(item).find((k) => name(k) === "designator");
              const l = kids(item).find((k) => name(k) === "label");
              line(`${d ? inl(d) : ""}${l ? inl(l) : ""}`);
            }
          }
        }
        if (n !== "chapeau") flush();
        continue;
      }
      // `(a)(1) Text`: a designator with nothing after it runs into its first subdivision's.
      const nestedNum = kids(c).find((k) => name(k) === "num");
      const ownLine = quoted && (nestedNum?.textContent ?? "").trimStart().startsWith("“");
      if (!ownLine && isLevel(n) && isLevel(name(e)) && current && /^“?(?:\([A-Za-z0-9]+\))+(?: .*\.—)?$/.test(current)) {
        const prefix = current;
        current = "";
        unit(c, quoted, prefix);
        continue;
      }
      flush();
      if (isLevel(n) || n === "section" || UNITS.has(n)) unit(c, quoted);
      else if (n === "appropriations") appropriations(c);
      else if (n === "quotedContent") quotedBlock(c);
      else {
        unsupported.add(n);
        line(inl(c));
      }
    }
    flush();
  };

  const joinRun = (a: string, b: string | { kind: string }) => {
    if (typeof b !== "string") return a;
    if (!a) return b;
    return /—$/.test(a) || /^[.,;:—]/.test(b.trimStart()) ? a + b.trimStart() : `${a.trimEnd()} ${b.trimStart()}`;
  };

  /** A content's text split at its quoted blocks and tables of contents. */
  const contentPieces = (c: Element): (string | { kind: "quote" | "toc"; el: Element })[] => {
    const out: (string | { kind: "quote" | "toc"; el: Element })[] = [""];
    for (let n = c.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 1 && (name(n as Element) === "quotedContent" || name(n as Element) === "toc")) {
        out.push({ kind: name(n as Element) === "toc" ? "toc" : "quote", el: n as Element }, "");
        continue;
      }
      const holder = (c.ownerDocument as Document).createElement("x");
      holder.appendChild(n.cloneNode(true));
      out[out.length - 1] = (out[out.length - 1] as string) + inl(holder as unknown as Element);
    }
    return out;
  };

  /** A quoted block: each of its provisions on its own line, each line beginning `“`. */
  const quotedBlock = (q: Element) => {
    const start = lines.length;
    for (let node = q.firstChild; node; node = node.nextSibling) {
      // Words directly inside the block, before or between its provisions: `“defined under—`.
      if (node.nodeType === 3 || node.nodeType === 4) {
        const t = squash(escapeInline((node as Text).data)).trim();
        if (t && t !== "”") line(t);
        continue;
      }
      if (node.nodeType !== 1) continue;
      const c = node as Element;
      const n = name(c);
      if (isLevel(n) || n === "section" || UNITS.has(n)) unit(c, true);
      else if (n === "content" || n === "p" || n === "chapeau") line(inl(c));
      else {
        unsupported.add(`quoted-${n}`);
        line(inl(c));
      }
    }
    for (let k = start; k < lines.length; k++)
      if (!lines[k].startsWith("“")) {
        unsupported.add("quote-mark-added");
        lines[k] = "“" + lines[k];
      }
  };

  const unit = (e: Element, quoted: boolean, prefix = "") => {
    const num = kids(e).find((c) => name(c) === "num");
    const head = prefix + (num ? squash(inl(num)).trim() : "").replace(/^“/, prefix ? "" : "“");
    const n = name(e);
    if (n === "section" || UNITS.has(n)) {
      const heading = kids(e).find((c) => name(c) === "heading");
      if (heading) {
        const h = squash(inl(heading)).trim();
        // `TITLE I` with its heading on a line of its own, as appropriations Acts print it.
        if (UNITS.has(n) && !/—$/.test(head)) {
          line(head);
          line(h);
        } else line(/—$/.test(head) ? head + h : `${head} ${h}`);
        const rest = e.ownerDocument!.createElement("x");
        for (const c of kids(e)) if (c !== num && c !== heading) rest.appendChild(c.cloneNode(true));
        block(rest as unknown as Element, "", quoted);
        return;
      }
    }
    block(e, head, quoted);
  };

  const appropriations = (e: Element) => {
    const level = e.getAttribute("level") ?? "major";
    const heading = kids(e).find((c) => name(c) === "heading");
    if (heading) line(`${level === "major" ? "" : `{${level}} `}${inl(heading)}`);
    const rest = e.ownerDocument!.createElement("x");
    for (const c of kids(e)) if (c !== heading) rest.appendChild(c.cloneNode(true));
    block(rest as unknown as Element, "", false);
  };

  for (const part of kids(root)) {
    const n = name(part);
    if (SKIPPED.has(n)) {
      if (n !== "meta") unsupported.add(n);
      continue;
    }
    if (n === "preface") {
      const ps = kids(part);
      for (let k = 0; k < ps.length; k++) {
        const p = ps[k];
        const pn = p.nodeName;
        if (pn === "distributionCode" || p.getAttribute("display") === "no") {
          unsupported.add(pn);
          continue;
        }
        if (pn === "dc:type" && ps[k + 1] && ps[k + 1].nodeName === "docNumber") {
          const t = squash(p.textContent ?? "").trim();
          line(`${t} ${squash(ps[k + 1].textContent ?? "").trim()}`);
          k++;
        } else if (pn === "action") for (const a of kids(p)) line(inl(a));
        else {
          if (!["congress", "session", "currentChamber", "dc:type", "docNumber"].includes(pn)) unsupported.add(pn);
          line(inl(p));
        }
      }
      continue;
    }
    if (n !== "main") {
      unsupported.add(n);
      continue;
    }
    const items = kids(part);
    for (let k = 0; k < items.length; k++) {
      const c = items[k];
      const cn = name(c);
      if (cn === "longTitle") {
        for (const t of kids(c)) line(inl(t));
      } else if (cn === "enactingFormula" || cn === "resolvingClause") {
        let t = inl(c);
        const next = items[k + 1];
        // An unnumbered first section runs into the clause: `…assembled, That …`.
        if (next && name(next) === "section" && !kids(next).some((x) => name(x) === "num")) {
          const content = kids(next).filter((x) => name(x) === "content" || name(x) === "chapeau");
          if (content.length === 1 && kids(next).every((x) => name(x) === "content" || name(x) === "chapeau" || isLevel(name(x)))) {
            const pieces = contentPieces(content[0]);
            if (pieces.length === 1) {
              t = `${squash(t).trim()} ${squash(pieces[0] as string).trim()}`;
              line(t);
              const rest = next.ownerDocument!.createElement("x");
              for (const x of kids(next)) if (x !== content[0]) rest.appendChild(x.cloneNode(true));
              block(rest as unknown as Element, "", false);
              k++;
              continue;
            }
          }
        }
        line(t);
      } else if (cn === "preamble") {
        for (const r of kids(c)) line(inl(r));
      } else if (cn === "section" || UNITS.has(cn)) unit(c, false);
      else if (cn === "appropriations") appropriations(c);
      else {
        unsupported.add(cn);
        line(inl(c));
      }
    }
  }
  return { text: lines.join("\n"), kind: name(root) === "resolution" ? "resolution" : "bill", unsupported: [...unsupported].sort() };
}
