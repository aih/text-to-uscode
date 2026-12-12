/**
 * The USLM 2.1.0 schema set, as committed under `schema/uslm-2.1.0/` from
 * github.com/usgpo/uslm (`main`). One change from upstream: `uslm-2.1.0.xsd`
 * imports `uslm-meta-senate.xsd` from the local copy instead of senate.gov.
 */

/**
 * `uslm-2.1.0-browser.xsd` is `uslm-2.1.0.xsd` with MathML 3 replaced by
 * `mathml3-stub.xsd`: libxml2 2.13, which xmllint-wasm compiles, rejects MathML 3's
 * content models (see the stub's comment). The native check in CI uses the real set.
 */
export const MAIN_SCHEMA = "uslm-2.1.0-browser.xsd";

export const SCHEMA_FILES = [
  "uslm-2.1.0-browser.xsd",
  "uslm-components-2.1.0.xsd",
  "uslm-table-module-2.1.0.xsd",
  "uslm-meta-senate.xsd",
  "mathml3-stub.xsd",
  "dc.xsd",
  "dcmitype.xsd",
  "dcterms.xsd",
  "xml.xsd",
  "xhtml-1.0.xsd",
  "xhtml-datatypes-1.xsd",
] as const;

export interface ValidationResult {
  valid: boolean;
  errors: { message: string; line?: number }[];
}

type ValidateFn = (opts: {
  xml: { fileName: string; contents: string }[];
  schema: string[] | { fileName: string; contents: string }[];
  preload?: { fileName: string; contents: string }[];
}) => Promise<{ valid: boolean; errors: { message: string; loc?: { lineNumber: number } | null }[] }>;

/** Validate a USLM document with libxml2 (xmllint-wasm), given the schema files by name. */
export async function validateWith(
  validateXML: ValidateFn,
  files: Record<string, string>,
  xml: string,
): Promise<ValidationResult> {
  const result = await validateXML({
    xml: [{ fileName: "document.xml", contents: xml }],
    schema: [{ fileName: MAIN_SCHEMA, contents: files[MAIN_SCHEMA] }],
    preload: SCHEMA_FILES.filter((f) => f !== MAIN_SCHEMA).map((f) => ({ fileName: f, contents: files[f] })),
  });
  return {
    valid: result.valid,
    errors: result.errors.map((e) => ({ message: e.message, line: e.loc?.lineNumber })),
  };
}
