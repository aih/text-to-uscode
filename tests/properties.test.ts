import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compile } from "../src/core/index.js";
import { printSection } from "../src/core/print.js";
import { canonical, codeSections, parseXml } from "../src/core/xml.js";

const INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** Pieces that exercise every branch of the line grammar. */
const piece = fc.oneof(
  fc.constantFrom("§ 1. ", "§ 45a–1. ", "§ 2.", "(a) ", "(b) ", "(i) ", "(ii) ", "(1) ", "(1A) ", "(A) ", "(I) ", "(aa) ", "(AA) ", "(aaa) "),
  fc.constantFrom("{clause}", "{bogus}", "^ ", "^^ ", "^", ".—", "—", "In general", " ", "\t", "\n", "\r\n", "\r"),
  fc.constantFrom("(Pub. L. 1–2, 1 Stat. 3.)", "(R.S. § 1.)", "“quoted”", "&", "<", ">", "]]>", "§§ 1, 2.", "[§ 3. ", "§§ 4 to 4b. "),
  fc.constantFrom("*", "*it*", " * * * ", "[^1]", "[^2 note]", "[^1\u202fx]", "[", "]", "[^", "\\", "\\*", "\\[", "(*l*) ", "(*o*)"),
  fc.constantFrom("{“q”}", "{“", "”}", "{", "}", "\\{", "\\}", "## Editorial Notes", "### Amendments", "### {codification}", "## ", "###", "\n### Short Title\n"),
  fc.string({ maxLength: 12 }),
  fc.string({ unit: "binary", maxLength: 6 }),
);
const document = fc.array(piece, { maxLength: 40 }).map((ps) => ps.join(""));

describe("text preservation on arbitrary input", () => {
  it("passes the check for every character of the Basic Multilingual Plane XML allows", () => {
    const bad: string[] = [];
    for (let c = 0x20; c < 0x10000; c++) {
      if ((c >= 0xd800 && c < 0xe000) || c === 0xfffe || c === 0xffff) continue;
      if (!compile(String.fromCharCode(c), { title: "1" }).check.ok) bad.push(c.toString(16));
    }
    expect(bad).toEqual([]);
  }, 60_000);

  it("passes the check for every input XML can carry", () => {
    fc.assert(
      fc.property(document, (input) => {
        const out = compile(input, { title: "1" });
        if (INVALID.test(input)) {
          expect(out.parse.diagnostics.some((d) => d.code === "invalid-xml-char")).toBe(true);
        } else {
          expect(out.check.ok, `${out.check.failure?.reason} in ${JSON.stringify(input)}`).toBe(true);
        }
      }),
      { numRuns: 3000 },
    );
  });
});

/** Structured documents: a section line, provision lines, plain lines, continuations. */
const designator = fc.constantFrom("a", "b", "c", "h", "i", "j", "1", "2", "1A", "A", "B", "i", "ii", "v", "I", "II", "aa", "bb", "AA", "aaa");
const words = fc.constantFrom("The Secretary shall", "any person", "In general", "such term", "section 101(a)", "“the Code”", "1,000");
const line = fc.oneof(
  fc.tuple(designator, fc.option(words), fc.option(words)).map(([d, h, b]) => `(${d}) ${h ? h + ".—" : ""}${b ?? ""}`),
  fc.tuple(fc.integer({ min: 1, max: 3 }), words).map(([n, w]) => `${"^".repeat(n)} ${w}`),
  words,
);
/** A note: its line, then paragraphs, which may hold anything a provision line can. */
const noteLines = fc.tuple(
  fc.constantFrom("## Editorial Notes", "## Statutory Notes and Related Subsidiaries", "### Amendments", "### Effective Date of 2019 Amendment", "### {codification}", "### {miscellaneous} Amendments", "### Report to Congress"),
  fc.array(fc.oneof(words, line, words.map((w) => `Section was {“${w}”}.`), fc.constant("(Pub. L. 1–2, 3 Stat. 4.)")), { maxLength: 3 }),
).map(([h, ps]) => [h, ...ps]);
const structured = fc
  .tuple(fc.constantFrom("§ 1. ", "§ 12b. ", "§ 401. "), words, fc.array(line, { maxLength: 25 }), fc.boolean(), fc.array(noteLines, { maxLength: 4 }))
  .map(([num, heading, lines, credit, notes]) =>
    [num + heading, ...lines, ...(credit ? ["(Pub. L. 101–1, 104 Stat. 1.)"] : []), ...notes.flat()].join("\n"),
  );

function sectionsOf(xml: string): Element[] {
  return codeSections(parseXml(`<x xmlns="http://schemas.gpo.gov/xml/uslm">${xml.replaceAll(' xmlns="http://schemas.gpo.gov/xml/uslm"', "")}</x>`));
}

describe("print and parse agree", () => {
  it("parse(print(parse(s))) equals parse(s) wherever the print is exact", () => {
    let exact = 0;
    fc.assert(
      fc.property(structured, (input) => {
        const first = compile(input, { title: "1" });
        expect(first.check.ok).toBe(true);
        for (const s of sectionsOf(first.xml)) {
          const printed = printSection(s);
          if (printed.unsupported.length) continue;
          exact++;
          const again = compile(printed.text, { title: "1" });
          expect(again.check.ok).toBe(true);
          expect(canonical(sectionsOf(again.xml)[0])).toBe(canonical(s));
        }
      }),
      { numRuns: 1500 },
    );
    expect(exact).toBeGreaterThan(300);
  });
});

/** Pieces of bills, resolutions and amendments: preface lines, units, sections, quoted blocks, run-in designators. */
const billPiece = fc.oneof(
  fc.constantFrom("119th CONGRESS\n", "1st Session\n", "H. R. 1\n", "A BILL\n", "To amend title 1.\n", "Be it enacted by the Senate and House of Representatives of the United States of America in Congress assembled,\n"),
  fc.constantFrom("SECTION 1. SHORT TITLE.\n", "SEC. 2. ", "SEC. __. ", "Sec. 101. ", "TITLE I—", "TITLE II\n", "DIVISION A—X\n", "AGRICULTURAL PROGRAMS\n", "{intermediate} Office\n", "*Provided*, That "),
  fc.constantFrom("(a) ", "(a)(1) ", "(b) Heading.—(1) ", "(A) ", "(i) ", "is amended by striking “x” and inserting the following:\n", "“(c) Text.\n", "“(d) End.”.\n", "”", "“"),
  fc.constantFrom("AMENDMENT TO H.R. 1\n", "Page 2, line 3, strike “a”.\n", "At the end of section 2, add the following:\n", "Amend the title so as to read: “A bill to x.”.\n"),
  fc.constantFrom("Resolved, That ", "Whereas x;\n", " ", "\t", "\n", "*", "\\", "{", "}"),
  fc.string({ maxLength: 10 }),
);
const measure = fc.array(billPiece, { maxLength: 30 }).map((ps) => ps.join(""));

describe("measures", () => {
  it("pass the text check for any input", () => {
    fc.assert(
      fc.property(measure, (input) => {
        fc.pre(!INVALID.test(input));
        for (const kind of ["bill", "resolution", "amendment"] as const) {
          const out = compile(input, { kind });
          expect(out.check.ok, `${kind}: ${out.check.failure?.reason} in ${JSON.stringify(input)}`).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("come back from Word as the same typed text", async () => {
    const { toDocx } = await import("../src/core/docx.js");
    const { fromDocx } = await import("../src/core/docx-import.js");
    await fc.assert(
      fc.asyncProperty(measure, async (input) => {
        fc.pre(!INVALID.test(input) && !/\r/.test(input));
        const d = await toDocx(input, { kind: "auto" });
        expect(d.check.ok, d.check.failure).toBe(true);
        const back = await fromDocx(d.bytes);
        expect(back.ok && back.text).toBe(input);
      }),
      { numRuns: 60 },
    );
  }, 120_000);
});
