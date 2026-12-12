import { describe, expect, it } from "vitest";
import { compile } from "../src/core/index.js";
import { printSection } from "../src/core/print.js";
import { serializeDocument } from "../src/core/serialize.js";
import { codeSections, parseXml } from "../src/core/xml.js";
import { fixture, validate } from "./helpers.js";

describe("USLM 2.1.0 schema", () => {
  it("accepts the sections of usc01.xml as the editor rebuilds them", async () => {
    const sections = codeSections(parseXml(fixture("usc01.xml")))
      .map((s) => printSection(s))
      .filter((p) => p.unsupported.length === 0)
      .flatMap((p) => compile(p.text, { title: "1" }).parse.sections);
    expect(sections.length).toBeGreaterThanOrEqual(29);
    const result = await validate(serializeDocument(sections, "1"));
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  }, 60_000);

  it("accepts a typed section with every construct the prototype supports", async () => {
    const input = [
      "§ 7. Definitions",
      "In this section—",
      "(a) In general.—The term—",
      "(1) “agency” means—",
      "(A) an Executive agency; and",
      "(B) a military department; and",
      "^ includes any office thereof; and",
      "(2) “person” has the meaning given in section 1.",
      "(b) Repeal.—Section 8 is repealed.",
      "(Pub. L. 118–1, § 2, Jan. 1, 2024, 137 Stat. 1.)",
      "## Editorial Notes",
      "### Amendments",
      "2024—Pub. L. 118–2 substituted {“agency”} for {“office”}.",
      "### {codification}",
      "Text of a note with no heading.",
    ].join("\n");
    const out = compile(input, { title: "1" });
    expect(out.check.ok).toBe(true);
    const result = await validate(serializeDocument(out.parse.sections, "1"));
    expect(result.errors).toEqual([]);
  }, 60_000);

  it("rejects content and subsections in one section", async () => {
    const result = await validate(
      serializeDocument(
        compile("§ 7. H\n(a) x", { title: "1" }).parse.sections.map((s) => ({
          ...s,
          children: [...s.children.slice(0, 2), { kind: "element" as const, name: "content", attrs: {}, children: [] }, ...s.children.slice(2)],
        })),
        "1",
      ),
    );
    expect(result.valid).toBe(false);
  }, 60_000);
});
