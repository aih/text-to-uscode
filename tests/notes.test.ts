import { describe, expect, it } from "vitest";
import { draftingChecks } from "../src/core/drafting.js";
import { compile } from "../src/core/index.js";
import { parse } from "../src/core/parse.js";
import { printSection } from "../src/core/print.js";
import { canonical, codeSections, parseXml } from "../src/core/xml.js";
import { topicFor } from "../src/core/notes.js";

function xml(input: string): string {
  const out = compile(input, { title: "1" });
  expect(out.check.ok, out.check.failure?.reason).toBe(true);
  return out.xml;
}

const sections = (x: string) => codeSections(parseXml(`<x xmlns="http://schemas.gpo.gov/xml/uslm">${x.replaceAll(' xmlns="http://schemas.gpo.gov/xml/uslm"', "")}</x>`));

const SECTION = [
  "§ 7. Definitions",
  "The text.",
  "(Pub. L. 101–1, 104 Stat. 1.)",
  "## Editorial Notes",
  "### Amendments",
  "2019—Pub. L. 116–9 substituted {“parish”} for {“county”}.",
  "### {codification} Prior law",
  "The section was enacted as part of title I.",
  "## Statutory Notes and Related Subsidiaries",
  "### Effective Date of 2019 Amendment",
  "Amendment by Pub. L. 116–9 effective on date of enactment.",
].join("\n");

describe("notes", () => {
  it("parses note lines into a notes element after the source credit", () => {
    const out = xml(SECTION);
    expect(out).toContain(
      '<sourceCredit>(Pub. L. 101–1, 104 Stat. 1.)</sourceCredit><notes type="uscNote">' +
        '<note topic="editorialNote" role="crossHeading"><heading>Editorial Notes</heading></note>' +
        '<note topic="amendments"><heading>Amendments</heading><p>2019—Pub. L. 116–9 substituted <quotedContent>“parish”</quotedContent> for <quotedContent>“county”</quotedContent>.</p></note>' +
        '<note topic="codification"><heading>Prior law</heading><p>The section was enacted as part of title I.</p></note>' +
        '<note topic="statutoryNotes" role="crossHeading"><heading>Statutory Notes and Related Subsidiaries</heading></note>' +
        '<note topic="effectiveDateOfAmendment"><heading>Effective Date of 2019 Amendment</heading>',
    );
  });

  it("reads every line after a note line as a paragraph of the note", () => {
    const out = xml("§ 1. H\n### Amendments\n(a) In general.—Text.\n(Pub. L. 1–2, 3 Stat. 4.)");
    expect(out).toContain("<p>(a) In general.—Text.</p><p>(Pub. L. 1–2, 3 Stat. 4.)</p>");
    expect(out).not.toContain("<subsection");
  });

  it("closes open provisions before the notes", () => {
    const out = xml("§ 1. H\n(a) One.\n(b) Two.\n### {miscellaneous}\nA note.");
    expect(out).toMatch(/<\/subsection><notes type="uscNote"><note topic="miscellaneous"><p>A note\.<\/p><\/note><\/notes><\/section>$/);
  });

  it("starts the next section at a § line", () => {
    const out = compile("§ 1. A\n### Amendments\nText.\n§ 2. B\nBody.", { title: "1" });
    expect(out.parse.sections).toHaveLength(2);
  });

  it("names topics from headings", () => {
    expect(topicFor("Editorial Notes", true)).toBe("editorialNote");
    expect(topicFor("Short Title of 2019 Amendment", false)).toBe("shortTitleOfAmendment");
    expect(topicFor("Report to Congress", false)).toBe("miscellaneous");
  });

  it("prints notes and reads them back to the same tree", () => {
    const [s] = sections(xml(SECTION));
    const printed = printSection(s);
    expect(printed.unsupported).toEqual([]);
    expect(printed.text).toBe(SECTION);
    const [back] = sections(xml(printed.text));
    expect(canonical(back)).toBe(canonical(s));
  });

  it("writes a topic the heading does not imply, and escapes a heading that looks like one", () => {
    const x = '<section xmlns="http://schemas.gpo.gov/xml/uslm" identifier="/us/usc/t1/s1"><num value="1">§ 1. </num><notes type="uscNote">' +
      '<note topic="miscellaneous"><heading>Amendments</heading></note>' +
      '<note topic="miscellaneous"><heading>{codification} x</heading></note></notes></section>';
    const [s] = sections(x);
    const printed = printSection(s);
    expect(printed.text).toBe("§ 1. \n### {miscellaneous} Amendments\n### \\{codification} x");
    const [back] = sections(xml(printed.text));
    expect(canonical(back)).toBe(canonical(s));
  });

  it("flags tables and block quotations in notes as unsupported", () => {
    const x = '<section xmlns="http://schemas.gpo.gov/xml/uslm" identifier="/us/usc/t1/s1"><num value="1">§ 1. </num><notes type="uscNote">' +
      '<note topic="amendments"><heading>Amendments</heading><table/></note></notes></section>';
    expect(printSection(sections(x)[0]).unsupported).toContain("table");
  });

  it("drafting checks: unknown topic, empty note, a source credit typed after the notes", () => {
    const ds = draftingChecks(parse("§ 1. H\nText.\n### {bogus} Thing\n### Amendments\n(Pub. L. 1–2, 3 Stat. 4.)", { title: "1" }));
    const codes = ds.map((d) => d.code);
    expect(codes).toContain("note-topic");
    expect(codes).toContain("empty-note");
    expect(codes).toContain("credit-after-notes");
  });
});
