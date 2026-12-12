import { describe, expect, it } from "vitest";
import { DOC_WARN, type DraftingDiagnostic, curly, draftingChecks } from "../src/core/drafting.js";
import { parse } from "../src/core/parse.js";

const run = (lines: string[]) => {
  const input = lines.join("\n");
  return { input, ds: draftingChecks(parse(input, { title: "1" })) };
};
const codes = (ds: DraftingDiagnostic[]) => ds.map((d) => d.code);
const apply = (input: string, f: { from: number; to: number; insert: string }) =>
  input.slice(0, f.from) + f.insert + input.slice(f.to);

describe("drafting checks", () => {
  it("warns on a document longer than DOC_WARN", () => {
    const body = "Text of the section.\n".repeat(Math.ceil(DOC_WARN / 21));
    const input = "§ 1. Long\n" + body;
    const ds = draftingChecks(parse(input, { title: "1" })).filter((d) => d.code === "large-document");
    expect(ds).toHaveLength(1);
    expect(ds[0].severity).toBe("warning");
    expect(ds[0].span).toEqual([0, 9]);
    expect(run(["§ 1. Short", "Text."]).ds.map((d) => d.code)).not.toContain("large-document");
  });

  it("reports nothing on a well-formed section", () => {
    const { ds } = run([
      "§ 7. Definitions",
      "In this section—",
      "(1) the term “agency” means—",
      "(A) an Executive agency; and",
      "(B) a military department; and",
      "(2) the term “person” has the meaning given in subsection (a) of section 1.",
    ]);
    expect(ds).toEqual([]);
  });

  it("reports a duplicate designator as an error", () => {
    const { ds } = run(["§ 1. H", "(a) One.", "(b) Two.", "{subsection}(b) Three."]);
    const d = ds.find((d) => d.code === "duplicate-designator")!;
    expect(d.severity).toBe("error");
    expect(d.message).toBe("A second subsection (b) in section § 1");
  });

  it("reports a single subdivision and an empty provision", () => {
    const { ds } = run(["§ 1. H", "(a) Text—", "(1)"]);
    expect(codes(ds)).toEqual(expect.arrayContaining(["single-subdivision", "empty-provision"]));
  });

  it("accepts a chapeau ending with a colon and offers a dash for any other ending", () => {
    expect(codes(run(["§ 1. H", "Congress finds the following:", "(1) One.", "(2) Two."]).ds)).toEqual([]);
    const { input, ds } = run(["§ 1. H", "The term means;", "(1) one;", "(2) two."]);
    const d = ds.find((d) => d.code === "chapeau-dash")!;
    expect(apply(input, d.fixes![0])).toContain("The term means—\n");
  });

  it("checks the punctuation of a series and offers the fix", () => {
    const { input, ds } = run(["§ 1. H", "This section applies to—", "(1) the Congress,", "(2) the courts. ", "(3) the States."]);
    const d = ds.find((d) => d.code === "series-punctuation")!;
    expect(d.message).toContain("paragraph (2) comes before the last item");
    expect(apply(input, d.fixes![1])).toContain("(2) the courts; or");
  });

  it("checks a list of sentences against its own style", () => {
    const ok = run(["§ 1. H", "In this chapter—", "(1) “a” means A.", "(2) “b” means B.", "(3) “c” means C."]);
    expect(ok.ds).toEqual([]);
    const bad = run(["§ 1. H", "In this chapter—", "(1) “a” means A.", "(2) “b” means B;", "(3) “c” means C.", "(4) “d” means D."]);
    expect(codes(bad.ds)).toEqual(["series-punctuation"]);
  });

  it("reports a conjunction before an item other than the last", () => {
    const { ds } = run(["§ 1. H", "It applies to—", "(1) one; and", "(2) two; and", "(3) three."]);
    expect(ds.map((d) => d.message)).toEqual(["paragraph (1) ends with “; and” but is not the item before the last"]);
  });

  it("reports headings on some siblings only, passing over repealed ones", () => {
    const { ds } = run(["§ 1. H", "(a) In general.—Text.", "(b) More text.", "(c) Repealed."]);
    expect(ds.map((d) => d.message)).toEqual(["subsection (b) has no heading; 1 of the 2 provisions at its level have one"]);
  });

  it("reports internal references to provisions the section lacks", () => {
    const { ds } = run([
      "§ 1. H",
      "(a) See subsection (b), paragraph (1) of subsection (a), and subsection (c).",
      "(b) See paragraph (2) of subsection (a), subsection (a)(1), and section 5(c) of title 2.",
      "(c) See paragraphs (3) and (4) of subsection (a) of section 1055 of this title and subsection (q) of section 9.",
    ]);
    expect(ds.filter((d) => d.code === "dangling-reference").map((d) => d.message)).toEqual([
      "This section has no paragraph (1)",
      "This section has no paragraph (2)",
      "This section has no subsection (a)(1)",
    ]);
  });

  it("does not read a reference inside quotation marks", () => {
    const { ds } = run(["§ 1. H", "Text.", "The term “subsection (z)” is a phrase."]);
    expect(codes(ds)).not.toContain("dangling-reference");
  });

  it("reports unbalanced quotation marks and parentheses", () => {
    const { ds } = run(["§ 1. H", "The term “agency means (as used here a body."]);
    expect(ds.filter((d) => d.code === "unbalanced")).toHaveLength(2);
  });

  it("offers mechanical fixes for quotation marks, law numbers and spaces", () => {
    const { input, ds } = run(['§ 1. H', 'The term "agency" is in Pub. L. 118-1, the  Secretary\'s law.']);
    let out = input;
    for (const d of [...ds].reverse()) if (d.fixes) out = apply(out, d.fixes[0]);
    expect(out).toBe("§ 1. H\nThe term “agency” is in Pub. L. 118–1, the Secretary’s law.");
  });

  it("offers the readings of an ambiguous designator as overrides", () => {
    const { input, ds } = run(["§ 1. H", ..."abcdefg".split("").map((d) => `(${d}) x.`), "(h) One—", "(1) two—", "(i) three."]);
    const d = ds.find((d) => d.code === "ambiguous")!;
    expect(d.fixes!.map((f) => f.label)).toEqual(["Keep as subsection", "Make it a clause"]);
    const fixed = apply(input, d.fixes![1]);
    expect(fixed).toContain("{clause}(i) three.");
    expect(parse(fixed).provisions.at(-1)!.level).toBe("clause");
  });

  it("turns straight quotation marks into curly ones by position", () => {
    expect(curly(`"a" ('b') c's —"d"`)).toBe("“a” (‘b’) c’s —“d”");
  });
});
