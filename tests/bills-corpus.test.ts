import { readFileSync } from "node:fs";
import { DOMParser } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { billReport } from "../src/core/bill-corpus.js";
import { printBill } from "../src/core/print-bill.js";

const read = (f: string) => readFileSync(new URL(`../fixtures/bills/${f}`, import.meta.url), "utf8");

describe("GovInfo's USLM bills, printed and read back", () => {
  it("prints an enrolled bill as typed text", () => {
    const doc = new DOMParser().parseFromString(read("BILLS-117hr4250enr.xml"), "text/xml");
    const { text, kind } = printBill(doc.documentElement as unknown as Element);
    expect(kind).toBe("bill");
    expect(text).toContain("SEC. 2. DEPARTMENT OF STATE REWARDS PROGRAM.\n");
    expect(text).toContain("inserting the following:\n“defined under—\n“(A) the statute of such country or tribunal");
  });

  it("keeps the words and structure of H.R. 4250 (117th) through typed text and Word", async () => {
    const r = await billReport("BILLS-117hr4250enr.xml", read("BILLS-117hr4250enr.xml"));
    expect(r).toMatchObject({ textCheck: true, wordsKept: true, structureKept: true, docx: true });
  });

  it("passes the text check and the Word round trip on H.R. 2157 (116th), nine titles of appropriations", async () => {
    const r = await billReport("BILLS-116hr2157enr.xml", read("BILLS-116hr2157enr.xml"));
    expect(r).toMatchObject({ kind: "bill", textCheck: true, docx: true });
    expect(r.characters).toBeGreaterThan(40000);
  });
});
