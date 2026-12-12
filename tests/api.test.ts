import { describe, expect, it } from "vitest";
import { fromUslm, toUslm } from "../src/core.js";
import { fixture } from "./helpers.js";

describe("toUslm and fromUslm", () => {
  it("convert typed text to USLM and back", () => {
    const text = "§ 5. Heading\n(a) In general.—The text.\n(Pub. L. 1–2, 3 Stat. 4.)";
    const r = toUslm(text, { title: "42" });
    expect(r.ok).toBe(true);
    expect(r.sections).toBe(1);
    expect(r.xml).toContain('identifier="/us/usc/t42/s5/a"');
    expect(r.document).toMatch(/^<\?xml[^>]*>\s*<uscDoc/);
    const back = fromUslm(r.xml);
    expect(back).toEqual({ text, title: "42", unsupported: [], sections: 1 });
    expect(fromUslm(r.document).text).toBe(text);
  });

  it("reports problems with ranges in the typed text", () => {
    const r = toUslm('§ 1. H\nThe "quoted" word.');
    const p = r.problems.find((x) => x.code === "straight-quotes")!;
    expect(r.problems.length).toBeGreaterThan(0);
    expect(p.to - p.from).toBe(1);
  });

  it("reads a whole OLRC title file", () => {
    const r = fromUslm(fixture("usc01.xml"));
    expect(r.sections).toBe(39);
    expect(r.title).toBe("1");
  });
});
