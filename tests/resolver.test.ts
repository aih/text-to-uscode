import { describe, expect, it } from "vitest";
import { follows, isFirst, orderAt, romanValue } from "../src/core/designators.js";
import { type StackEntry, resolve } from "../src/core/resolver.js";

const section: StackEntry = { level: "section", designator: "1" };

/** Resolve a run of designators from a bare section; returns the levels chosen. */
function ladder(ds: string[]): string[] {
  const stack: StackEntry[] = [section];
  return ds.map((d) => {
    const r = resolve(stack, d);
    if (!r) return "unresolved";
    stack.splice(r.parentIndex + 1);
    stack.push({ level: r.level, designator: d });
    return r.level;
  });
}

describe("designators", () => {
  it("reads Roman numerals in canonical form only", () => {
    expect(romanValue("iv")).toBe(4);
    expect(romanValue("xix")).toBe(19);
    expect(romanValue("iiii")).toBeNull();
    expect(romanValue("a")).toBeNull();
  });

  it("orders repeated letters after z", () => {
    expect(orderAt("subsection", "z")).toEqual([26, 0]);
    expect(orderAt("subsection", "aa")).toEqual([27, 0]);
    expect(orderAt("item", "aa")).toEqual([1, 0]);
    expect(orderAt("item", "a")).toBeNull();
  });

  it("orders inserted paragraphs after their base", () => {
    expect(follows("paragraph", "1", "1A")).toBe(true);
    expect(follows("paragraph", "1A", "1B")).toBe(true);
    expect(follows("paragraph", "1A", "2")).toBe(true);
    expect(follows("paragraph", "1", "3")).toBe(false);
  });

  it("knows the first designator of each level", () => {
    expect(["a", "1", "A", "i", "I", "aa", "AA", "aaa"].map((d, i) =>
      isFirst(["subsection", "paragraph", "subparagraph", "clause", "subclause", "item", "subitem", "subsubitem"][i] as never, d),
    )).toEqual([true, true, true, true, true, true, true, true]);
  });
});

describe("resolve", () => {
  it("builds the full ladder", () => {
    expect(ladder(["a", "1", "A", "i", "I", "aa", "AA", "aaa"])).toEqual([
      "subsection", "paragraph", "subparagraph", "clause", "subclause", "item", "subitem", "subsubitem",
    ]);
  });

  it("reads (i) after (h) as a subsection", () => {
    expect(ladder(["a", "b", "c", "d", "e", "f", "g", "h", "i"]).at(-1)).toBe("subsection");
  });

  it("reads (i) under (A) as a clause", () => {
    expect(ladder(["a", "1", "A", "i"]).at(-1)).toBe("clause");
  });

  it("reads (i) after (h)(1) as a subsection, not a clause under the paragraph", () => {
    const run = ["a", "b", "c", "d", "e", "f", "g", "h", "1", "i"];
    expect(ladder(run).at(-1)).toBe("subsection");
  });

  it("returns to an outer level", () => {
    expect(ladder(["a", "1", "A", "i", "ii", "B", "2", "b"])).toEqual([
      "subsection", "paragraph", "subparagraph", "clause", "clause", "subparagraph", "paragraph", "subsection",
    ]);
  });

  it("lets a section hold paragraphs directly", () => {
    expect(ladder(["1", "2", "3"])).toEqual(["paragraph", "paragraph", "paragraph"]);
  });

  it("reports the other readings of an ambiguous designator", () => {
    const stack: StackEntry[] = [section];
    for (const d of ["a", "b", "c", "d", "e", "f", "g", "h", "1"]) {
      const r = resolve(stack, d)!;
      stack.splice(r.parentIndex + 1);
      stack.push({ level: r.level, designator: d });
    }
    const r = resolve(stack, "i")!;
    expect(r.level).toBe("subsection");
    expect(r.alternatives.map((a) => a.level)).toContain("clause");
  });

  it("accepts a gap with the gap rule and rejects a designator that fits nothing", () => {
    const stack: StackEntry[] = [section, { level: "subsection", designator: "a" }];
    expect(resolve(stack, "d")?.rule).toBe("gap");
    expect(resolve([section], "%")).toBeNull();
  });
});
