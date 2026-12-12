import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { toUslm } from "../src/core/api.js";
import { compile } from "../src/core/index.js";
import { printSection } from "../src/core/print.js";
import { serializeDocument } from "../src/core/serialize.js";
import { canonical, codeSections, parseXml } from "../src/core/xml.js";
import { validate } from "./helpers.js";

const TEXT = [
  "§ 30503. State participation",
  "Each State shall participate.",
  "(Pub. L. 103–272, § 1(e), July 5, 1994, 108 Stat. 981.)",
  "## Editorial Notes",
  "### Historical and Revision Notes",
  "|= Historical and Revision Notes",
  "|^ *Revised*\\n*Section* | *Source (U.S. Code)* | *Source (Statutes at Large)*",
  "| 30503(a) | 15:2043(a)(1). | Oct. 25, 1992, Pub. L. 102–519, § 203, 106 Stat. 3391.",
  "| 30503(b) | 15:2043(a)(2). |",
  "| a \\| b | \\\\n stays | c",
  "In subsection (a), the words “for use” are substituted.",
  "\\| a paragraph that starts with a bar",
].join("\n");

const xhtml = (xml: string, name: string) => Array.from(parseXml(xml).getElementsByTagNameNS("http://www.w3.org/1999/xhtml", name));

describe("tables in notes", () => {
  const r = toUslm(TEXT, { title: "49" });

  it("pass the text check and build caption, head and body", () => {
    expect(r.ok).toBe(true);
    expect(r.problems.filter((p) => p.code.startsWith("table"))).toEqual([]);
    expect(xhtml(r.xml, "caption")[0].getAttribute("role")).toBe("title");
    expect(xhtml(r.xml, "thead")).toHaveLength(1);
    expect(xhtml(r.xml, "tr").map((tr) => Array.from(tr.childNodes).map((c) => (c as Element).localName).join(","))).toEqual([
      "th,th,th",
      "td,td,td",
      "td,td,td",
      "td,td,td",
    ]);
    expect(xhtml(r.xml, "col")).toHaveLength(3);
  });

  it("read \\n as a line break, \\| as a bar and a line ending \" |\" as an empty last cell", () => {
    expect(r.xml).toContain("<xhtml:th><i>Revised</i><br/><i>Section</i></xhtml:th>");
    const tds = xhtml(r.xml, "td");
    expect(tds[5].textContent).toBe("");
    expect(tds[6].textContent).toBe("a | b");
    expect(tds[7].textContent).toBe("\\n stays");
  });

  it("end at the first line that is not a table line; a paragraph may start with an escaped bar", () => {
    const ps = r.xml.match(/<p>[^<]*<\/p>/g) ?? [];
    expect(ps).toEqual(["<p>In subsection (a), the words “for use” are substituted.</p>", "<p>| a paragraph that starts with a bar</p>"]);
  });

  it("print back to the same text", () => {
    const [s] = codeSections(parseXml(r.document));
    const printed = printSection(s);
    expect(printed.unsupported).toEqual([]);
    expect(printed.text).toBe(TEXT);
  });

  it("several caption lines are one titled paragraph each", () => {
    const x = toUslm("§ 1. H\nText.\n### Note\n|= One\n|= Two\n| a | b", { title: "1" }).xml;
    expect(x).toContain('<xhtml:caption><p role="title">One</p><p role="title">Two</p></xhtml:caption>');
  });

  it("warn on a row of a different width", () => {
    const codes = compile("§ 1. H\nText.\n### Note\n| a | b\n| c", { title: "1" }).parse.diagnostics.map((d) => d.code);
    expect(codes).toContain("table-columns");
  });

  it("are valid USLM 2.1.0", async () => {
    const result = await validate(r.document);
    expect(result.errors).toEqual([]);
  }, 60_000);

  const dir = process.env.USLM2_SAMPLES;
  const path = dir ? join(dir, "usc49.xml") : "";
  it.skipIf(!dir || !existsSync(path))("Title 49: every printable section with a table round-trips and validates", async () => {
    const withTables = codeSections(parseXml(readFileSync(path, "utf8"))).filter(
      (s) => s.getElementsByTagNameNS("http://www.w3.org/1999/xhtml", "table").length > 0,
    );
    const printable = withTables.map((s) => ({ s, p: printSection(s) })).filter(({ p }) => p.unsupported.length === 0);
    expect(printable.length).toBeGreaterThan(500);
    const rebuilt = printable.flatMap(({ s, p }) => {
      const c = compile(p.text, { title: "49" });
      expect(c.check.ok).toBe(true);
      const back = codeSections(parseXml(serializeDocument(c.parse.sections, "49")))[0];
      expect(canonical(back)).toBe(canonical(s));
      return c.parse.sections;
    });
    const result = await validate(serializeDocument(rebuilt, "49"));
    expect(result.errors.slice(0, 3)).toEqual([]);
  }, 300_000);
});
