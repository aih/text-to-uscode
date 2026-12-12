/**
 * USLM section → typed text, the inverse of `parse`.
 *
 * Used to open existing law for editing and to test the parser against OLRC's own
 * markup: print a section, parse the text, compare the two trees. The printer tracks
 * the parser's stack of open provisions so that it writes a level override exactly
 * where the parser would otherwise infer a different level.
 *
 * Elements the surface syntax cannot express yet are flattened to their text and
 * named in `unsupported`; a section with any such name will not round-trip.
 */

import { type Level, isLevel } from "./designators.js";
import { escapeInline, leadingFootnotes } from "./inline.js";
import { NOTE_LINE_RE, topicFor } from "./notes.js";
import { HEADING_MAX, STATUS_RE } from "./parse.js";
import { type StackEntry, placeForced, resolve } from "./resolver.js";

export interface PrintResult {
  text: string;
  /** Element names or forms printed lossily. Empty when the print is exact. */
  unsupported: string[];
  /** Elements left out on purpose. Empty: notes are printed since stage 5. */
  excluded: string[];
}

const SECTION_LINE = /^\[?§/;
const DESIGNATOR_LINE = /^\((\*?)[A-Za-z0-9]+\1\)/;
const CREDIT_RE = /^\(.*\)$/;
const CREDIT_HINT_RE = /Stat\.|Pub\. L\.|R\.S\.|ch\. \d/;

function local(n: Node): string {
  return (n as Element).localName ?? n.nodeName;
}

function elementChildren(e: Element): Element[] {
  const out: Element[] = [];
  for (let c = e.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) out.push(c as Element);
  return out;
}

export function printSection(section: Element): PrintResult {
  const lines: string[] = [];
  const unsupported = new Set<string>();
  const excluded = new Set<string>();

  /** Text of an element whose children may only be text; anything else is recorded. */
  const flat = (e: Element, allowed: (c: Element) => boolean = () => false): string => {
    let s = "";
    for (let c = e.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 || c.nodeType === 4) s += (c as Text).data;
      else if (c.nodeType === 1) {
        if (!allowed(c as Element)) unsupported.add(local(c));
        s += flat(c as Element, () => false);
      }
    }
    return s;
  };

  /**
   * Text of an element in the inline syntax: `*italics*`, `[^1]` footnote
   * references, `[^1 text]` footnotes, escapes. Inside a heading `inline`
   * elements are written as their content. Other elements are flattened and recorded.
   */
  const inl = (e: Element, ctx: { footnote?: boolean; italic?: boolean; heading?: boolean; quote?: boolean } = {}): string => {
    let s = "";
    for (let c = e.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 || c.nodeType === 4) {
        s += escapeInline((c as Text).data, ctx.footnote);
        continue;
      }
      if (c.nodeType !== 1) continue;
      const k = c as Element;
      const name = local(k);
      if (name === "i" && !ctx.italic) {
        const raw = k.textContent ?? "";
        if (raw.length === 0 || /^\s/.test(raw) || /\s$/.test(raw)) unsupported.add("i-form");
        s += "*" + inl(k, { ...ctx, italic: true }) + "*";
      } else if (name === "ref" && k.getAttribute("class") === "footnoteRef") {
        const label = k.textContent ?? "";
        if (!/^[A-Za-z0-9]+$/.test(label) || elementChildren(k).length) unsupported.add("footnote-form");
        s += `[^${label}]`;
      } else if (name === "footnote" && !ctx.footnote) {
        const kids = elementChildren(k);
        const num = kids[0];
        const sup = num && local(num) === "num" ? elementChildren(num) : [];
        const label = sup.length === 1 && local(sup[0]) === "sup" ? (sup[0].textContent ?? "") : "";
        let body = "";
        let started = false;
        for (let n = k.firstChild; n; n = n.nextSibling) {
          if (n === num) {
            started = true;
            continue;
          }
          if (!started) {
            if (n.nodeType === 3 && !(n as Text).data.length) continue;
            unsupported.add("footnote-form");
          }
        }
        const rest = k.ownerDocument!.createElement("x");
        for (let n = num?.nextSibling ?? null; n; n = n.nextSibling) rest.appendChild(n.cloneNode(true));
        body = inl(rest as unknown as Element, { ...ctx, footnote: true });
        if (!/^[A-Za-z0-9]+$/.test(label) || num.firstChild !== sup[0] || !/^\s/.test(body)) unsupported.add("footnote-form");
        s += `[^${label}${body}]`;
      } else if (name === "quotedContent" && !ctx.quote && k.attributes.length === 0) {
        const inner = inl(k, { ...ctx, quote: true });
        const raw = k.textContent ?? "";
        if (!raw.startsWith("\u201c") || !raw.endsWith("\u201d") || !inner.startsWith("\u201c")) unsupported.add("quote-form");
        // The parser closes at the first `}` after a `”`; one inside would close early.
        if (/\u201d\}/.test(inner.slice(0, -1))) unsupported.add("quote-form");
        s += "{" + inner + "}";
      } else if (name === "inline" && ctx.heading) {
        s += inl(k, ctx);
      } else {
        unsupported.add(name);
        s += escapeInline(flat(k, () => true), ctx.footnote);
      }
    }
    return s;
  };

  const checkLine = (line: string, startsLine: boolean) => {
    if (line.length === 0) unsupported.add("empty-line");
    if (/[\r\n]/.test(line)) unsupported.add("newline-in-text");
    if (startsLine) {
      if (/^[ \t]/.test(line)) unsupported.add("leading-space");
      if (SECTION_LINE.test(line) || DESIGNATOR_LINE.test(line) || /^\^+ /.test(line) || /^\{[a-z]+\}\(/.test(line)) {
        unsupported.add("line-looks-like-markup");
      }
      if (CREDIT_RE.test(line) && CREDIT_HINT_RE.test(line)) unsupported.add("line-looks-like-credit");
    }
  };

  /** A paragraph of a note: only a section line or a note line would be read otherwise. */
  const checkNoteLine = (line: string) => {
    if (line.length === 0) unsupported.add("empty-line");
    if (/[\r\n]/.test(line)) unsupported.add("newline-in-text");
    if (/^[ \t]/.test(line)) unsupported.add("leading-space");
    if (SECTION_LINE.test(line) || NOTE_LINE_RE.test(line)) unsupported.add("line-looks-like-markup");
  };

  const printNotes = (notes: Element) => {
    if (notes.getAttribute("type") !== "uscNote" || Array.from(notes.attributes).some((a) => !["type", "id", "style", "class"].includes(a.name) && !a.name.startsWith("xmlns"))) {
      unsupported.add("notes-form");
    }
    for (let c = notes.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 && /\S/.test((c as Text).data)) unsupported.add("notes-text");
    }
    if (elementChildren(notes).length === 0) unsupported.add("notes-empty");
    for (const note of elementChildren(notes)) {
      if (local(note) !== "note") {
        unsupported.add(local(note));
        continue;
      }
      const role = note.getAttribute("role");
      const cross = role === "crossHeading";
      if (role !== null && !cross) unsupported.add("note-role");
      if (Array.from(note.attributes).some((a) => !["topic", "role", "id", "style", "class"].includes(a.name) && !a.name.startsWith("xmlns"))) {
        unsupported.add("note-form");
      }
      const topic = note.getAttribute("topic");
      if (!topic || !/^[A-Za-z]+$/.test(topic)) unsupported.add("note-topic");
      for (let c = note.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3 && /\S/.test((c as Text).data)) unsupported.add("note-text");
      }
      const kids = elementChildren(note);
      const headingEl = kids[0] && local(kids[0]) === "heading" ? kids[0] : null;
      let heading = headingEl ? inl(headingEl, { heading: true }) : "";
      if (headingEl && heading.length === 0) unsupported.add("note-heading-form");
      if (/^\{[A-Za-z]+\}( |$)/.test(heading)) heading = "\\" + heading;
      if (/[\r\n]/.test(heading)) unsupported.add("newline-in-text");
      const named = topic && (!headingEl || topicFor(heading, cross) !== topic) ? `{${topic}}` : "";
      const mark = cross ? "##" : "###";
      lines.push([mark, named, heading].filter((x) => x).join(" ") || mark);
      if (!named && !headingEl) unsupported.add("note-topic");
      for (const k of kids) {
        if (k === headingEl) continue;
        if (local(k) !== "p" || k.attributes.length > Array.from(k.attributes).filter((a) => ["id", "style", "class"].includes(a.name)).length) {
          unsupported.add(local(k) === "p" ? "p-form" : local(k));
          continue;
        }
        const t = inl(k);
        checkNoteLine(t);
        lines.push(t);
      }
    }
  };

  /** Lines of a content, chapeau or continuation element. */
  const blockLines = (b: Element): string[] => {
    const kids = elementChildren(b);
    let hasText = false;
    for (let c = b.firstChild; c; c = c.nextSibling) if (c.nodeType === 3 && (c as Text).data.length) hasText = true;
    if (kids.length > 0 && !hasText && kids.every((k) => local(k) === "p")) {
      if (kids.length === 1) unsupported.add("single-p");
      return kids.map((p) => inl(p));
    }
    return [inl(b)];
  };

  const stack: StackEntry[] = [];

  const numOf = (e: Element): Element | undefined => elementChildren(e).find((c) => local(c) === "num");

  const printProvision = (p: Element, level: Level, ownerIndex: number) => {
    if (p.hasAttribute("status")) unsupported.add("status-form");
    const num = numOf(p);
    const d = num?.getAttribute("value") ?? "";
    // The designator, then any footnotes OLRC writes inside the num.
    let first = num?.firstChild ?? null;
    let numText = first && first.nodeType === 3 ? (first as Text).data : "";
    // (<i>l</i>) : an italic designator.
    const it = first?.nextSibling;
    if (numText === "(" && it && it.nodeType === 1 && local(it) === "i" && it.textContent === d && it.nextSibling?.nodeType === 3) {
      const close = (it.nextSibling as Text).data;
      if (/^\)[ \u00a0\u2009\u202f]?$/.test(close)) {
        numText = `(*${d}*${close}`;
        first = it.nextSibling;
      }
    }
    const plainNum = numText.replace(/^\(\*(\w+)\*\)/, "($1)");
    let numTail = "";
    if (num) {
      const rest = num.ownerDocument!.createElement("x");
      for (let n = first?.nextSibling ?? null; n; n = n.nextSibling) rest.appendChild(n.cloneNode(true));
      numTail = inl(rest as unknown as Element);
      if (leadingFootnotes(numTail) !== numTail.length) unsupported.add("num-form");
    }
    if (!num || !new RegExp(`^\\(${d}\\)[ \\u00a0\\u2009\\u202f]?$`).test(plainNum)) unsupported.add("num-form");

    let override = "";
    const r = resolve(stack, d);
    if (!r || r.level !== level || r.parentIndex !== ownerIndex) {
      if (placeForced(stack, level) !== ownerIndex) unsupported.add("unprintable-structure");
      override = `{${level}}`;
    }
    stack.splice(ownerIndex + 1);
    stack.push({ level, designator: d });
    const myIndex = stack.length - 1;

    let line: string | null = override + numText + numTail;
    /** A heading or body text that begins with a footnote would be read into the num. */
    const afterNum = (t: string) => {
      if (line !== override + numText + numTail) return;
      if (leadingFootnotes(t) > 0) unsupported.add("footnote-position");
      // `(5)` then ` Heading`: the parser would read the space into the num.
      if (!numTail && !/[ \u00a0\u2009\u202f]$/.test(numText) && /^[ \u00a0\u2009\u202f]/.test(t)) unsupported.add("num-form");
    };
    let headed = false;
    const emit = () => {
      if (line !== null) {
        lines.push(line);
        line = null;
      }
    };

    for (const c of elementChildren(p)) {
      const name = local(c);
      if (name === "num") continue;
      if (name === "heading" && line !== null) {
        const text = inl(c, { heading: true });
        const h = text.indexOf(".—");
        if (!text.endsWith(".—") || h !== text.length - 2 || h === 0 || h > HEADING_MAX) unsupported.add("heading-form");
        afterNum(text);
        line += text;
        headed = true;
        continue;
      }
      if ((name === "content" || name === "chapeau") && line !== null) {
        const [first, ...rest] = blockLines(c);
        if (!headed && first.slice(0, HEADING_MAX + 1).indexOf(".—") > 0) unsupported.add("false-heading");
        if (!headed && !/[ \u00a0\u2009\u202f]$/.test(numText) && !numTail) unsupported.add("num-form");
        afterNum(first);
        line += first;
        emit();
        for (const l of rest) {
          checkLine(l, true);
          lines.push(l);
        }
        continue;
      }
      emit();
      if (isLevel(name)) printProvision(c, name, myIndex);
      else if (name === "continuation") printContinuation(c, myIndex);
      else unsupported.add(name);
    }
    emit();
  };

  const printContinuation = (c: Element, ownerIndex: number) => {
    const carets = stack.length - 1 - ownerIndex;
    if (carets < 1) unsupported.add("continuation-position");
    stack.splice(ownerIndex + 1);
    const [first, ...rest] = blockLines(c);
    lines.push("^".repeat(Math.max(carets, 1)) + " " + first);
    for (const l of rest) {
      checkLine(l, true);
      lines.push(l);
    }
  };

  // The section itself.
  const num = numOf(section);
  const numText = num ? flat(num) : "";
  let value = num?.getAttribute("value") ?? "";
  if (num && num.hasAttribute("startValue")) {
    const m = /^\[?§§\s*(\d[^\s,]*?)((?:,? (?:and |to |through )?\d[^\s,]*?)*)\.( )?$/.exec(numText);
    const words = m ? m[2].split(/[\s,]+/).filter((w) => w && !["and", "to", "through"].includes(w)) : [];
    const end = words.length ? words[words.length - 1] : m?.[1];
    if (!m || m[1] !== num.getAttribute("startValue") || end !== num.getAttribute("endValue") || num.hasAttribute("value")) {
      unsupported.add("section-num-form");
    }
    value = `${num.getAttribute("startValue")}...${num.getAttribute("endValue")}`;
  } else if (!num || !/^\[?§(?!§)\s*\S+?\.( )?$/.test(numText)) unsupported.add("section-num-form");
  stack.push({ level: "section", designator: value });
  const headingEl = elementChildren(section).find((c) => local(c) === "heading");
  const derived = headingEl ? STATUS_RE.exec(flat(headingEl))?.[1].toLowerCase() : undefined;
  if ((section.getAttribute("status") || undefined) !== derived) unsupported.add("status-form");
  let first = numText;
  let afterNotes = false;
  for (const c of elementChildren(section)) {
    const name = local(c);
    if (name === "num") continue;
    if (afterNotes) unsupported.add(name === "notes" ? "notes-twice" : "after-notes");
    if (name === "heading") {
      first += inl(c);
      continue;
    }
    if (first !== null) {
      lines.push(first);
      first = null as unknown as string;
    }
    if (name === "content" || name === "chapeau") {
      for (const l of blockLines(c)) {
        checkLine(l, true);
        lines.push(l);
      }
    } else if (isLevel(name)) {
      printProvision(c, name, 0);
    } else if (name === "continuation") {
      printContinuation(c, 0);
    } else if (name === "sourceCredit") {
      const t = inl(c);
      if (!(CREDIT_RE.test(t) && CREDIT_HINT_RE.test(t))) unsupported.add("credit-form");
      lines.push(t);
    } else if (name === "notes") {
      printNotes(c);
      afterNotes = true;
    } else {
      unsupported.add(name);
    }
  }
  if (first !== null) lines.push(first);

  return { text: lines.join("\n"), unsupported: [...unsupported].sort(), excluded: [...excluded] };
}

