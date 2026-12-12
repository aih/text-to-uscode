import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateXML } from "xmllint-wasm";
import { SCHEMA_FILES, type ValidationResult, validateWith } from "../src/core/schema-files.js";

export const ROOT = join(import.meta.dirname, "..");

const files: Record<string, string> = {};
for (const f of SCHEMA_FILES) files[f] = readFileSync(join(ROOT, "schema/uslm-2.1.0", f), "utf8");

export function validate(xml: string): Promise<ValidationResult> {
  return validateWith(validateXML as never, files, xml);
}

export function fixture(name: string): string {
  return readFileSync(join(ROOT, "fixtures", name), "utf8");
}
