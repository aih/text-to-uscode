/** One call from text to checked XML. */

import { type Certificate, type CheckResult, check } from "./check.js";
import { type BillInfo, type DocumentKind, detectKind, parseBill } from "./bill.js";
import { type ParseOptions, type ParseResult, parse } from "./parse.js";
import { serializeSections } from "./serialize.js";
import { piecesOf, textNodes } from "./tree.js";

export interface Compiled {
  parse: ParseResult;
  xml: string;
  /** For each text node of `xml`, its input ranges, and the markup tokens: what `check` reads. */
  certificate: Certificate;
  check: CheckResult;
  /** The kind of document compiled, and for a bill or resolution what its preface says. */
  kind: DocumentKind;
  bill?: BillInfo;
}

export interface CompileOptions extends ParseOptions {
  /** `auto` (the default) reads the kind from the first lines (`detectKind`). */
  kind?: DocumentKind | "auto";
}

export function compile(input: string, options: CompileOptions = {}, parser?: { parse: typeof parse }): Compiled {
  const { kind: asked, ...rest } = options;
  const kind = !asked || asked === "auto" ? detectKind(input) : asked;
  if (kind !== "code") {
    const result = parseBill(input, { ...rest, kind: kind === "resolution" ? "resolution" : undefined });
    const xml = serializeSections(result.sections);
    const certificate = { spans: textNodes(result.sections).map(piecesOf), tokens: result.tokens };
    return { parse: result, xml, certificate, check: check(input, xml, certificate), kind, bill: result.bill };
  }
  const result = (parser ?? { parse }).parse(input, rest);
  const xml = serializeSections(result.sections);
  const certificate = { spans: textNodes(result.sections).map(piecesOf), tokens: result.tokens };
  return { parse: result, xml, certificate, check: check(input, xml, certificate), kind };
}

export { parse, check, serializeSections };
export * from "./tree.js";
