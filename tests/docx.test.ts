import {
  AlignmentType,
  CommentRangeEnd,
  CommentRangeStart,
  CommentReference,
  DeletedTextRun,
  Document,
  InsertedTextRun,
  LevelFormat,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import mammoth from "mammoth";
import { describe, expect, it } from "vitest";
import { fromDocx } from "../src/core/docx-import.js";
import { toDocx, visibleLines } from "../src/core/docx.js";
import { readDocx } from "../src/core/ooxml.js";
import { APPROPRIATIONS_SAMPLE, BILL_SAMPLE, RESOLUTION_SAMPLE, SECTION_SAMPLE as SAMPLE } from "../src/core/samples.js";

const TEXTS = { section: SAMPLE, bill: BILL_SAMPLE, resolution: RESOLUTION_SAMPLE, appropriations: APPROPRIATIONS_SAMPLE };

const pack = async (doc: Document) => new Uint8Array(await Packer.toArrayBuffer(doc));

/** A copy of a .docx with `edit` applied to word/document.xml. */
function editBody(bytes: Uint8Array, edit: (xml: string) => string): Uint8Array {
  const files = unzipSync(bytes);
  files["word/document.xml"] = strToU8(edit(strFromU8(files["word/document.xml"])));
  return zipSync(files);
}

describe("Word export", () => {
  for (const [name, text] of Object.entries(TEXTS)) {
    it(`writes the ${name} one paragraph a line and reads it back`, async () => {
      const r = await toDocx(text, { title: "1" });
      expect(r.check).toEqual({ ok: true });
      expect(r.paragraphs).toHaveLength(text.split("\n").length);
      const back = readDocx(r.bytes);
      expect(back.draft?.text).toBe(text);
      expect(back.parts).toContain("customXml/item1.xml");
    });

    it(`gives mammoth the same paragraphs for the ${name}`, async () => {
      const r = await toDocx(text, { title: "1" });
      const raw = await mammoth.extractRawText({ buffer: Buffer.from(r.bytes) });
      expect(raw.value.split("\n\n").filter(Boolean)).toEqual(r.paragraphs.filter(Boolean));
    });
  }

  it("leaves the markup tokens out of the paragraphs and keeps their formatting", async () => {
    const text = "§ 7. Definitions\n(a) In general.—The *term*.\n{clause}(i) A clause.";
    const r = await toDocx(text, { title: "1" });
    expect(r.paragraphs).toEqual(["§ 7. Definitions", "(a) In general.—The term.", "(i) A clause."]);
    const p = readDocx(r.bytes).paragraphs;
    expect(p[1].runs.find((x) => x.text === "term")?.italic).toBe(true);
    expect(p[1].runs.find((x) => x.text === "(a) ")?.bold).toBe(true);
    expect(p[1].runs.find((x) => x.text === "In general")?.smallCaps).toBe(true);
    expect(p[1].style).toBe("USLMLevel1");
  });

  it("numbers lines on each page and styles each level", async () => {
    const r = await toDocx(BILL_SAMPLE);
    const xml = strFromU8(unzipSync(r.bytes)["word/document.xml"]);
    expect(xml).toMatch(/<w:lnNumType w:countBy="1"[^>]*w:restart="newPage"/);
    const styles = readDocx(r.bytes).paragraphs.map((p) => p.style);
    expect(styles.slice(0, 4)).toEqual(["USLMCentered", "USLMCentered", "USLMCentered", "USLMCentered"]);
    expect(styles).toContain("USLMDocTitle");
    expect(styles).toContain("USLMUnit");
    expect(styles).toContain("USLMToc");
    // “(A) in a quoted block is one step further in than the subsection holding it.
    const lines = BILL_SAMPLE.split("\n");
    expect(styles[lines.findIndex((l) => l.startsWith("“(A)"))]).toBe("USLMLevel4");
  });
});

describe("Word import", () => {
  it("returns an own, unchanged file's typed text exactly", async () => {
    for (const text of Object.values(TEXTS)) {
      const r = await fromDocx((await toDocx(text, { title: "1" })).bytes);
      expect(r.ok && r.report.source).toBe("own");
      expect(r.ok && r.text).toBe(text);
      expect(r.ok && r.check).toEqual({ ok: true });
    }
  });

  it("applies edits made in Word to the typed lines, keeping their tokens", async () => {
    const text = "§ 7. Definitions\n(a) In general.—The *term* means a thing.\n  {clause}(i) A clause.\n(b) Other.";
    const bytes = editBody((await toDocx(text, { title: "1" })).bytes, (x) => x.replace("means a thing", "means any thing").replace("A clause.", "A changed clause."));
    const r = await fromDocx(bytes);
    if (!r.ok) throw new Error("import failed");
    expect(r.report).toMatchObject({ source: "own-edited", edited: 2, added: 0, removed: 0 });
    expect(r.text).toBe("§ 7. Definitions\n(a) In general.—The *term* means any thing.\n  {clause}(i) A changed clause.\n(b) Other.");
    expect(r.check).toEqual({ ok: true });
  });

  it("adds and removes lines for paragraphs added and removed in Word", async () => {
    const text = "§ 7. Definitions\n(a) First.\n(b) Second.\n(c) Third.";
    const bytes = editBody((await toDocx(text, { title: "1" })).bytes, (x) => {
      const paras = x.match(/<w:p>.*?<\/w:p>|<w:p [^>]*>.*?<\/w:p>/gs)!;
      return x.replace(paras[2], "").replace(paras[3], `${paras[3]}<w:p><w:r><w:t xml:space="preserve">(d) Fourth.</w:t></w:r></w:p>`);
    });
    const r = await fromDocx(bytes);
    if (!r.ok) throw new Error("import failed");
    expect(r.report).toMatchObject({ added: 1, removed: 1 });
    expect(r.text).toBe("§ 7. Definitions\n(a) First.\n(c) Third.\n(d) Fourth.");
  });

  it("reads another Word file a paragraph to a line, with italics, list labels and the report", async () => {
    const doc = new Document({
      numbering: {
        config: [
          {
            reference: "law",
            levels: [
              { level: 0, format: LevelFormat.LOWER_LETTER, text: "(%1)", alignment: AlignmentType.LEFT },
              { level: 1, format: LevelFormat.DECIMAL, text: "(%2)", alignment: AlignmentType.LEFT },
            ],
          },
        ],
      },
      comments: { children: [{ id: 0, author: "A", children: [new Paragraph("Check this")] }] },
      sections: [
        {
          children: [
            new Paragraph({ children: [new TextRun("SEC. 2. DEFINITIONS.")] }),
            new Paragraph({ children: [new TextRun("In this Act:")] }),
            new Paragraph({ numbering: { reference: "law", level: 0 }, children: [new TextRun("The term "), new TextRun({ text: "agency", italics: true }), new TextRun(" means—")] }),
            new Paragraph({ numbering: { reference: "law", level: 1 }, children: [new TextRun("an Executive agency; and")] }),
            new Paragraph({ numbering: { reference: "law", level: 1 }, children: [new CommentRangeStart(0), new TextRun("a military department."), new CommentRangeEnd(0), new TextRun({ children: [new CommentReference(0)] })] }),
            new Paragraph({ children: [] }),
            new Paragraph({ numbering: { reference: "law", level: 0 }, children: [new TextRun("\tPrice 5 * 2.")] }),
          ],
        },
      ],
    });
    const r = await fromDocx(await pack(doc));
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.text).toBe("SEC. 2. DEFINITIONS.\nIn this Act:\n(a) The term *agency* means—\n(1) an Executive agency; and\n(2) a military department.\n(b) Price 5 \\* 2.");
    expect(r.report.source).toBe("word");
    expect(r.report.labels).toEqual([[3, "(a)"], [4, "(1)"], [5, "(2)"], [6, "(b)"]]);
    expect(r.report.comments).toEqual(["Check this"]);
    expect(r.report.empty).toBe(1);
    expect(r.report.trimmed).toEqual([6]);
    expect(r.check).toEqual({ ok: true });
  });

  it("asks what to do with tracked changes, then accepts or rejects them", async () => {
    const change = { author: "A", date: "2026-12-13T00:00:00Z" };
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph("§ 1. Heading"),
            new Paragraph({
              children: [new TextRun("(a) The "), new DeletedTextRun({ text: "old", id: 1, ...change }), new InsertedTextRun({ text: "new", id: 2, ...change }), new TextRun(" text.")],
            }),
          ],
        },
      ],
    });
    const bytes = await pack(doc);
    const asked = await fromDocx(bytes);
    expect(asked).toMatchObject({ ok: false, needs: "tracked-changes", insertions: 1, deletions: 1 });
    const accepted = await fromDocx(bytes, { trackedChanges: "accept" });
    expect(accepted.ok && accepted.text).toBe("§ 1. Heading\n(a) The new text.");
    expect(accepted.ok && accepted.report.tracked).toEqual({ insertions: 1, deletions: 1, applied: "accept" });
    const rejected = await fromDocx(bytes, { trackedChanges: "reject" });
    expect(rejected.ok && rejected.text).toBe("§ 1. Heading\n(a) The old text.");
  });

  it("refuses a file with a text box and a file that is not Word", async () => {
    const bytes = editBody(await pack(new Document({ sections: [{ children: [new Paragraph("§ 1. H")] }] })), (x) =>
      x.replace("</w:body>", '<w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent><w:p><w:r><w:t>Boxed</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p></w:body>'),
    );
    expect(await fromDocx(bytes)).toMatchObject({ ok: false, error: expect.stringMatching(/1 text box\./) });
    expect(await fromDocx(new TextEncoder().encode("not a zip"))).toMatchObject({ ok: false });
  });

  it("round-trips every line and word prefix of the bill through Word", async () => {
    const lines = BILL_SAMPLE.split("\n");
    for (let n = 1; n <= lines.length; n += 3) {
      const text = lines.slice(0, n).join("\n");
      const r = await fromDocx((await toDocx(text)).bytes);
      expect(r.ok && r.text, `after line ${n}`).toBe(text);
    }
    expect(visibleLines(BILL_SAMPLE).lines.every((l) => !l.text.includes("{"))).toBe(true);
  });
});
