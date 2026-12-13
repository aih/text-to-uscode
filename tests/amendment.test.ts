import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, describe, expect, it } from "vitest";
import { toUslm } from "../src/core/api.js";
import { parseAmendment, setAmendmentTarget } from "../src/core/amendment.js";
import { detectKind } from "../src/core/bill.js";
import { draftingChecks } from "../src/core/drafting.js";
import { fromDocx } from "../src/core/docx-import.js";
import { toDocx } from "../src/core/docx.js";
import { compile } from "../src/core/index.js";
import { type GetDocument, readPrint, textFrom } from "../src/core/printlines.js";
import { AMENDMENT_SAMPLE, BILL_SAMPLE } from "../src/core/samples.js";
import { ROOT, validate } from "./helpers.js";

const PRINT = () => readPrint(new Uint8Array(readFileSync(join(ROOT, "fixtures/bills/BILLS-119hr2347ih.pdf"))), getDocument as unknown as GetDocument);
const codes = (text: string) => draftingChecks(parseAmendment(text)).map((d) => d.code);

afterEach(() => setAmendmentTarget({}));

describe("amendment parser", () => {
  it("is read as an amendment from its heading", () => {
    expect(detectKind(AMENDMENT_SAMPLE)).toBe("amendment");
    expect(detectKind("SA 1234. Mr. SPONSOR submitted an amendment intended to be proposed by him to the bill S. 100; as follows:\nOn page 2, line 3, strike “a”.")).toBe("amendment");
  });

  it("keeps every character and writes an amendment USLM 2.1.0 accepts", async () => {
    const c = compile(AMENDMENT_SAMPLE);
    expect(c.kind).toBe("amendment");
    expect(c.check.ok).toBe(true);
    const r = toUslm(AMENDMENT_SAMPLE);
    expect(r.document).toContain("<amendMeta><dc:type>House Amendment</dc:type><amendDegree>first</amendDegree><amendStage>proposed</amendStage></amendMeta>");
    const v = await validate(r.document);
    expect(v.errors).toEqual([]);
  }, 60_000);

  it("writes the preface, instructions, inserted text and title amendment", () => {
    const xml = compile(AMENDMENT_SAMPLE).xml;
    expect(xml).toContain("<amendPreface><docTitle>AMENDMENT TO H.R. 9001</docTitle><p>OFFERED BY MS. SPONSOR OF OHIO</p></amendPreface>");
    expect(xml).toContain('<amendmentInstruction><content>In section 101(a), <amendingAction type="delete">strike</amendingAction> “<quotedText>');
    expect(xml).toContain('<amendingAction type="add">add</amendingAction> the following:<amendmentContent><subsection><num value="c">(c) </num>');
    expect(xml).toContain('the following:<amendmentContent><section><num value="103">SEC. 103. </num><heading>REPORT.</heading>');
    expect(xml).toContain("<officialTitleAmendment>Amend the title so as to read: “<officialTitle>A bill to amend");
    expect(xml).not.toMatch(/<amendmentContent>.*identifier=/s);
  });

  it("reads each instruction's places", () => {
    const r = parseAmendment(
      ["AMENDMENT TO H.R. 2347", "Page 2, line 6, strike “on account” and all that follows through line 7.", "Page 3, line 1, strike “such” the first place it appears.", "Strike section 2."].join("\n"),
    );
    const [a, b, c] = r.amendment.instructions;
    expect(a.at).toEqual({ page: 2, line: 6 });
    expect(a.through).toEqual({ page: 2, line: 7 });
    expect(a.strike?.text).toBe("on account");
    expect(b.occurrence).toBe("the first place it appears");
    expect(c.structure[0]).toMatchObject({ unit: "section", designator: "2" });
    expect(r.amendment.target).toBe("H.R. 2347");
  });

  it("reads a second-degree amendment and a Senate amendment", () => {
    expect(parseAmendment("AMENDMENT TO THE AMENDMENT OFFERED BY MR. X\nPage 1, line 2, strike “a”.").amendment.degree).toBe("second");
    const s = parseAmendment("SA 12. Ms. SPONSOR submitted an amendment intended to be proposed by her to the bill S. 100; as follows:\nOn page 2, line 3, strike “a” and insert “b”.");
    expect(s.amendment).toMatchObject({ chamber: "senate", number: "12", target: "S. 100" });
    expect(s.amendment.instructions[0].at).toEqual({ page: 2, line: 3 });
  });

  it("round-trips through Word", async () => {
    const r = await fromDocx((await toDocx(AMENDMENT_SAMPLE)).bytes);
    expect(r.ok && r.text).toBe(AMENDMENT_SAMPLE);
  });
});

describe("bill print", () => {
  it("reads the numbered lines of a GPO print", async () => {
    const p = await PRINT();
    expect(p.measure).toBe("H. R. 2347");
    expect(p.pages.get(2)?.get(6)).toBe("Revenue Code of 1986 is amended by striking ‘‘on account");
    expect(p.pages.get(3)?.size).toBe(24);
    // Hyphens at the end of a line are joined, and GPO's paired single quotes read as typed quotes.
    expect(textFrom(p, 2, 7, 2).text).toBe("of personal physical injuries or physical sickness” and inserting “on account of—");
  });
});

describe("amendment checks", () => {
  const AM = (...lines: string[]) => ["AMENDMENT TO H.R. 2347", "OFFERED BY MS. SPONSOR OF OHIO", ...lines].join("\n");

  it("reports instructions out of order, a through before its start, and a cut-and-bite title amendment", () => {
    const found = codes(AM("Page 3, line 1, strike “a”.", "Page 2, line 5, strike “b” and all that follows through page 2, line 1.", "Amend the title by striking “sexual”."));
    expect(found).toContain("instruction-order");
    expect(found).toContain("through-before-start");
    expect(found).toContain("title-amendment");
    expect(found).toContain("no-print");
  });

  it("finds struck words on the cited line of the print", async () => {
    setAmendmentTarget({ print: await PRINT(), label: "H. R. 2347" });
    const d = draftingChecks(
      parseAmendment(
        AM(
          "Page 2, line 5, strike “Internal”.",
          "Page 2, line 6, strike “on account of personal physical injuries or physical sickness” and insert “on account of any injury”.",
          "Page 2, line 9, strike “physical”.",
          "Page 2, line 20, strike “subsection (d)”.",
          "Page 9, line 1, strike “a”.",
        ),
      ),
    );
    const by = (code: string) => d.filter((x) => x.code === code).map((x) => x.message);
    expect(by("strike-ambiguous")).toEqual(["“physical” begins 2 times on page 2, line 9; say which (“the first place it appears”)"]);
    expect(by("strike-not-found")).toEqual(["“subsection (d)” does not begin on page 2, line 20"]);
    expect(by("no-such-line")).toEqual(["H. R. 2347 has no page 9, line 1"]);
    expect(by("no-print")).toEqual([]);
  });

  it("checks structural places against the measure's typed text", () => {
    setAmendmentTarget({ measure: compile(BILL_SAMPLE).parse, label: "H.R. 9001" });
    expect(codes(AMENDMENT_SAMPLE)).toEqual([]);
    const d = draftingChecks(parseAmendment(AM("Strike section 5.", "At the end of title II, add the following:", "SEC. 201. X.", "Text.")));
    expect(d.filter((x) => x.code === "no-such-place").map((x) => x.message)).toEqual(["H.R. 9001 has no section 5", "H.R. 9001 has no title II"]);
  });

  it("checks inserted sections as a bill's sections", () => {
    expect(codes(AM("At the end of title I, add the following:", "SEC. 103. ONE.", "Text.", "SEC. 103. TWO.", "Text."))).toContain("duplicate-section");
  });
});
