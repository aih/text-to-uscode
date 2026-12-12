import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { IncrementalParser, sectionCuts } from "../src/core/incremental.js";
import { type ParseResult, parse } from "../src/core/parse.js";
import { printSection } from "../src/core/print.js";
import { serializeSections } from "../src/core/serialize.js";
import { codeSections, parseXml } from "../src/core/xml.js";

const bySpan = <T extends { span: readonly [number, number] }>(xs: T[]) =>
  [...xs].sort((a, b) => a.span[0] - b.span[0] || a.span[1] - b.span[1] || JSON.stringify(a).localeCompare(JSON.stringify(b)));

/** Everything a consumer reads from a parse, in a comparable form. */
function view(r: ParseResult) {
  return {
    xml: serializeSections(r.sections),
    spans: JSON.stringify(r.sections),
    tokens: bySpan(r.tokens),
    diagnostics: bySpan(r.diagnostics),
    provisions: r.provisions.map((p) => ({ ...p, element: serializeSections([p.element]) })),
  };
}

const piece = fc.oneof(
  fc.constantFrom("§ 1. ", "§ 2. Heading", "§§ 4 to 4b. ", "[§ 3. ", "§ x", "\n§ 5. ", "\n  § 6. A", "(a) ", "(1) ", "(A) ", "(b) "),
  fc.constantFrom("\n", "\r\n", "\r", " ", "^ ", "In general", ".—", "[^1 note]", "[^1]", "*it*", "(Pub. L. 1–2, 1 Stat. 3.)"),
  fc.string({ maxLength: 8 }),
);
const doc = fc.array(piece, { maxLength: 50 }).map((ps) => ps.join(""));

describe("incremental parsing", () => {
  it("cuts before section lines only", () => {
    const text = "Preamble\n§ 1. A\n(a) x\n  § 2. B\n§ x not a section\r\n§§ 4 to 4b. Repealed.";
    const cuts = sectionCuts(text);
    expect(cuts.map((c) => text.slice(c, c + 6))).toEqual(["Preamb", "§ 1. A", "  § 2.", "§§ 4 t"]);
  });

  it("equals a whole parse on generated documents, edit after edit", () => {
    fc.assert(
      fc.property(fc.array(doc, { minLength: 1, maxLength: 5 }), (docs) => {
        const inc = new IncrementalParser();
        for (const d of docs) expect(view(inc.parse(d, { title: "1" }))).toEqual(view(parse(d, { title: "1" })));
      }),
      { numRuns: 400 },
    );
  });

  it("parses only the section an edit is in", () => {
    const text = ["§ 1. A", "(a) one.", "§ 2. B", "(a) two.", "§ 3. C", "(a) three."].join("\n");
    const inc = new IncrementalParser();
    inc.parse(text);
    const edited = text.replace("two.", "two, changed.");
    const r = inc.parse(edited);
    expect(inc.last).toEqual({ pieces: 3, parsed: 1 });
    expect(view(r)).toEqual(view(parse(edited)));
  });

  const samples = process.env.USLM2_SAMPLES;
  it.skipIf(!samples)("equals a whole parse on Title 49's printed sections", () => {
    const xml = readFileSync(`${samples}/usc49.xml`, "utf8");
    const text = codeSections(parseXml(xml)).slice(0, 400).map((s) => printSection(s).text).join("\n");
    const inc = new IncrementalParser();
    expect(view(inc.parse(text, { title: "49" }))).toEqual(view(parse(text, { title: "49" })));
    const at = text.indexOf("\n", text.length / 2);
    const edited = text.slice(0, at) + " added" + text.slice(at);
    expect(view(inc.parse(edited, { title: "49" }))).toEqual(view(parse(edited, { title: "49" })));
    expect(inc.last.parsed).toBe(1);
    // Two whole parses of 400 sections: past vitest's 5 s default when the suite runs in parallel.
  }, 60_000);
});
