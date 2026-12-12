import { describe, expect, it } from "vitest";
import { check } from "../src/core/check.js";
import { compile } from "../src/core/index.js";
import { type Span, piecesOf, textNodes } from "../src/core/tree.js";

const input = "§ 5. Heading\n(a) In general.—The text.\n(b) Other.\n(Pub. L. 1–2, 1 Stat. 3.)";

function certificate() {
  const out = compile(input, { title: "1" });
  return { out, spans: textNodes(out.parse.sections).map(piecesOf) as Span[][], tokens: out.parse.tokens };
}

describe("check", () => {
  it("accepts the parser's own output", () => {
    const { out } = certificate();
    expect(out.check).toMatchObject({ ok: true, textNodes: 9 });
  });

  it("rejects an added character", () => {
    const { out, spans, tokens } = certificate();
    const xml = out.xml.replace("The text.", "The text!.");
    expect(check(input, xml, { spans, tokens }).ok).toBe(false);
  });

  it("rejects a dropped character", () => {
    const { out, spans, tokens } = certificate();
    expect(check(input, out.xml.replace("Other.", "Other"), { spans, tokens }).ok).toBe(false);
  });

  it("rejects a changed character that keeps the length", () => {
    const { out, spans, tokens } = certificate();
    expect(check(input, out.xml.replace("Heading", "Headinf"), { spans, tokens }).ok).toBe(false);
  });

  it("rejects text moved between nodes", () => {
    const { out, spans, tokens } = certificate();
    const xml = out.xml.replace("<content>The text.</content>", "<content>The text</content>").replace("Other.", ".Other.");
    expect(check(input, xml, { spans, tokens }).ok).toBe(false);
  });

  it("rejects a text node the certificate does not list", () => {
    const { out, spans, tokens } = certificate();
    expect(check(input, out.xml.replace("</section>", "<note>extra</note></section>"), { spans, tokens }).ok).toBe(false);
  });

  it("rejects input that no text node or token covers", () => {
    const { out, spans } = certificate();
    const result = check(input, out.xml, { spans, tokens: [] });
    expect(result.ok).toBe(false);
    expect(result.failure?.reason).toMatch(/in no text node or token/);
  });

  it("rejects a token that overlaps a text node", () => {
    const { out, spans, tokens } = certificate();
    const result = check(input, out.xml, { spans, tokens: [...tokens, { kind: "indent", span: [0, 1] }] });
    expect(result.ok).toBe(false);
  });

  it("accepts a text node made of two ranges around an escape, and rejects a wrong split", () => {
    const text = "§ 1. H\nA \\* B.";
    const out = compile(text);
    expect(out.check.ok).toBe(true);
    expect(out.xml).toContain("<content>A * B.</content>");
    const spans = textNodes(out.parse.sections).map(piecesOf) as Span[][];
    expect(spans.at(-1)).toEqual([[7, 9], [10, 14]]);
    const merged = spans.slice(0, -1).concat([[[7, 14]]]);
    expect(check(text, out.xml, { spans: merged, tokens: out.parse.tokens }).ok).toBe(false);
  });

  it("rejects XML that is not well formed", () => {
    const { out, spans, tokens } = certificate();
    expect(check(input, out.xml.replace("</section>", ""), { spans, tokens }).ok).toBe(false);
  });
});

describe("line ends outside XML 1.0's", () => {
  it.each(["\u0085", " "])("carries U+%s through the check", (ch) => {
    const out = compile(`§ 1. A${ch}B`, { title: "1" });
    expect(out.check.ok).toBe(true);
  });
});
