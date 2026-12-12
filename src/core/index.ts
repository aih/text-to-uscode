/** One call from text to checked XML. */

import { type Certificate, type CheckResult, check } from "./check.js";
import { type ParseOptions, type ParseResult, parse } from "./parse.js";
import { serializeSections } from "./serialize.js";
import { piecesOf, textNodes } from "./tree.js";

export interface Compiled {
  parse: ParseResult;
  xml: string;
  /** For each text node of `xml`, its input ranges, and the markup tokens: what `check` reads. */
  certificate: Certificate;
  check: CheckResult;
}

export function compile(input: string, options: ParseOptions = {}, parser?: { parse: typeof parse }): Compiled {
  const result = (parser ?? { parse }).parse(input, options);
  const xml = serializeSections(result.sections);
  const certificate = { spans: textNodes(result.sections).map(piecesOf), tokens: result.tokens };
  return { parse: result, xml, certificate, check: check(input, xml, certificate) };
}

export { parse, check, serializeSections };
export * from "./tree.js";
