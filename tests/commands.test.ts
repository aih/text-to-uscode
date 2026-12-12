import { describe, expect, it } from "vitest";
import { type CommandName, nextDesignator, runCommand } from "../src/core/commands.js";
import { compile } from "../src/core/index.js";
import { parse } from "../src/core/parse.js";

const TEXT = [
  "§ 2. Definitions",
  "(a) In general.—In this section—",
  "(1) the term “agency” means an agency; and",
  "(2) the term “person” has the meaning given in section 1.",
  "(b) Exception.—This section does not apply to—",
  "(1) the Congress;",
  "(2) the courts; or",
  "(3) the territories.",
  "(Pub. L. 118–1, § 2, Jan. 1, 2024, 137 Stat. 1.)",
].join("\n");

function run(name: CommandName, text: string, at: string | number, to?: number) {
  const from = typeof at === "number" ? at : text.indexOf(at);
  const r = runCommand(name, parse(text), from, to ?? from);
  if ("error" in r) return { error: r.error };
  const out = text.slice(0, r.from) + r.insert + text.slice(r.to);
  return { out, selected: out.slice(r.select[0], r.select[1]), r };
}

describe("nextDesignator", () => {
  it.each([
    ["subsection", "a", "b"],
    ["subsection", "z", "aa"],
    ["paragraph", "9", "10"],
    ["paragraph", "9A", "10"],
    ["subparagraph", "Z", "AA"],
    ["clause", "iv", "v"],
    ["subclause", "IX", "X"],
    ["item", "aa", "bb"],
    ["subitem", "AA", "BB"],
    ["subsubitem", "aaa", "bbb"],
  ] as const)("%s after (%s) is (%s)", (level, d, next) => {
    expect(nextDesignator(level, d)).toBe(next);
  });
});

describe("structural commands", () => {
  it("adds the next provision after the cursor's subdivisions, before the source credit", () => {
    const { out } = run("sibling", TEXT, "(b) Exception") as { out: string };
    expect(out).toContain("(3) the territories.\n(c) \n(Pub. L.");
    expect(compile(out).check.ok).toBe(true);
  });

  it("adds a sibling paragraph inside the subsection", () => {
    const { out } = run("sibling", TEXT, "(1) the term") as { out: string };
    expect(out).toContain("(1) the term “agency” means an agency; and\n(2) \n(2) the term");
  });

  it("writes a level override where the plain designator would read as another level", () => {
    const text = ["§ 1. X", "(a) A.", "(b) B.", "(c) C.", "(d) D.", "(e) E.", "(f) F.", "(g) G.", "(h) First.", "(1) One.", "(A) Big A.", "(B) Big B."].join("\n");
    const { out } = run("sibling", text, "(h) First") as { out: string };
    expect(out.endsWith("(B) Big B.\n{subsection}(i) ")).toBe(true);
    const p = parse(out).provisions.at(-1)!;
    expect([p.level, p.designator]).toEqual(["subsection", "i"]);
  });

  it("adds a first subdivision, or the next one after those already there", () => {
    const text = ["§ 1. X", "(a) First.", "(b) Second."].join("\n");
    expect((run("child", text, "(a) First") as { out: string }).out).toContain("(a) First.\n(1) \n(b)");
    expect((run("child", TEXT, "(b) Exception") as { out: string }).out).toContain("(3) the territories.\n(4) \n(Pub.");
  });

  it("adds a first subsection on a section line with none", () => {
    const { out } = run("child", "§ 1. Short title\nThis Act may be cited as the X Act.", 2) as { out: string };
    expect(out.startsWith("§ 1. Short title\n(a) ")).toBe(true);
  });

  it("indents a provision under the one before it and outdents it back", () => {
    const text = ["§ 1. X", "(a) First.", "(b) Second."].join("\n");
    const ind = run("indent", text, "(b) Second") as { out: string };
    expect(ind.out).toBe(["§ 1. X", "(a) First.", "(1) Second."].join("\n"));
    const back = run("outdent", ind.out, "(1) Second") as { out: string };
    expect(back.out).toBe(text);
  });

  it("refuses an indent with nothing before it and an outdent that is not the last subdivision", () => {
    expect(run("indent", TEXT, "(a) In general")).toHaveProperty("error");
    expect(run("outdent", TEXT, "(1) the term")).toHaveProperty("error");
    expect(run("indent", TEXT, "(b) Exception")).toHaveProperty("error");
  });

  it("adds a heading with the word selected, and refuses a second", () => {
    const text = ["§ 1. X", "(a) First.", "(b) Second."].join("\n");
    const h = run("heading", text, "(b) Second") as { out: string; selected: string };
    expect(h.out).toContain("(b) Heading.—Second.");
    expect(h.selected).toBe("Heading");
    expect(parse(h.out).provisions[1].element.children.some((c) => c.kind === "element" && c.name === "heading")).toBe(true);
    expect(run("heading", TEXT, "(a) In general")).toHaveProperty("error");
  });

  it("sets the selection in italics", () => {
    const from = TEXT.indexOf("agency”");
    const r = run("italic", TEXT, from, from + 6) as { out: string; selected: string };
    expect(r.out).toContain("“*agency*”");
    expect(r.selected).toBe("agency");
    expect(compile(r.out).xml).toContain("<i>agency</i>");
  });

  it("adds a footnote numbered after the section's last", () => {
    const text = "§ 1. X\n(a) First.[^1 A note.]\n(b) Second.";
    const at = text.indexOf("Second.") + 7;
    const r = run("footnote", text, at) as { out: string; selected: string };
    expect(r.out).toContain("Second.[^2 Footnote text.]");
    expect(r.selected).toBe("Footnote text.");
    const c = compile(r.out);
    expect(c.check.ok).toBe(true);
    expect(c.xml).toContain("<footnote");
  });
});
