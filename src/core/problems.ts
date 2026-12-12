/** The problems the page lists: parser diagnostics other than readings, and the drafting checks, in text order. */

import type { DraftingDiagnostic } from "./drafting.js";
import type { ParseResult } from "./parse.js";

export function problemsOf(r: ParseResult, checks: (r: ParseResult) => DraftingDiagnostic[]): DraftingDiagnostic[] {
  return [...r.diagnostics.filter((d) => d.code !== "ambiguous"), ...checks(r)].sort((a, b) => a.span[0] - b.span[0]);
}
