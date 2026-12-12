import { describe, expect, it } from "vitest";
import { compile } from "../src/core/index.js";

const NS = ' xmlns="http://schemas.gpo.gov/xml/uslm"';

function xml(input: string, title = "1"): string {
  const out = compile(input, { title });
  expect(out.check.ok, out.check.failure?.reason).toBe(true);
  return out.xml;
}

describe("parse", () => {
  it("parses a section with content and a source credit", () => {
    const input = [
      "§ 2. “County” as including “parish”, and so forth",
      "The word “county” includes a parish.",
      "(July 30, 1947, ch. 388, 61 Stat. 633.)",
    ].join("\n");
    expect(xml(input)).toBe(
      `<section${NS} identifier="/us/usc/t1/s2"><num value="2">§ 2. </num>` +
        "<heading>“County” as including “parish”, and so forth</heading>" +
        "<content>The word “county” includes a parish.</content>" +
        "<sourceCredit>(July 30, 1947, ch. 388, 61 Stat. 633.)</sourceCredit></section>",
    );
  });

  it("splits a provision heading at .— and keeps the dash as text", () => {
    const out = xml("§ 5. H\n(a) In general.—The text.");
    expect(out).toContain(
      '<subsection identifier="/us/usc/t1/s5/a"><num value="a">(a) </num>' +
        '<heading class="smallCaps">In general<inline class="noSmallCaps">.—</inline></heading>' +
        "<content>The text.</content></subsection>",
    );
  });

  it("makes body text before children a chapeau", () => {
    const out = xml("§ 5. H\nIn this section—\n(1) one; and\n(2) two.");
    expect(out).toContain("<chapeau>In this section—</chapeau><paragraph");
    expect(out).toContain('<paragraph identifier="/us/usc/t1/s5/2"><num value="2">(2) </num><content>two.</content></paragraph>');
  });

  it("nests by the designator ladder and builds identifiers", () => {
    const out = xml("§ 9. H\n(a) A—\n(1) B—\n(A) C—\n(i) D.");
    expect(out).toContain('identifier="/us/usc/t1/s9/a/1/A/i"');
    expect(out).toMatch(/<clause identifier="\/us\/usc\/t1\/s9\/a\/1\/A\/i">/);
  });

  it("writes several body lines as one p each", () => {
    const out = xml("§ 3. H\nFirst.\nSecond.");
    expect(out).toContain("<content><p>First.</p><p>Second.</p></content>");
  });

  it("attaches a ^ line to the provision above the innermost one", () => {
    const out = xml("§ 4. H\n(a) A—\n(1) one; and\n(2) two,\n^ after the list.");
    expect(out).toContain("</paragraph><continuation>after the list.</continuation></subsection>");
  });

  it("forces a level with an override", () => {
    const parsed = compile("§ 4. H\n(a) A—\n{clause}(i) forced.", { title: "1" });
    expect(parsed.check.ok).toBe(true);
    expect(parsed.xml).toContain('<clause identifier="/us/usc/t1/s4/a/i">');
    expect(parsed.parse.tokens.some((t) => t.kind === "override")).toBe(true);
  });

  it("derives @status from a section heading", () => {
    expect(xml("§ 1. Repealed. Pub. L. 113–287, § 7, Dec. 19, 2014, 128 Stat. 3272")).toContain('status="repealed"');
  });

  it("reports an ambiguous designator without failing", () => {
    const parsed = compile("§ 1. H\n(a) x\n(b) x\n(c) x\n(d) x\n(e) x\n(f) x\n(g) x\n(h) x—\n(1) y\n(i) z", { title: "1" });
    expect(parsed.check.ok).toBe(true);
    expect(parsed.parse.diagnostics.find((d) => d.code === "ambiguous")?.message).toMatch(/subsection/);
  });

  it("keeps an unresolved designator line as text", () => {
    const parsed = compile("§ 1. H\n(a) x\n(Q) y");
    expect(parsed.check.ok).toBe(true);
    expect(parsed.parse.diagnostics.some((d) => d.code === "unresolved")).toBe(true);
    expect(parsed.xml).toContain("<p>(Q) y</p>");
  });

  it("flags characters XML cannot carry", () => {
    const parsed = compile("§ 1. H\nbad \u0001 char");
    expect(parsed.parse.diagnostics.some((d) => d.code === "invalid-xml-char")).toBe(true);
    expect(parsed.check.ok).toBe(false);
  });

  it("treats CRLF, CR and indentation as markup", () => {
    const out = compile("§ 1. H\r\n  (a) x\r(b) y", { title: "1" });
    expect(out.check.ok).toBe(true);
    expect(out.parse.tokens.map((t) => t.kind)).toEqual(["newline", "newline", "indent"]);
  });

  it("places text before any § line in an unnumbered section", () => {
    const out = compile("Just text.");
    expect(out.check.ok).toBe(true);
    expect(out.xml).toContain("<content>Just text.</content>");
    expect(out.parse.diagnostics[0].code).toBe("no-section");
  });

  it("reads italics, footnotes and escapes inside a line", () => {
    const out = xml("§ 1. H\nThe *Federal Register* \\* and [^1][^1 So in original.] text.[^1]");
    expect(out).toContain(
      "<content>The <i>Federal Register</i> * and " +
        '<ref class="footnoteRef" idref="fn-s1-1-1">1</ref>' +
        '<footnote id="fn-s1-1-1"><num><sup>1</sup></num> So in original.</footnote>' +
        ' text.<ref class="footnoteRef" idref="fn-s1-1-1">1</ref></content>',
    );
  });

  it("leaves a lone or spaced asterisk as text", () => {
    expect(xml("§ 1. H\nA * B and * * * and 5*")).toContain("<content>A * B and * * * and 5*</content>");
  });

  it("puts footnotes written after a designator in the num", () => {
    expect(xml("§ 1. H\n(a)\u202f[^1][^1 Designation supplied.] Text.")).toContain(
      '<num value="a">(a)\u202f<ref class="footnoteRef" idref="fn-s1-1-1">1</ref><footnote id="fn-s1-1-1"><num><sup>1</sup></num> Designation supplied.</footnote></num><content> Text.</content>',
    );
  });

  it("reads an italic designator", () => {
    expect(xml("§ 1. H\n{subsection}(k) K.\n(*l*) L.")).toContain('<subsection identifier="/us/usc/t1/s1/l"><num value="l">(<i>l</i>) </num>');
  });

  it("reads a range of sections and a bracketed repealed section", () => {
    expect(xml("§§ 19 to 19c. Repealed. Pub. L. 90–209.")).toContain(
      '<section xmlns="http://schemas.gpo.gov/xml/uslm" identifier="/us/usc/t1/s19...19c" status="repealed"><num startValue="19" endValue="19c">§§ 19 to 19c. </num>',
    );
    expect(xml("[§ 111. Repealed. Pub. L. 112–141.]")).toContain('identifier="/us/usc/t1/s111" status="repealed"><num value="111">[§ 111. </num>');
  });
});
