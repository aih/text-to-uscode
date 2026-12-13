import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { visibleLines } from "../src/core/docx.js";
import { executeAmendment, executeBill, lawCitations, unquote } from "../src/core/execute.js";
import { type DocxParagraph, readDocx } from "../src/core/ooxml.js";
import { printSection } from "../src/core/print.js";
import type { PrintLines } from "../src/core/printlines.js";
import { redline, redlineDocx, redlineHtml } from "../src/core/redline.js";
import { AMENDMENT_SAMPLE, BILL_SAMPLE } from "../src/core/samples.js";
import { codeSections, parseXml } from "../src/core/xml.js";
import { ROOT } from "./helpers.js";

const TITLE1 = new Map<string, string>();
for (const s of codeSections(parseXml(readFileSync(join(ROOT, "fixtures/usc01.xml"), "utf8"))))
  TITLE1.set(s.getAttribute("identifier")!.split("/s").pop()!, printSection(s).text);
const law = (title: string, section: string) => (title === "1" ? (TITLE1.get(section) ?? null) : null);

const BILL = [
  "SEC. 2. MARRIAGE.",
  "Section 7 of title 1, United States Code, is amended—",
  "(1) in subsection (b), by striking “the Commonwealth of Puerto Rico” and inserting “the Commonwealth of Puerto Rico, Guam”; and",
  "(2) by adding at the end the following:",
  "“(d) Nothing in this section affects any other law.”.",
  "SEC. 3. WORDS.",
  "Section 1 of title 1, United States Code (1 U.S.C. 1), is amended by striking “every idiot, ” and inserting “every ”.",
].join("\n");

/** Paragraph texts with every tracked change accepted or rejected. */
function resolved(ps: DocxParagraph[], how: "accept" | "reject"): string[] {
  const drop = how === "accept" ? "del" : "ins";
  const out: string[] = [];
  let carry = "";
  for (const p of ps) {
    const t = carry + p.runs.filter((r) => r.change !== drop).map((r) => r.text).join("");
    if (p.mark === drop) carry = t;
    else {
      out.push(t);
      carry = "";
    }
  }
  if (carry) out.push(carry);
  return out;
}

describe("executing a bill against the Code", () => {
  it("finds the sections the instructions amend", () => {
    expect(lawCitations(BILL)).toEqual([
      ["1", "7"],
      ["1", "1"],
    ]);
    expect(lawCitations(BILL_SAMPLE)).toEqual([
      ["26", "104"],
      ["42", "1308"],
    ]);
  });

  it("strikes and inserts in the provision named, and adds a quoted block at the end", () => {
    const r = executeBill(BILL, law);
    expect(r.outcomes.map((o) => [o.ok, o.message])).toEqual([
      [true, "1 U.S.C. 7(b): struck “the Commonwealth of Puerto Rico” and inserted “the Commonwealth of Puerto Rico, Guam”"],
      [true, "1 U.S.C. 7: added 1 line at the end"],
      [true, "1 U.S.C. 1: struck “every idiot, ” and inserted “every ”"],
    ]);
    const s7 = r.amended.find((a) => a.key === "1/7")!;
    expect(s7.after).toContain("the Commonwealth of Puerto Rico, Guam, or any other territory");
    const lines = s7.after.split("\n");
    expect(lines[4]).toBe("(d) Nothing in this section affects any other law.");
    expect(lines[5]).toMatch(/^\(Added Pub\. L\. 104–199/);
    expect(r.amended.find((a) => a.key === "1/1")!.after).toContain("shall include every insane person");
  });

  it("says why an instruction is not carried out", () => {
    const text = [
      "SEC. 2. A.",
      "Section 7(a) of title 1, United States Code, is amended by striking “zebra”.",
      "SEC. 3. B.",
      "Section 112b(b) of title 1, United States Code, is amended by striking “the” and inserting “a”.",
      "SEC. 4. C.",
      "Section 7 of title 1, United States Code, is amended by striking subsection (q).",
      "SEC. 5. D.",
      "Section 104 of title 26, United States Code, is amended by striking “a”.",
    ].join("\n");
    const r = executeBill(text, law);
    expect(r.outcomes.map((o) => o.code)).toEqual(["not-found", "ambiguous", "no-target", "not-in-library"]);
    expect(r.outcomes[1].message).toBe("“the” appears 14 times in 1 U.S.C. 112b(b); say which (“each place it appears”, “the first place it appears”)");
    expect(r.outcomes[2].message).toBe("1 U.S.C. 7 has no (q)");
    expect(text.slice(...r.outcomes[0].span)).toBe("Section 7(a) of title 1, United States Code, is amended by striking “zebra”.");
  });

  it("reads occurrences, the period at the end, inserted provisions, redesignations, substitutions and repeals", () => {
    const run = (line: string, section = "7") => {
      const r = executeBill(`SEC. 2. A.\nSection ${section} of title 1, United States Code, ${line}`, law);
      expect(r.outcomes.every((o) => o.ok), JSON.stringify(r.outcomes)).toBe(true);
      return r.amended[0].after;
    };
    expect(run("is amended by striking “State” each place it appears and inserting “Jurisdiction”.")).not.toMatch(/\bState\b/);
    expect(run("is amended in subsection (b) by striking “State” the first place it appears and inserting “Place”.")).toContain("the term “Place” means a State");
    expect(run("is amended in subsection (c) by striking the period at the end and inserting “; and”.")).toContain("may be considered; and\n");
    expect(run("is amended by inserting “Federal ” before “law, rule”.")).toContain("any Federal Federal law, rule");
    expect(run("is amended by inserting after subsection (a) the following:\n“(a1) Inserted.”.")).toMatch(/in a State\.\n\(a1\) Inserted\.\n\(b\)/);
    expect(run("is amended by redesignating subsections (b) and (c) as subsections (c) and (d), respectively.")).toMatch(/\n\(c\) In this section[^\n]*\n\(d\) For purposes/);
    expect(run("is amended by striking subsection (c).")).not.toContain("For purposes of subsection (a)");
    const substituted = run("is amended to read as follows:\n“§ 7. Marriage\n“(a) Rewritten.”.");
    expect(substituted.split("\n").slice(0, 3)).toEqual(["§ 7. Marriage", "(a) Rewritten.", expect.stringMatching(/^\(Added/)]);
    expect(run("is repealed.").split("\n")[0]).toBe("§ 7. Repealed.");
  });

  it("takes quoted blocks as lines of the law", () => {
    expect(unquote("“(A) one;\n  “(B) two.”.")).toBe("(A) one;\n(B) two.");
  });

  it("reports nothing for a section it has not looked up", () => {
    expect(executeBill(BILL, () => undefined).outcomes).toEqual([]);
  });
});

describe("executing an amendment against its measure", () => {
  it("carries out the sample amendment on the sample bill", () => {
    const r = executeAmendment(AMENDMENT_SAMPLE, BILL_SAMPLE, undefined, "H.R. 9001");
    expect(r.outcomes.map((o) => o.message)).toEqual([
      "H.R. 9001, section 101(a): struck “on account of personal physical injuries or physical sickness” and inserted “on account of personal injuries”",
      "H.R. 9001, section 101: added 1 line at the end",
      "H.R. 9001, title I: added 2 lines at the end",
      "H.R. 9001: replaced the official title",
    ]);
    const after = r.amended[0].after;
    expect(after).toContain("To amend the Internal Revenue Code of 1986 to exclude certain damages from gross income, and to require a report.\n");
    expect(after).toMatch(/December 31, 2025\.\n\(c\) Regulations\.—/);
    expect(after.endsWith("\nSEC. 103. REPORT.\nNot later than 1 year after the date of the enactment of this Act, the Secretary of the Treasury shall submit a report to Congress.")).toBe(true);
  });

  it("places a page-and-line instruction by the print", () => {
    const measure = BILL_SAMPLE;
    // A print on which page 2, line 3 holds the second “(E)” of section 102.
    const print: PrintLines = {
      pages: new Map([
        [
          2,
          new Map([
            [1, "SEC. 102. CONFORMING AMENDMENT."],
            [2, "Section 1308(g)(5) of the Social Security Act (42 U.S.C. 1308(g)(5)) is amended— (1) in subparagraph (A), by striking ‘‘and (E)’’ and"],
            [3, "inserting ‘‘(E), and (F)’’; and (2) by inserting after subparagraph (D) the following: ‘‘(E) Subject to subpara-"],
            [4, "graph (F), the amount shall be increased by $36,000,000.’’."],
          ]),
        ],
      ]),
    };
    const amendment = "AMENDMENT TO H.R. 9001\nPage 2, line 3, strike “(E)” and insert “(G)”.";
    const without = executeAmendment(amendment, measure);
    expect(without.outcomes[0].code).toBe("ambiguous");
    const r = executeAmendment(amendment, measure, print, "H.R. 9001");
    expect(r.outcomes[0]).toMatchObject({ ok: true, message: "H.R. 9001, page 2, line 3: struck “(E)” and inserted “(G)”" });
    expect(r.amended[0].after).toContain("inserting “(G), and (F)”");
    expect(executeAmendment("AMENDMENT TO H.R. 9001\nPage 2, line 9, strike “(E)”.", measure, print).outcomes[0].message).toBe("The print has no page 2, line 9");
  });

  it("strikes a section and replaces all after the enacting clause", () => {
    const struck = executeAmendment("AMENDMENT TO H.R. 9001\nStrike section 102.", BILL_SAMPLE);
    expect(struck.outcomes[0].ok).toBe(true);
    expect(struck.amended[0].after).not.toContain("SEC. 102.");
    const sub = executeAmendment("AMENDMENT IN THE NATURE OF A SUBSTITUTE TO H.R. 9001\nStrike all after the enacting clause and insert the following:\nSECTION 1. SHORT TITLE.\nThis Act may be cited as the “Other Act”.", BILL_SAMPLE);
    expect(sub.outcomes[0].ok).toBe(true);
    expect(sub.amended[0].after.split("\n").slice(-3)).toEqual([
      "Be it enacted by the Senate and House of Representatives of the United States of America in Congress assembled,",
      "SECTION 1. SHORT TITLE.",
      "This Act may be cited as the “Other Act”.",
    ]);
  });
});

describe("redline", () => {
  const s7 = TITLE1.get("7")!;
  const amended = executeBill(BILL, law).amended.find((a) => a.key === "1/7")!;

  it("marks the words struck and inserted, and whole lines added", () => {
    const r = redline(s7, amended.after, { title: "1" });
    expect(r.stats).toMatchObject({ changed: 1, added: 1, removed: 0 });
    const html = redlineHtml(r.paragraphs);
    expect(html).toContain("the Commonwealth of Puerto Rico, <ins>Guam, </ins>or any other");
    expect(html).toMatch(/<p class="rl rl-USLMLevel1 rl-ins"><ins><b>\(d\) <\/b><\/ins><ins>Nothing in this section affects any other law\.<\/ins><\/p>/);
  });

  it("writes a Word file whose changes give the text after when accepted and the text before when rejected", async () => {
    for (const [before, after] of [
      [s7, amended.after],
      [BILL_SAMPLE, executeAmendment(AMENDMENT_SAMPLE, BILL_SAMPLE).amended[0].after],
      [TITLE1.get("1")!, "§ 1. Words\nNew text.\n(c) Added."],
    ]) {
      const r = redline(before, after, { title: "1" });
      const bytes = await redlineDocx(r.paragraphs, { title: "1", date: "2026-12-13T00:00:00Z" });
      const ps = readDocx(bytes).paragraphs;
      expect(resolved(ps, "accept")).toEqual(visibleLines(after, { title: "1" }).lines.map((l) => l.text));
      expect(resolved(ps, "reject")).toEqual(visibleLines(before, { title: "1" }).lines.map((l) => l.text));
    }
  });
});

describe("checks that execute the instructions", () => {
  it("report an instruction the law does not bear out, once the section is looked up", async () => {
    const { draftingChecks } = await import("../src/core/drafting.js");
    const { compile } = await import("../src/core/index.js");
    const { setLaw } = await import("../src/core/execute.js");
    const text = `${BILL}\nSEC. 4. MORE.\nSection 7(a) of title 1, United States Code, is amended by striking “zebra”.\nSEC. 5. LAST.\nSection 104 of title 26, United States Code, is amended by striking “a”.`;
    const codes = () => draftingChecks(compile(text).parse).map((d) => d.code).filter((c) => /strike|law|provision|instruction/.test(c));
    try {
      expect(codes()).toEqual([]);
      setLaw({ "1/7": TITLE1.get("7")!, "1/1": TITLE1.get("1")!, "26/104": null });
      expect(codes()).toEqual(["strike-not-found", "law-not-in-library"]);
    } finally {
      setLaw({});
    }
  });

  it("report a quoted block with nothing after its closing mark", async () => {
    const { draftingChecks } = await import("../src/core/drafting.js");
    const { compile } = await import("../src/core/index.js");
    const codes = (t: string) => draftingChecks(compile(t).parse).map((d) => d.code);
    const base = "SEC. 2. A.\nSection 7 of title 1, United States Code, is amended by adding at the end the following:\n“(d) Text.”";
    expect(codes(base)).toContain("quote-punctuation");
    expect(codes(base + ".")).not.toContain("quote-punctuation");
    expect(codes(base + "; and")).not.toContain("quote-punctuation");
  });

  it("report an amendment's instruction the measure's text does not bear out", async () => {
    const { draftingChecks } = await import("../src/core/drafting.js");
    const { compile } = await import("../src/core/index.js");
    const { setAmendmentTarget } = await import("../src/core/amendment.js");
    const text = `${AMENDMENT_SAMPLE}\nIn section 102, strike “zebra”.`;
    try {
      setAmendmentTarget({ measure: compile(BILL_SAMPLE).parse, label: "H.R. 9001" });
      const found = draftingChecks(compile(text).parse).filter((d) => d.code === "strike-not-found");
      expect(found.map((d) => d.message)).toEqual(["“zebra” does not appear in H.R. 9001, section 102"]);
    } finally {
      setAmendmentTarget({});
    }
  });
});
