import { describe, expect, it } from "vitest";
import { IncrementalParser } from "../src/core/incremental.js";
import { fromSource, toDoc, toSource } from "../src/editor/pm.js";

const TEXT = ["§ 1. One", "(a) In general.—The text.", "(b) Other.", "§ 2. Two", "(a) First *it* [^1 note].", "(b) Second.", "(Pub. L. 1–2, 3 Stat. 4.)"].join("\n");

function view(p: IncrementalParser, text: string) {
  const r = p.parse(text, { title: "1" });
  return toDoc(r.sections, r.provisions, p.origins);
}

describe("view document", () => {
  it("maps every position in a textblock to a source offset and back", () => {
    const doc = view(new IncrementalParser(), TEXT);
    let n = 0;
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      for (let k = 0; k <= node.content.size; k++) {
        const src = toSource(doc, pos + 1 + k);
        expect(src).not.toBeNull();
        const back = fromSource(doc, src!);
        expect(back.exact).toBe(true);
        // A position at the end of one textblock and the start of the next can share an offset.
        expect(toSource(doc, back.pos)).toBe(src);
        n++;
      }
      return false;
    });
    expect(n).toBeGreaterThan(80);
  });

  it("reuses the nodes of sections and provisions an edit did not touch", () => {
    const p = new IncrementalParser();
    const a = view(p, TEXT);
    // An edit in § 1 shifts § 2 without changing it.
    const b = view(p, TEXT.replace("The text.", "The longer text."));
    expect(b.child(1)).toBe(a.child(1));
    expect(b.child(0)).not.toBe(a.child(0));
    // Inside § 1, subsection (b) is unchanged.
    expect(b.child(0).child(b.child(0).childCount - 1)).toBe(a.child(0).child(a.child(0).childCount - 1));
    // Positions still map to the shifted source.
    const text = TEXT.replace("The text.", "The longer text.");
    const at = text.indexOf("Second");
    expect(toSource(b, fromSource(b, at).pos)).toBe(at);
  });
});
