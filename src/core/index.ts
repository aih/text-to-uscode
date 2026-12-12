/** One call from text to checked XML. */

import { type CheckResult, check } from "./check.js";
import { type ParseOptions, type ParseResult, parse } from "./parse.js";
import { serializeSections } from "./serialize.js";
import { piecesOf, textNodes } from "./tree.js";

export interface Compiled {
  parse: ParseResult;
  xml: string;
  check: CheckResult;
}

export function compile(input: string, options: ParseOptions = {}, parser?: { parse: typeof parse }): Compiled {
  const result = (parser ?? { parse }).parse(input, options);
  const xml = serializeSections(result.sections);
  const spans = textNodes(result.sections).map(piecesOf);
  return { parse: result, xml, check: check(input, xml, { spans, tokens: result.tokens }) };
}

export { parse, check, serializeSections };
export * from "./tree.js";
