import { describe, expect, it } from "vitest";
import { toUslm } from "../src/core/api.js";
import { billSections, detectKind, parseBill, serializeBillDocument } from "../src/core/bill.js";
import { draftingChecks } from "../src/core/drafting.js";
import { IncrementalParser } from "../src/core/incremental.js";
import { compile } from "../src/core/index.js";
import { pdfBlocks } from "../src/core/pdf.js";
import { APPROPRIATIONS_SAMPLE, BILL_SAMPLE, RESOLUTION_SAMPLE } from "../src/core/samples.js";
import { fromSource, toDoc, toSource } from "../src/editor/pm.js";
import { validate } from "./helpers.js";

const SAMPLES = { bill: BILL_SAMPLE, resolution: RESOLUTION_SAMPLE, appropriations: APPROPRIATIONS_SAMPLE };

const codes = (text: string) => draftingChecks(parseBill(text)).map((d) => d.code);

describe("document kind", () => {
  it("reads the kind from the first lines", () => {
    expect(detectKind("§ 1. Heading\n(a) Text.")).toBe("code");
    expect(detectKind(BILL_SAMPLE)).toBe("bill");
    expect(detectKind(APPROPRIATIONS_SAMPLE)).toBe("bill");
    expect(detectKind(RESOLUTION_SAMPLE)).toBe("resolution");
    expect(detectKind("SEC. 2. DEFINITIONS.\nIn this Act:")).toBe("bill");
    expect(detectKind("Resolved, That the Senate—\n(1) honors the day.")).toBe("resolution");
    expect(detectKind("")).toBe("code");
  });

  it("compiles a measure through the same call as a section", () => {
    expect(compile(BILL_SAMPLE).kind).toBe("bill");
    expect(compile(BILL_SAMPLE, { kind: "code" }).kind).toBe("code");
    expect(compile("§ 1. Heading").kind).toBe("code");
  });
});

describe("bill parser", () => {
  for (const [name, text] of Object.entries(SAMPLES)) {
    it(`keeps every character of the ${name} sample in the XML`, () => {
      const c = compile(text);
      expect(c.check.failure).toBeUndefined();
      expect(c.check.ok).toBe(true);
    });

    it(`writes a ${name} that USLM 2.1.0 accepts`, async () => {
      const r = toUslm(text);
      const result = await validate(r.document);
      expect(result.errors).toEqual([]);
      expect(result.valid).toBe(true);
    }, 60_000);
  }

  it("reads the preface and builds identifiers from it", () => {
    const r = parseBill(BILL_SAMPLE);
    expect(r.bill).toMatchObject({ kind: "bill", congress: "119", session: "1", type: "hr", number: "9001", identifier: "/us/bill/119/hr/9001" });
    const xml = compile(BILL_SAMPLE).xml;
    expect(xml).toContain('<congress value="119">119th CONGRESS</congress>');
    expect(xml).toContain("<docTitle>A BILL</docTitle>");
    expect(xml).toContain('<section identifier="/us/bill/119/hr/9001/s1">');
    expect(xml).toContain('<title identifier="/us/bill/119/hr/9001/tI">');
    expect(xml).toContain('<section identifier="/us/bill/119/hr/9001/tI/s101">');
    expect(xml).toContain('<subsection identifier="/us/bill/119/hr/9001/tI/s101/a">');
    expect(billSections(r.sections[0]).map((s) => s.attrs.identifier)).toEqual([
      "/us/bill/119/hr/9001/s1",
      "/us/bill/119/hr/9001/tI/s101",
      "/us/bill/119/hr/9001/tI/s102",
    ]);
  });

  it("marks instructions, quoted text, citations and the short title", () => {
    const xml = compile(BILL_SAMPLE).xml;
    expect(xml).toContain('<shortTitle role="act">Example Damages Exclusion Act</shortTitle>');
    expect(xml).toContain('<ref href="/us/usc/t26/s104/a/2">26 U.S.C. 104(a)(2)</ref>');
    expect(xml).toContain('<amendingAction type="amend">is amended</amendingAction>');
    expect(xml).toContain('<amendingAction type="delete">striking</amendingAction>');
    expect(xml).toContain('<amendingAction type="insert">inserting</amendingAction>');
    expect(xml).toContain("<quotedText>on account of personal physical injuries or physical sickness</quotedText>");
  });

  it("parses a quoted block as provisions of the law it amends, with no identifiers", () => {
    const xml = compile(BILL_SAMPLE).xml;
    expect(xml).toContain('the following:<quotedContent>“on account of—<subparagraph><num value="A">“(A) </num>');
    expect(xml).toContain('<content>any act described in section 2.”</content></subparagraph></quotedContent><inline role="after-quoted-block">.</inline>');
    // Told the level by the instruction: `after subparagraph (D)` makes (E) a subparagraph.
    expect(xml).toContain('<quotedContent><subparagraph><num value="E">“(E) </num>');
    expect(/<quotedContent>[^]*?identifier=/.test(xml.replace(/<\/quotedContent>[^]*/, ""))).toBe(false);
  });

  it("reports a quoted block that never closes", () => {
    const text = [
      "SEC. 2. AMENDMENT.",
      "Section 5 of the Act is amended by adding at the end the following:",
      "“(c) New text.",
      "“(d) More text.",
    ].join("\n");
    const r = parseBill(text);
    expect(r.diagnostics.map((d) => d.code)).toContain("quote-unclosed");
    expect(compile(text).check.ok).toBe(true);
  });

  it("writes the resolution's preamble and resolving clause", () => {
    const xml = compile(RESOLUTION_SAMPLE).xml;
    expect(xml.startsWith("<resolution ")).toBe(true);
    expect(xml).toContain("<preamble><recital>Whereas public libraries serve every community;</recital>");
    expect(xml).toContain("<resolvingClause>Resolved, </resolvingClause><section><chapeau>That the House of Representatives—</chapeau>");
    expect(parseBill(RESOLUTION_SAMPLE).bill.identifier).toBe("/us/bill/119/hres/9002");
  });

  it("writes appropriations headings and provisos", () => {
    const xml = compile(APPROPRIATIONS_SAMPLE).xml;
    expect(xml).toContain('<appropriations level="major"><heading>AGRICULTURAL PROGRAMS</heading></appropriations>');
    expect(xml).toContain('<appropriations level="intermediate"><heading>Office of the Secretary</heading><content>For an additional amount');
    expect(xml).toContain("<proviso><i>Provided</i>, That the Secretary");
    expect(xml).toContain('<section identifier="/us/bill/119/hr/9003/tI/s101"><num value="101">Sec. 101. </num><content>In addition');
  });

  it("lists the table of contents inside the section that introduces it", () => {
    const xml = compile(BILL_SAMPLE).xml;
    expect(xml).toContain(
      'as follows:<toc><referenceItem role="section"><designator>Sec. 1. </designator><label>Short title; table of contents.</label></referenceItem><referenceItem role="title"><designator>TITLE I—</designator>',
    );
  });

  it("writes a document with meta for the whole measure", () => {
    const r = parseBill(BILL_SAMPLE);
    const doc = serializeBillDocument(r.sections[0], r.bill);
    expect(doc).toContain('<bill xmlns="http://schemas.gpo.gov/xml/uslm" xmlns:dc="http://purl.org/dc/elements/1.1/" identifier="/us/bill/119/hr/9001">');
    expect(doc).toContain("<meta><dc:type>House Bill</dc:type><docNumber>9001</docNumber><congress>119</congress><session>1</session></meta>");
  });

  it("keeps the text check on every prefix of a typed bill", () => {
    const lines = BILL_SAMPLE.split("\n");
    for (let n = 1; n <= lines.length; n++) {
      const text = lines.slice(0, n).join("\n");
      const c = compile(text, { kind: "bill" });
      expect(c.check.failure, `after line ${n}`).toBeUndefined();
      // And with the last line cut at every word.
      const last = lines[n - 1];
      for (let k = last.indexOf(" "); k > 0; k = last.indexOf(" ", k + 1)) {
        const cut = [...lines.slice(0, n - 1), last.slice(0, k)].join("\n");
        expect(compile(cut, { kind: "bill" }).check.failure, `line ${n} cut at ${k}`).toBeUndefined();
      }
    }
  });
});

describe("bill checks", () => {
  const BASE = ["A BILL", "To do a thing.", "Be it enacted by the Senate and House of Representatives of the United States of America in Congress assembled,"];

  it("finds a repeated section number and one out of order", () => {
    const found = codes([...BASE, "SECTION 1. SHORT TITLE.", "This Act may be cited as the “A Act”.", "SEC. 3. ONE.", "Text.", "SEC. 2. TWO.", "Text.", "SEC. 2. THREE.", "Text."].join("\n"));
    expect(found).toContain("section-order");
    expect(found).toContain("duplicate-section");
  });

  it("notes a skipped section number and an unnumbered section", () => {
    const found = codes([...BASE, "SECTION 1. ONE.", "Text.", "SEC. 3. THREE.", "Text.", "SEC. __. LATER.", "Text."].join("\n"));
    expect(found).toContain("section-gap");
    expect(found).toContain("section-unnumbered");
  });

  it("compares the table of contents with the sections", () => {
    const text = [
      ...BASE,
      "SECTION 1. SHORT TITLE; TABLE OF CONTENTS.",
      "(a) Short Title.—This Act may be cited as the “A Act”.",
      "(b) Table of Contents.—The table of contents for this Act is as follows:",
      "Sec. 1. Short title; table of contents.",
      "Sec. 2. Definitions.",
      "Sec. 4. Missing.",
      "SEC. 2. DEFINITIONS AND RULES.",
      "Text.",
      "SEC. 3. UNLISTED.",
      "Text.",
    ].join("\n");
    const found = draftingChecks(parseBill(text)).filter((d) => d.code === "toc-mismatch").map((d) => d.message);
    expect(found).toHaveLength(3);
    expect(found.join("\n")).toMatch(/section 2’s heading reads “DEFINITIONS AND RULES\.”/);
    expect(found.join("\n")).toMatch(/lists section 4; the bill has no such section/);
    expect(found.join("\n")).toMatch(/Section 3 is not in the table of contents/);
  });

  it("offers 1 U.S.C. 101's enacting clause", () => {
    const text = ["A BILL", "To do a thing.", "Be it enacted by the Congress,", "SECTION 1. ONE.", "Text."].join("\n");
    const d = draftingChecks(parseBill(text)).find((x) => x.code === "enacting-clause");
    expect(d?.fixes?.[0].insert).toBe(BASE[2]);
  });

  it("notes a long title that does not begin with a verb or end with a period", () => {
    const found = codes(["A BILL", "A bill about a thing", BASE[2], "SECTION 1. ONE.", "Text."].join("\n"));
    expect(found.filter((c) => c === "official-title")).toHaveLength(2);
  });

  it("finds nothing to note in the samples", () => {
    for (const text of Object.values(SAMPLES)) expect(codes(text)).toEqual([]);
  });

  it("does not read an instruction's citations as references within the bill", () => {
    const found = codes([...BASE, "SECTION 1. AMENDMENT.", "Section 5(b) of the Act is amended by striking “(c)” and inserting “(d)”."].join("\n"));
    expect(found).not.toContain("unresolved-reference");
  });
});

describe("bill in the view and the PDF", () => {
  it("maps every position of the printed view back to the typed text", () => {
    const p = new IncrementalParser();
    const r = p.parse(BILL_SAMPLE, {});
    const doc = toDoc(r.sections, r.provisions, p.origins);
    let n = 0;
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      for (let k = 0; k <= node.content.size; k++) {
        const src = toSource(doc, pos + 1 + k);
        expect(src).not.toBeNull();
        expect(toSource(doc, fromSource(doc, src!).pos)).toBe(src);
        n++;
      }
      return false;
    });
    expect(n).toBeGreaterThan(1000);
    // The words around a quoted block are in the view.
    const text: string[] = [];
    doc.descendants((node) => {
      if (node.isTextblock) text.push(node.textContent);
      return true;
    });
    expect(text.some((t) => t.endsWith("and inserting the following:"))).toBe(true);
    expect(text).toContain(".");
  });

  it("sets the preface, titles, quoted blocks and table of contents as lines of their own", () => {
    const lines = pdfBlocks(compile(BILL_SAMPLE).xml).map((b) => `${b.level}${b.align === "center" ? "c" : ""} ${b.runs.map((r) => r.text).join("")}`);
    expect(lines.slice(0, 3)).toEqual(["0c 119th CONGRESS", "0c 1st Session", "0c H. R. 9001"]);
    expect(lines).toContain("0c A BILL");
    expect(lines).toContain("2 Sec. 101. Exclusion from gross income.");
    expect(lines).toContain("0c TITLE I—TAX PROVISIONS");
    expect(lines).toContain("2 “(B) any act described in section 2.”.");
    const sec = pdfBlocks(compile(APPROPRIATIONS_SAMPLE).xml).map((b) => b.runs.map((r) => r.text).join(""));
    expect(sec).toContain("Sec. 101. In addition to amounts otherwise made available, $25,200,000 shall be available.");
  });
});
