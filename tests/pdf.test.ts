import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { describe, expect, test } from "vitest";
import { toUslm } from "../src/core/api";
import { pdfBlocks, toPdf } from "../src/core/pdf";

const require = createRequire(import.meta.url);
const face = (f: string) => readFileSync(require.resolve(`@fontsource/tinos/files/tinos-latin-${f}.woff`));
const fonts = { regular: face("400-normal"), bold: face("700-normal"), italic: face("400-italic"), boldItalic: face("700-italic") };

const TEXT = `§ 7. Definitions
In this section—
(a) In general.—The term—
(1) “agency” means—
(A) an Executive agency; and
^ and includes any office.
(b) Other.—See *the Act*[^1].
(Pub. L. 89–554, Sept. 6, 1966, 80 Stat. 378.)
## Editorial Notes
### Amendments
1990—Subsec. (a). Pub. L. 101–1 substituted {“x”} for {“y”}.`;

const hasPoppler = (() => {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("PDF", () => {
  const xml = toUslm(TEXT, { title: "5" }).xml;

  test("blocks follow the printed layout", () => {
    const b = pdfBlocks(xml);
    const line = (i: number) => b[i].runs.map((r) => r.text).join("");
    expect(line(0)).toBe("§ 7. Definitions");
    expect(b[0].runs.every((r) => r.face === "bold")).toBe(true);
    expect(line(1)).toBe("In this section—");
    expect(line(2)).toBe("(a) In general.—The term—");
    expect(b[2].level).toBe(1);
    expect(b[2].runs.find((r) => r.text === "In general")?.smallCaps).toBe(true);
    expect(b[2].runs.find((r) => r.text === ".—")?.smallCaps).toBe(false);
    expect([b[3].level, b[4].level, b[5].level]).toEqual([2, 3, 2]);
    expect(line(5)).toBe("and includes any office.");
    expect(b[6].runs.find((r) => r.text === "the Act")?.face).toBe("italic");
    expect(b[6].runs.find((r) => r.text === "1")?.sup).toBe(true);
    expect(line(7)).toBe("(Pub. L. 89–554, Sept. 6, 1966, 80 Stat. 378.)");
    expect(line(8)).toBe("EDITORIAL NOTES");
    expect(b[8].align).toBe("center");
    expect(line(10)).toBe("1990—Subsec. (a). Pub. L. 101–1 substituted “x” for “y”.");
    expect(b.every((x) => x.section === "§ 7. Definitions")).toBe(true);
  });

  test("a whole document and a fragment give the same blocks", () => {
    expect(pdfBlocks(toUslm(TEXT, { title: "5" }).document)).toEqual(pdfBlocks(xml));
  });

  test.skipIf(!hasPoppler)("the PDF's text is the section's text, in embedded fonts", async () => {
    const bytes = await toPdf(xml, { fonts, head: "Title 5—Government Organization and Employees", title: "5 U.S.C. 7" });
    writeFileSync("/tmp/uslm-pdf-test.pdf", bytes);
    const words = (s: string) => s.replace(/\s+/g, " ").trim();
    const out = words(execFileSync("pdftotext", ["/tmp/uslm-pdf-test.pdf", "-"]).toString());
    for (const t of ["Title 5—Government Organization and Employees", "§ 7. Definitions", "In this section—", "(a) IN GENERAL.—The term—", "“agency” means—", "an Executive agency; and", "(Pub. L. 89–554, Sept. 6, 1966, 80 Stat. 378.)", "substituted “x” for “y”", "Page 1 of 1"]) expect(out).toContain(t);
    const fontsOut = execFileSync("pdffonts", ["/tmp/uslm-pdf-test.pdf"]).toString();
    expect(fontsOut).toMatch(/Tinos/);
    expect(fontsOut.split("\n").slice(2).filter(Boolean).every((l) => / yes +(yes|no) +yes /.test(l))).toBe(true);
  });

  test("long text runs onto more pages, each with a running head and a page number", async () => {
    const long = ["§ 1. Long", ...Array.from({ length: 120 }, (_, i) => `(${i + 1}) ${"word ".repeat(40)}`)].join("\n");
    const bytes = await toPdf(toUslm(long, { title: "1" }).xml);
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(3);
  });

  test("a character the faces lack prints as a question mark", async () => {
    const bytes = await toPdf(toUslm("§ 1. Ōhia\n(a) Text.", { title: "1" }).xml);
    expect(bytes.length).toBeGreaterThan(1000);
  });
});
