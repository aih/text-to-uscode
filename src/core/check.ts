/**
 * The text-preservation check.
 *
 * Given the input, the XML the editor produced and the parser's certificate (for
 * each text node in document order, the input ranges it is made of, and the list
 * of markup tokens), the check re-reads the XML with an XML parser that shares no
 * code with the editor's parser and confirms:
 *
 *   0. every text node holds only characters XML 1.0 allows;
 *   1. the XML has exactly as many text nodes as the certificate has entries;
 *   2. each text node equals the input over its ranges, concatenated, code unit
 *      for code unit;
 *   3. all the ranges, taken in order, are non-empty, increasing and do not overlap;
 *   4. the ranges and the token ranges together cover the input exactly once.
 *
 * A text node has more than one range when a token sits inside it: the backslash
 * of an escape.
 *
 * Together these mean the XML's text is the input with the tokens removed: no
 * character added, dropped, changed or moved. The check is written to be small and
 * free of heuristics so that it can be proven separately (plan, stage 5).
 */

import { DOMParser } from "@xmldom/xmldom";
import type { Span, Token } from "./tree.js";

const XML_FORBIDDEN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export interface Certificate {
  /** For each text node, the input ranges it is made of. */
  spans: Span[][];
  tokens: Token[];
}

export interface CheckResult {
  ok: boolean;
  /** First failure, with the input offset where it was found when there is one. */
  failure?: { reason: string; offset?: number };
  textNodes: number;
}

export function check(input: string, xml: string, cert: Certificate): CheckResult {
  let nodes: string[];
  try {
    nodes = topLevelFiltered(xml);
  } catch (e) {
    return { ok: false, failure: { reason: (e as Error).message }, textNodes: 0 };
  }
  const fail = (reason: string, offset?: number): CheckResult => ({
    ok: false,
    failure: { reason, offset },
    textNodes: nodes.length,
  });

  const bad = nodes.findIndex((t) => XML_FORBIDDEN.test(t));
  if (bad >= 0) return fail(`text node ${bad}: contains a character XML 1.0 does not allow`);
  if (nodes.length !== cert.spans.length) {
    return fail(`XML has ${nodes.length} text nodes; the certificate lists ${cert.spans.length}`);
  }
  let previousEnd = 0;
  for (let i = 0; i < nodes.length; i++) {
    const pieces = cert.spans[i];
    if (!Array.isArray(pieces) || pieces.length === 0) return fail(`text node ${i}: no ranges`);
    let text = "";
    for (const [s, e] of pieces) {
      if (!(Number.isInteger(s) && Number.isInteger(e) && 0 <= s && s < e && e <= input.length)) {
        return fail(`text node ${i}: range [${s}, ${e}) is empty or outside the input`, s);
      }
      if (s < previousEnd) return fail(`text node ${i}: range starts before the previous one ends`, s);
      text += input.slice(s, e);
      previousEnd = e;
    }
    if (nodes[i] !== text) {
      return fail(`text node ${i}: text differs from the input over [${pieces[0][0]}, ${pieces[pieces.length - 1][1]})`, pieces[0][0]);
    }
  }

  // Coverage: every code unit in exactly one text range or token range.
  const ranges: Span[] = [...cert.spans.flat(), ...cert.tokens.map((t) => t.span)].sort((a, b) => a[0] - b[0]);
  let at = 0;
  for (const [s, e] of ranges) {
    if (s !== at) return fail(s > at ? `input [${at}, ${s}) is in no text node or token` : `input at ${s} is covered twice`, Math.min(s, at));
    if (e <= s) return fail(`empty range at ${s}`, s);
    at = e;
  }
  if (at !== input.length) return fail(`input [${at}, ${input.length}) is in no text node or token`, at);

  return { ok: true, textNodes: nodes.length };
}

/** Text nodes inside the sections; the newlines `serializeSections` writes between them are dropped. */
export function topLevelFiltered(xml: string): string[] {
  const errors: string[] = [];
  const doc = new DOMParser({
    onError: (level: string, msg: string) => {
      if (level !== "warning") errors.push(msg);
    },
  }).parseFromString(`<check-root>${xml}</check-root>`, "text/xml");
  if (errors.length) throw new Error(`XML not well formed: ${errors[0]}`);
  const root = doc.documentElement as unknown as Node;
  const out: string[] = [];
  const walk = (n: Node) => {
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 || c.nodeType === 4) out.push((c as Text).data);
      else if (c.nodeType === 1) walk(c);
    }
  };
  for (let c = root.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 1) walk(c);
    else if (c.nodeType === 3 && /\S/.test((c as Text).data)) out.push((c as Text).data);
  }
  return out;
}

