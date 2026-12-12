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
import { HEADING_MAX, STATUS_RE } from "./parse.js";
import { type StackEntry, placeForced, resolve } from "./resolver.js";

export interface PrintResult {
  text: string;
  /** Element names or forms printed lossily. Empty when the print is exact. */
  unsupported: string[];
  /** Elements left out on purpose (`notes`). */
  excluded: string[];
}

const SECTION_LINE = /^§(?!§)/;
const DESIGNATOR_LINE = /^\([A-Za-z0-9]+\)/;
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

  /** Lines of a content, chapeau or continuation element. */
  const blockLines = (b: Element): string[] => {
    const kids = elementChildren(b);
    let hasText = false;
    for (let c = b.firstChild; c; c = c.nextSibling) if (c.nodeType === 3 && (c as Text).data.length) hasText = true;
    if (kids.length > 0 && !hasText && kids.every((k) => local(k) === "p")) {
      if (kids.length === 1) unsupported.add("single-p");
      return kids.map((p) => flat(p));
    }
    return [flat(b)];
  };

  const stack: StackEntry[] = [];

  const numOf = (e: Element): Element | undefined => elementChildren(e).find((c) => local(c) === "num");

  const printProvision = (p: Element, level: Level, ownerIndex: number) => {
    if (p.hasAttribute("status")) unsupported.add("status-form");
    const num = numOf(p);
    const d = num?.getAttribute("value") ?? "";
    const numText = num ? flat(num) : "";
    if (!num || numText !== `(${d}) ` && numText !== `(${d})`) unsupported.add("num-form");

    let override = "";
    const r = resolve(stack, d);
    if (!r || r.level !== level || r.parentIndex !== ownerIndex) {
      if (placeForced(stack, level) !== ownerIndex) unsupported.add("unprintable-structure");
      override = `{${level}}`;
    }
    stack.splice(ownerIndex + 1);
    stack.push({ level, designator: d });
    const myIndex = stack.length - 1;

    let line: string | null = override + numText;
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
        const kids = elementChildren(c);
        const last = kids[kids.length - 1];
        const okForm = kids.length === 1 && c.lastChild === last && flat(last) === ".—" && local(last) === "inline";
        if (!okForm) {
          unsupported.add("heading-form");
          line += flat(c);
        } else {
          let headingText = "";
          for (let n = c.firstChild; n && n !== last; n = n.nextSibling) {
            if (n.nodeType === 3) headingText += (n as Text).data;
            else unsupported.add(local(n));
          }
          if (headingText.length === 0 || headingText.length > HEADING_MAX || headingText.includes(".—")) {
            unsupported.add("heading-form");
          }
          line += headingText + ".—";
        }
        headed = true;
        continue;
      }
      if ((name === "content" || name === "chapeau") && line !== null) {
        const [first, ...rest] = blockLines(c);
        if (!headed && first.slice(0, HEADING_MAX + 1).indexOf(".—") > 0) unsupported.add("false-heading");
        if (!headed && !numText.endsWith(" ")) unsupported.add("num-form");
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
  const value = num?.getAttribute("value") ?? "";
  const numText = num ? flat(num) : "";
  if (!num || !/^§(?!§)\s*\S+?\.( )?$/.test(numText)) unsupported.add("section-num-form");
  stack.push({ level: "section", designator: value });
  const headingEl = elementChildren(section).find((c) => local(c) === "heading");
  const derived = headingEl ? STATUS_RE.exec(flat(headingEl))?.[1].toLowerCase() : undefined;
  if ((section.getAttribute("status") || undefined) !== derived) unsupported.add("status-form");
  let first = numText;
  for (const c of elementChildren(section)) {
    const name = local(c);
    if (name === "num") continue;
    if (name === "heading") {
      first += flat(c);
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
      const t = flat(c);
      if (!(CREDIT_RE.test(t) && CREDIT_HINT_RE.test(t))) unsupported.add("credit-form");
      lines.push(t);
    } else if (name === "notes") {
      excluded.add("notes");
    } else {
      unsupported.add(name);
    }
  }
  if (first !== null) lines.push(first);

  return { text: lines.join("\n"), unsupported: [...unsupported].sort(), excluded: [...excluded] };
}

