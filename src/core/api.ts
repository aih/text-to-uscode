/**
 * The core as two functions with no DOM: typed text to USLM 2, and USLM 2 to
 * typed text. They run in a browser, a worker or Node, so a host's back end can
 * convert and check what its users save.
 */

import { type DocumentKind, billSections, serializeBillDocument } from "./bill.js";
import { draftingChecks } from "./drafting.js";
import { compile } from "./index.js";
import { printSection } from "./print.js";
import { problemsOf } from "./problems.js";
import { serializeDocument } from "./serialize.js";
import { codeSections, parseXml } from "./xml.js";

export interface UslmProblem {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  /** Range in the typed text, in UTF-16 code units. */
  from: number;
  to: number;
}

export interface ToUslmResult {
  /** The sections as USLM 2 XML, without a document wrapper. */
  xml: string;
  /** `code` for sections of the Code; `bill`, `resolution` or `amendment` for a measure. */
  kind: DocumentKind;
  /** A whole USLM 2 document: `<uscDoc>` holding the sections, or the `<bill>` or `<resolution>` with its `meta`. */
  document: string;
  /** True when the XML holds exactly the typed text: nothing added, dropped or moved. */
  ok: boolean;
  /** Why the text check failed, when it did. */
  failure?: string;
  /** Parser findings and drafting checks, in text order. */
  problems: UslmProblem[];
  /** Number of sections parsed: the Code's sections, or the measure's own sections outside quoted blocks. */
  sections: number;
}

/**
 * Typed text → USLM 2. `title` is the title number used in `@identifier`s (`42` gives `/us/usc/t42/…`).
 * `kind` is read from the text's first lines unless given.
 */
export function toUslm(text: string, options: { title?: string; kind?: DocumentKind | "auto" } = {}): ToUslmResult {
  const title = options.title ?? "1";
  const c = compile(text, { title, kind: options.kind });
  return {
    xml: c.xml,
    kind: c.kind,
    document: c.bill ? serializeBillDocument(c.parse.sections[0], c.bill) : serializeDocument(c.parse.sections, title),
    ok: c.check.ok,
    failure: c.check.failure?.reason,
    problems: problemsOf(c.parse, draftingChecks).map((d) => ({ severity: d.severity, code: d.code, message: d.message, from: d.span[0], to: d.span[1] })),
    sections: c.bill ? billSections(c.parse.sections[0]).length : c.parse.sections.length,
  };
}

export interface FromUslmResult {
  /** Typed text for every code section, one after another. */
  text: string;
  /** Title number of the first section's `@identifier`, when there is one. */
  title?: string;
  /** Elements or forms the typed text cannot express yet; empty when the text converts back to the same XML. */
  unsupported: string[];
  /** Number of code sections printed. */
  sections: number;
}

/** USLM 2 → typed text. Takes a whole `<uscDoc>` or one or more `<section>` elements. */
export function fromUslm(xml: string): FromUslmResult {
  const whole = /^\s*<\?xml/.test(xml) || /<uscDoc[\s>]/.test(xml.slice(0, 2000));
  const doc = parseXml(
    whole ? xml : `<x xmlns="http://schemas.gpo.gov/xml/uslm">${xml.replace(/ xmlns="http:\/\/schemas\.gpo\.gov\/xml\/uslm"/g, "")}</x>`,
  );
  const printed = codeSections(doc).map((s) => printSection(s));
  return {
    text: printed.map((p) => p.text).join("\n"),
    title: /identifier="\/us\/usc\/t([0-9]+[a-z]?)\//.exec(xml)?.[1],
    unsupported: [...new Set(printed.flatMap((p) => p.unsupported))].sort(),
    sections: printed.length,
  };
}
