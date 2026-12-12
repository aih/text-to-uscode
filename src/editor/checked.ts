import type { CheckResult } from "../core/check.js";
import type { DraftingDiagnostic } from "../core/drafting.js";

/** What the checks worker returns for one version of the typed text. */
export interface CheckedVersion {
  version: number;
  xml: string;
  check: CheckResult;
  tokens: number;
  problems: DraftingDiagnostic[];
  ms: number;
}
