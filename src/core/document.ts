/** The parse of any kind of document, and the whole USLM document for it. */

import { type AmendmentInfo, type AmendmentParseResult, isAmendmentRoot, parseAmendment, serializeAmendmentDocument } from "./amendment.js";
import { type BillInfo, type BillParseResult, type DocumentKind, isBillRoot, parseBill, serializeBillDocument } from "./bill.js";
import type { ParseOptions, ParseResult } from "./parse.js";
import { serializeDocument } from "./serialize.js";

/** A bill, resolution or amendment. */
export function parseMeasure(input: string, kind: Exclude<DocumentKind, "code">, options: ParseOptions = {}): BillParseResult | AmendmentParseResult {
  if (kind === "amendment") return parseAmendment(input, options);
  return parseBill(input, { ...options, kind: kind === "resolution" ? "resolution" : undefined });
}

export const billInfoOf = (parse: ParseResult): BillInfo | undefined =>
  isBillRoot(parse.sections[0]) && !isAmendmentRoot(parse.sections[0]) ? (parse as BillParseResult).bill : undefined;

export const amendmentInfoOf = (parse: ParseResult): AmendmentInfo | undefined =>
  isAmendmentRoot(parse.sections[0]) ? (parse as AmendmentParseResult).amendment : undefined;

/** `<uscDoc>` of sections, a `<bill>` or `<resolution>` with `meta`, or an `<amendment>` with `amendMeta`. */
export function wholeDocument(parse: ParseResult, title: string): string {
  const amendment = amendmentInfoOf(parse);
  if (amendment) return serializeAmendmentDocument(parse.sections[0], amendment);
  const bill = billInfoOf(parse);
  return bill ? serializeBillDocument(parse.sections[0], bill) : serializeDocument(parse.sections, title);
}
